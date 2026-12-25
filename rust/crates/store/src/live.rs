//! The database beside the files of older versions. An older app can still be
//! opened: it finds the workspace as it was on the last closing, and what it
//! changes there comes back into the database.

use std::fs::{self, File};
use std::io::{self, BufWriter, Read, Write};
use std::path::{Path, PathBuf};
use std::thread;
use std::time::Duration;

use sha2::{Digest, Sha256};

use crate::blob::Hash;
use crate::error::{Result, StoreError};
use crate::json;
use crate::profile::{
    Copy, DATABASE_NAME, ProfileReport, Source, WORKSPACE_NAME, import_profile, is_missing,
    newer_journal, saved_at,
};
use crate::store::Store;

/// The hash of the main file as this version last wrote or read it.
const KNOWN_FILE: &str = "older.workspace";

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
}

/// Opens the database in `folder`, creating it from the older files if needed.
pub fn open_folder(folder: &Path, now: i64) -> Result<(Store, Event)> {
    fs::create_dir_all(folder)?;
    let path = folder.join(DATABASE_NAME);
    if !path.try_exists()? {
        let report = import_profile(folder, now)?;
        let store = remember(Store::open(&path)?, folder)?;
        return Ok((store, report.map_or(Event::Empty, Event::Moved)));
    }
    let opened = Store::open(&path).and_then(|store| {
        store.quick_check()?;
        store.saved_at().map(|time| (store, time))
    });
    match opened {
        Ok((mut store, time)) => {
            let source = adopt_newer(&mut store, folder, time, now)?;
            store.remove_unused_blobs(now)?;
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
            let report = import_profile(folder, now)?;
            let store = remember(Store::open(&path)?, folder)?;
            Ok((store, Event::Rebuilt(report, aside)))
        }
        Err(error) => Err(error),
    }
}

fn remember(store: Store, folder: &Path) -> Result<Store> {
    store.remember(hash_file(&folder.join(WORKSPACE_NAME))?)?;
    Ok(store)
}

/// Takes over what an older app saved after the database. The state that loses
/// becomes a backup, whichever it is.
fn adopt_newer(
    store: &mut Store,
    folder: &Path,
    time: Option<i64>,
    now: i64,
) -> Result<Option<Source>> {
    let main = folder.join(WORKSPACE_NAME);
    let file = hash_file(&main)?;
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
    newer = newer_journal(folder, latest)?.or(newer);
    let source = match newer {
        Some(copy) => {
            if !store.is_empty()? {
                backup(folder, time, |mut output| {
                    store.export_workspace(&mut output)
                })?;
            }
            store.replace(copy.read()?, copy.is_journal(), now)?;
            Some(copy.source)
        }
        None => None,
    };
    if changed {
        store.remember(hash_file(&main)?)?;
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

impl Store {
    fn remember(&self, file: Option<Hash>) -> Result<()> {
        let value = file.map_or("null".into(), |hash| json::quote(&hash.to_string()));
        self.db
            .prepare_cached("INSERT OR REPLACE INTO setting (key, value) VALUES (?1, ?2)")?
            .execute((KNOWN_FILE, value))?;
        Ok(())
    }

    /// Writes the workspace as a file older versions read. It appears complete
    /// or not at all.
    pub fn export_file(&self, path: &Path) -> Result<()> {
        self.export_named(path).map(drop)
    }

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
    pub fn export_for_older(&self, folder: &Path) -> Result<()> {
        if self.is_empty()? {
            return Ok(());
        }
        let hash = self.export_named(&folder.join(WORKSPACE_NAME))?;
        self.remember(Some(hash))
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
