//! The database beside the files of older versions. An older app can still be
//! opened: it finds the workspace as it was on the last closing, and what it
//! changes there comes back into the database.

use std::fs::{self, File};
use std::io::{self, BufWriter, Read, Write};
use std::path::{Path, PathBuf};
use std::thread;
use std::time::{Duration, UNIX_EPOCH};

use rusqlite::Connection;
use sha2::{Digest, Sha256};

use crate::blob::Hash;
use crate::error::{Result, StoreError};
use crate::json;
use crate::profile::{
    Copy, DATABASE_NAME, ProfileReport, Source, WORKSPACE_NAME, import_profile, is_missing,
    newer_journal, remove_database, saved_at,
};
use crate::salvage::salvage;
use crate::store::Store;

/// The hash of the main file as this version last wrote or read it.
const KNOWN_FILE: &str = "older.workspace";
/// Its size and time, which say without reading it that nothing changed.
const KNOWN_STAMP: &str = "older.workspace.stamp";
/// The hash of what it says, apart from the time of saving.
const KNOWN_CONTENT: &str = "older.workspace.content";
/// When every page was last read, in milliseconds.
const CHECKED: &str = "store.checked";
const CHECK_EVERY_MS: i64 = 24 * 60 * 60 * 1000;
const KEEP_COPIES: usize = 7;

/// What opening the folder found.
#[derive(Debug, PartialEq, Eq)]
pub enum Event {
    /// Nothing was saved on this computer before.
    Empty,
    Ready,
    /// The first start with a database.
    Moved(ProfileReport),
    /// An older app saved something newer. The state before it is a backup.
    Updated(Source),
    /// The database was damaged and is kept aside under this name.
    Rebuilt(Option<ProfileReport>, String),
    /// The same, but a copy of the database under the first name was good.
    Restored(String, String),
}

/// Opens the database in `folder`, creating it from the older files if needed.
/// Reading every page takes longer the more pictures there are, so that happens
/// once a day, after a session that did not end well, and when `check` asks,
/// which also reads every document.
pub fn open_folder(folder: &Path, check: bool, now: i64) -> Result<(Store, Event)> {
    fs::create_dir_all(folder)?;
    let path = folder.join(DATABASE_NAME);
    if !path.try_exists()? {
        let report = import_profile(folder, now)?;
        let store = remember(Store::open(&path)?, folder)?;
        return Ok((store, report.map_or(Event::Empty, Event::Moved)));
    }
    let log = folder.join(format!("{DATABASE_NAME}-wal"));
    let interrupted = fs::metadata(log).is_ok_and(|file| file.len() > 0);
    let opened = Store::open(&path).and_then(|store| {
        let recent = || -> Result<bool> {
            let checked = store.setting(CHECKED)?.and_then(|time| time.parse().ok());
            Ok(checked.is_some_and(|time: i64| (0..CHECK_EVERY_MS).contains(&(now - time))))
        };
        let due = check || interrupted || !recent()?;
        if due {
            store.repair()?;
        }
        if check {
            // Text can be damaged inside a page that is whole.
            store.light_workspace()?;
        }
        store.generation()?;
        store.saved_at().map(|time| (store, time, due))
    });
    match opened {
        Ok((mut store, time, due)) => {
            let source = adopt_newer(&mut store, folder, time, now, false)?;
            if due {
                store.remove_unused_blobs(now)?;
                store.set(CHECKED, &now.to_string())?;
            }
            Ok((store, source.map_or(Event::Ready, Event::Updated)))
        }
        Err(StoreError::Damaged(_)) => {
            let aside = format!("{DATABASE_NAME}.damaged-{now}");
            for suffix in ["-wal", "-shm", ""] {
                let from = folder.join(format!("{DATABASE_NAME}{suffix}"));
                match fs::rename(from, folder.join(format!("{aside}{suffix}"))) {
                    Err(error) if error.kind() != io::ErrorKind::NotFound => {
                        return Err(error.into());
                    }
                    _ => {}
                }
            }
            if let Some((mut store, copy)) = restore_copy(folder)? {
                let time = store.saved_at()?;
                adopt_newer(&mut store, folder, time, now, true)?;
                salvage(&mut store, &folder.join(&aside), now)?;
                return Ok((store, Event::Restored(copy, aside)));
            }
            let report = import_profile(folder, now)?;
            let mut store = remember(Store::open(&path)?, folder)?;
            salvage(&mut store, &folder.join(&aside), now)?;
            Ok((store, Event::Rebuilt(report, aside)))
        }
        Err(error) => Err(error),
    }
}

/// Copies the database into `backups/`, one file a day. The history lives in
/// one file, and this is what is left of it when that file is damaged.
pub fn copy_database(store: &Store, folder: &Path) -> Result<()> {
    let folder = folder.join("backups");
    fs::create_dir_all(&folder)?;
    let day: String =
        (store.db).query_row("SELECT strftime('%Y%m%d', 'now', 'localtime')", [], |row| {
            row.get(0)
        })?;
    let new = folder.join("studio.new");
    remove_database(&new)?;
    store.copy_to(&new)?;
    rename(&new, &folder.join(format!("studio-{day}.db")))?;
    for name in copies(&folder)?.into_iter().skip(KEEP_COPIES) {
        let _ = fs::remove_file(folder.join(name));
    }
    Ok(())
}

/// The names of the copies, newest first.
fn copies(folder: &Path) -> Result<Vec<String>> {
    let mut names = Vec::new();
    match fs::read_dir(folder) {
        Err(error) if error.kind() == io::ErrorKind::NotFound => {}
        entries => {
            for entry in entries? {
                let Ok(name) = entry?.file_name().into_string() else {
                    continue;
                };
                let day = name
                    .strip_prefix("studio-")
                    .and_then(|rest| rest.strip_suffix(".db"));
                if day.is_some_and(|day| {
                    day.len() == 8 && day.bytes().all(|byte| byte.is_ascii_digit())
                }) {
                    names.push(name);
                }
            }
        }
    }
    names.sort_unstable_by(|first, second| second.cmp(first));
    Ok(names)
}

/// Puts the newest good copy in place of the database.
fn restore_copy(folder: &Path) -> Result<Option<(Store, String)>> {
    let new = folder.join(format!("{DATABASE_NAME}.new"));
    for name in copies(&folder.join("backups"))? {
        remove_database(&new)?;
        fs::copy(folder.join("backups").join(&name), &new)?;
        let good = Store::open(&new).and_then(|store| {
            store.check()?;
            store.generation()?;
            // SQLite can be whole while compressed document text is damaged.
            // Pass over that copy too, before it replaces the live database.
            store.light_workspace()?;
            store.close()
        });
        match good {
            Ok(()) => {
                let path = folder.join(DATABASE_NAME);
                rename(&new, &path)?;
                return Ok(Some((Store::open(&path)?, name)));
            }
            Err(StoreError::Damaged(_)) => {}
            Err(error) => return Err(error),
        }
    }
    remove_database(&new)?;
    Ok(None)
}

fn remember(store: Store, folder: &Path) -> Result<Store> {
    let main = folder.join(WORKSPACE_NAME);
    store.remember(&main, hash_file(&main)?)?;
    Ok(store)
}

/// Takes over what an older app saved after the database. The state that loses
/// becomes a backup, whichever it is.
fn adopt_newer(
    store: &mut Store,
    folder: &Path,
    time: Option<i64>,
    now: i64,
    restored: bool,
) -> Result<Option<Source>> {
    let main = folder.join(WORKSPACE_NAME);
    let file = if store.setting(KNOWN_STAMP)? == Some(stamp(&main)?) {
        None
    } else {
        hash_file(&main)?
    };
    let known = store.setting(KNOWN_FILE)?;
    let changed = file.is_some_and(|hash| known != Some(json::quote(&hash.to_string())));
    let time = time.unwrap_or(0);
    let mut newer = None;
    if changed {
        match saved_at(&main, false) {
            Ok(saved) => {
                let saved = saved.unwrap_or(0);
                if saved > time {
                    newer = Some(Copy {
                        path: main.clone(),
                        source: Source::Workspace,
                        time: saved,
                        generation: None,
                    });
                } else if saved < time {
                    backup(folder, saved, |output| {
                        Ok(io::copy(&mut File::open(&main)?, output).map(drop)?)
                    })?;
                }
            }
            Err(StoreError::Damaged(_)) => {
                fs::rename(
                    &main,
                    folder.join(format!("{WORKSPACE_NAME}.damaged-{now}")),
                )?;
            }
            Err(error) => return Err(error),
        }
    }
    let latest = newer.as_ref().map_or(time, |copy| copy.time);
    newer = newer_journal(
        folder,
        latest,
        Some(store.generation()?),
        restored,
        newer.is_some(),
    )?
    .or(newer);
    let source = match newer {
        Some(copy) => {
            if !store.is_empty()? {
                backup(folder, time, |mut output| {
                    store.export_workspace(&mut output)
                })?;
            }
            store.replace(copy.read()?, copy.is_journal(), now, copy.generation)?;
            Some(copy.source)
        }
        None => None,
    };
    if file.is_some() {
        store.remember(&main, hash_file(&main)?)?;
    }
    Ok(source)
}

fn backup(
    folder: &Path,
    time: i64,
    write: impl FnOnce(&mut dyn Write) -> Result<()>,
) -> Result<()> {
    let folder = folder.join("backups");
    fs::create_dir_all(&folder)?;
    // Written under a name the app ignores, then named after its content.
    let new = folder.join("before-update.new");
    let hash = write_synced(&new, write)?;
    let name = format!("snapshot-{time}-{}.json", &hash.to_string()[..32]);
    rename(&new, &folder.join(name))
}

/// Size and time of a file, as JSON.
fn stamp(path: &Path) -> Result<String> {
    let file = match fs::metadata(path) {
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok("null".into()),
        file => file?,
    };
    let time = (file.modified()?.duration_since(UNIX_EPOCH)).map_or(0, |time| time.as_nanos());
    Ok(json::quote(&format!("{} {time}", file.len())))
}

/// A committed save follows any legacy file already on disk, independently of
/// the page's clock. This setting is written in the workspace's transaction.
pub(crate) fn remember_older_stamp(db: &Connection) -> Result<()> {
    if let Some(folder) = db.path().and_then(|path| Path::new(path).parent()) {
        db.prepare_cached("INSERT OR REPLACE INTO setting (key, value) VALUES (?1, ?2)")?
            .execute((KNOWN_STAMP, stamp(&folder.join(WORKSPACE_NAME))?))?;
    }
    Ok(())
}

impl Store {
    fn remember(&self, path: &Path, hash: Option<Hash>) -> Result<()> {
        let hash = hash.map_or("null".into(), |hash| json::quote(&hash.to_string()));
        self.set(KNOWN_FILE, &hash)?;
        self.set(KNOWN_STAMP, &stamp(path)?)?;
        // Known only for a file this version wrote.
        self.set(KNOWN_CONTENT, "null")
    }

    fn set(&self, key: &str, value: &str) -> Result<()> {
        self.db
            .prepare_cached("INSERT OR REPLACE INTO setting (key, value) VALUES (?1, ?2)")?
            .execute((key, value))?;
        Ok(())
    }

    /// Writes the workspace as a file older versions read. It appears complete
    /// or not at all.
    fn export_named(&self, path: &Path) -> Result<Hash> {
        let mut new = path.as_os_str().to_owned();
        new.push(".new");
        let new = PathBuf::from(new);
        let result = write_synced(&new, |mut output| self.export_workspace(&mut output))
            .and_then(|hash| rename(&new, path).map(|()| hash));
        if result.is_err() {
            let _ = fs::remove_file(&new);
        }
        result
    }

    /// Leaves the current state where an older version of the app looks for it.
    /// The file holds every picture in base64, so it is written only when
    /// something other than the time of saving changed.
    pub fn export_for_older(&self, folder: &Path) -> Result<()> {
        if self.is_empty()? {
            return Ok(());
        }
        let main = folder.join(WORKSPACE_NAME);
        let (mut text, _) = self.light_workspace()?;
        if let Some(time) = self.setting("workspace.savedAt")? {
            text = text.replacen(&format!("\"savedAt\":{time}"), "", 1);
        }
        let content = json::quote(&Hash::of(text.as_bytes()).to_string());
        if self.setting(KNOWN_CONTENT)?.as_ref() == Some(&content)
            && self.setting(KNOWN_STAMP)? == Some(stamp(&main)?)
        {
            return Ok(());
        }
        let hash = self.export_named(&main)?;
        self.remember(&main, Some(hash))?;
        self.set(KNOWN_CONTENT, &content)
    }
}

/// Hashes what passes through.
struct Hashing<W> {
    output: W,
    digest: Sha256,
}

impl<W: Write> Write for Hashing<W> {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        let length = self.output.write(bytes)?;
        self.digest.update(&bytes[..length]);
        Ok(length)
    }
    fn flush(&mut self) -> io::Result<()> {
        self.output.flush()
    }
}

fn write_synced(path: &Path, write: impl FnOnce(&mut dyn Write) -> Result<()>) -> Result<Hash> {
    let mut output = BufWriter::with_capacity(
        64 * 1024,
        Hashing {
            output: private_file(path)?,
            digest: Sha256::new(),
        },
    );
    write(&mut output)?;
    let output = output
        .into_inner()
        .map_err(io::IntoInnerError::into_error)?;
    output.output.sync_all()?;
    Ok(Hash(output.digest.finalize().into()))
}

/// Only the user may read it, as with every file the app has written.
fn private_file(path: &Path) -> Result<File> {
    let mut options = File::options();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    Ok(options.open(path)?)
}

/// Windows refuses for a moment while an antivirus program reads the old file.
fn rename(from: &Path, to: &Path) -> Result<()> {
    let mut attempt = 1;
    loop {
        match fs::rename(from, to).map_err(StoreError::from) {
            Err(StoreError::Locked(_)) if cfg!(windows) && attempt < 12 => {
                thread::sleep(Duration::from_millis(25 * attempt.min(10)));
                attempt += 1;
            }
            Err(error) => return Err(error),
            Ok(()) => break,
        }
    }
    #[cfg(unix)]
    if let Some(folder) = to.parent() {
        File::open(folder)?.sync_all()?;
    }
    Ok(())
}

fn hash_file(path: &Path) -> Result<Option<Hash>> {
    let mut file = match File::open(path).map_err(StoreError::from) {
        Err(error) if is_missing(&error) => return Ok(None),
        file => file?,
    };
    let mut digest = Sha256::new();
    let mut piece = vec![0; 64 * 1024];
    loop {
        let length = file.read(&mut piece)?;
        if length == 0 {
            return Ok(Some(Hash(digest.finalize().into())));
        }
        digest.update(&piece[..length]);
    }
}
