//! Moves a whole data folder of an older version. No old file is changed or
//! removed; a move that fails leaves nothing behind.

use std::collections::BTreeMap;
use std::fs::{self, File};
use std::io::{self, BufReader, Read};
use std::path::Path;

use flate2::read::GzDecoder;

use crate::error::{Result, StoreError};
use crate::import::{self, Imported};
use crate::json::Fields;
use crate::store::Store;

pub const DATABASE_NAME: &str = "studio.db";
const MAX_WORKSPACE_BYTES: u64 = 128 * 1024 * 1024;

/// Which file the workspace was read from.
#[derive(Debug, PartialEq, Eq)]
pub enum Source {
    Workspace,
    /// Edits recorded after the last complete save.
    Journal(String),
    /// The main file was damaged or gone.
    Backup(String),
}

#[derive(Debug, PartialEq, Eq)]
pub struct ProfileReport {
    pub source: Source,
    pub workspace: Imported,
    pub personal_words: usize,
}

#[derive(Debug, Default, PartialEq, Eq)]
pub struct BackupReport {
    pub added: usize,
    pub known: usize,
    /// Backups that could not be read, with the reason.
    pub damaged: Vec<(String, String)>,
}

/// Builds `studio.db` from the files in `folder`. `None` means there is no
/// workspace to move. A file that is only locked is an error, never a reason to
/// fall back to an older copy.
pub fn import_profile(folder: &Path, now: i64) -> Result<Option<ProfileReport>> {
    let target = folder.join(DATABASE_NAME);
    if target.try_exists()? {
        return Err(StoreError::Mismatch(format!("{DATABASE_NAME} đã có")));
    }
    let new = folder.join(format!("{DATABASE_NAME}.new"));
    remove_database(&new)?;
    let result = build(folder, &new, now);
    if !matches!(result, Ok(Some(_))) {
        // The reason for failing matters more than a file left behind, which
        // the next try removes.
        let _ = remove_database(&new);
        return result;
    }
    // Only a complete file, already on the disk, gets the real name.
    File::options().write(true).open(&new)?.sync_all()?;
    fs::rename(&new, &target)?;
    #[cfg(unix)]
    File::open(folder)?.sync_all()?;
    result
}

fn build(folder: &Path, new: &Path, now: i64) -> Result<Option<ProfileReport>> {
    let mut store = Store::open(new)?;
    let Some((source, workspace)) = import_newest(folder, &mut store, now)? else {
        return Ok(None);
    };
    let personal_words = import_personal_words(folder, &mut store)?;
    store.check()?;
    store.close()?;
    Ok(Some(ProfileReport {
        source,
        workspace,
        personal_words,
    }))
}

/// Makes the choice the app makes today: the main file, or the newest readable
/// backup when it is damaged or gone; then a journal entry if that is newer.
fn import_newest(folder: &Path, store: &mut Store, now: i64) -> Result<Option<(Source, Imported)>> {
    let backups = newest_first(&folder.join("backups"), "snapshot-", ".json")?;
    let backups = backups
        .into_iter()
        .map(|(name, _)| (folder.join("backups").join(&name), Source::Backup(name)));
    let candidates =
        std::iter::once((folder.join("workspace-v1.json"), Source::Workspace)).chain(backups);
    let mut chosen = None;
    let mut damaged = None;
    for (path, source) in candidates {
        match open_json(&path, false)
            .and_then(|input| import::saved_at(BufReader::new(input), false))
        {
            Ok(time) => {
                chosen = Some((path, source, time.unwrap_or(0)));
                break;
            }
            Err(error) if is_missing(&error) => {}
            Err(error @ StoreError::Damaged(_)) => damaged = damaged.or(Some(error)),
            Err(error) => return Err(error),
        }
    }
    let newest = chosen.as_ref().map_or(0, |(.., time)| *time);
    for (name, recorded_at) in newest_first(&folder.join("recovery-journal"), "edit-", ".json.gz")?
    {
        let path = folder.join("recovery-journal").join(&name);
        // A damaged entry is no reason to give up the older ones.
        let Ok(time) =
            open_json(&path, true).and_then(|input| import::saved_at(BufReader::new(input), true))
        else {
            continue;
        };
        if time.unwrap_or(recorded_at) > newest {
            chosen = Some((path, Source::Journal(name), 0));
        }
        break;
    }
    let Some((path, source, _)) = chosen else {
        return damaged.map_or(Ok(None), Err);
    };
    let journal = matches!(source, Source::Journal(_));
    let input = BufReader::new(open_json(&path, journal)?);
    Ok(Some((source, store.import(input, journal, now)?)))
}

/// The files of one kind, by the time in their names, newest first.
fn newest_first(folder: &Path, prefix: &str, suffix: &str) -> Result<Vec<(String, i64)>> {
    let entries = match fs::read_dir(folder) {
        Ok(entries) => entries,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => return Err(error.into()),
    };
    let mut files = Vec::new();
    for entry in entries {
        let Ok(name) = entry?.file_name().into_string() else {
            continue;
        };
        let middle = name
            .strip_prefix(prefix)
            .and_then(|rest| rest.strip_suffix(suffix));
        let Some((time, id)) = middle.and_then(|middle| middle.split_once('-')) else {
            continue;
        };
        if let Ok(time) = time.parse()
            && !id.is_empty()
            && id
                .bytes()
                .all(|byte| matches!(byte, b'0'..=b'9' | b'a'..=b'f' | b'-'))
        {
            files.push((name, time));
        }
    }
    files.sort_by(|(first, first_time), (second, second_time)| {
        (second_time, second).cmp(&(first_time, first))
    });
    Ok(files)
}

fn remove_database(path: &Path) -> Result<()> {
    for suffix in ["", "-wal", "-shm"] {
        let mut name = path.as_os_str().to_owned();
        name.push(suffix);
        match fs::remove_file(name) {
            Err(error) if error.kind() != io::ErrorKind::NotFound => return Err(error.into()),
            _ => {}
        }
    }
    Ok(())
}

/// Adds the files in `backups/` that the store does not have yet. `labels` are
/// the names the user gave them, by file name.
pub fn import_backups(
    store: &mut Store,
    folder: &Path,
    labels: &BTreeMap<String, String>,
) -> Result<BackupReport> {
    let folder = folder.join("backups");
    let mut report = BackupReport::default();
    // Oldest first, so versions are numbered in the order they were written.
    for (name, created_at) in newest_first(&folder, "snapshot-", ".json")?
        .into_iter()
        .rev()
    {
        let pinned = folder.join(format!("{name}.pin")).try_exists()?;
        let label = labels.get(&name).map_or("", String::as_str);
        let input = open_json(&folder.join(&name), false);
        match input.and_then(|input| {
            store.import_snapshot(&name, created_at, pinned, label, BufReader::new(input))
        }) {
            Ok(true) => report.added += 1,
            Ok(false) => report.known += 1,
            Err(StoreError::Damaged(reason)) => report.damaged.push((name, reason)),
            Err(error) => return Err(error),
        }
    }
    Ok(report)
}

fn import_personal_words(folder: &Path, store: &mut Store) -> Result<usize> {
    let raw = match fs::read(folder.join("spellcheck-v1.json")) {
        Ok(raw) => raw,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(0),
        Err(error) => return Err(error.into()),
    };
    // A damaged dictionary opens as an empty one today; the file stays.
    let words = Fields::parse(&raw)
        .ok()
        .filter(|fields| fields.get("version") == Some("1"))
        .and_then(|fields| serde_json::from_str::<Vec<String>>(fields.get("words")?).ok())
        .unwrap_or_default();
    let step = store.db.transaction()?;
    for word in &words {
        step.prepare_cached("INSERT OR IGNORE INTO personal_word (word) VALUES (?1)")?
            .execute([word])?;
    }
    step.commit()?;
    Ok(words.len())
}

fn is_missing(error: &StoreError) -> bool {
    matches!(error, StoreError::Io(error) if error.kind() == io::ErrorKind::NotFound)
}

fn open_json(path: &Path, compressed: bool) -> Result<Box<dyn Read>> {
    let file = File::open(path)?;
    let info = file.metadata()?;
    if !info.is_file() || info.len() > MAX_WORKSPACE_BYTES {
        return Err(StoreError::Damaged(
            "không phải tệp hoặc vượt quá 128 MB".into(),
        ));
    }
    Ok(if compressed {
        Box::new(GzDecoder::new(BufReader::new(file)).take(MAX_WORKSPACE_BYTES + 1024 * 1024))
    } else {
        Box::new(file)
    })
}
