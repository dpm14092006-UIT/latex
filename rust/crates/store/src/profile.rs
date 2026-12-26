//! Moves a whole data folder of an older version. No old file is changed or
//! removed; a move that fails leaves nothing behind.

use std::collections::{BTreeMap, HashSet};
use std::fs::{self, File};
use std::io::{self, BufReader, Read};
use std::path::{Path, PathBuf};

use flate2::read::GzDecoder;

use crate::error::{Result, StoreError};
use crate::import::{self, Imported};
use crate::json::Fields;
use crate::light;
use crate::save::parse_generation;
use crate::store::Store;

pub const DATABASE_NAME: &str = "studio.db";
pub(crate) const WORKSPACE_NAME: &str = "workspace-v1.json";
const MAX_WORKSPACE_BYTES: u64 = 128 * 1024 * 1024;

/// Which file the workspace was read from.
#[derive(Clone, Debug, PartialEq, Eq)]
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

fn import_newest(folder: &Path, store: &mut Store, now: i64) -> Result<Option<(Source, Imported)>> {
    let Some(copy) = newest_copy(folder)? else {
        return Ok(None);
    };
    let imported = store.import(copy.read()?, copy.is_journal(), now, copy.generation)?;
    Ok(Some((copy.source, imported)))
}

/// One readable copy of the workspace among the files of older versions.
pub(crate) struct Copy {
    pub path: PathBuf,
    pub source: Source,
    pub time: i64,
    pub generation: Option<u64>,
}

impl Copy {
    pub fn is_journal(&self) -> bool {
        matches!(self.source, Source::Journal(_))
    }

    pub fn read(&self) -> Result<BufReader<Box<dyn Read>>> {
        Ok(BufReader::new(open_json(&self.path, self.is_journal())?))
    }
}

/// Makes the choice the app has always made: the main file, or the newest
/// readable backup when it is damaged or gone; then a journal entry if that is
/// newer. While a database is in use the main file is only written on closing,
/// so a newer backup wins over it as well.
fn newest_copy(folder: &Path) -> Result<Option<Copy>> {
    let mut damaged = None;
    let mut chosen: Option<Copy> = None;
    let mut consider = |path: PathBuf, source, stop: bool| -> Result<bool> {
        match saved_at(&path, false) {
            Ok(time) => {
                let time = time.unwrap_or(0);
                if chosen.as_ref().is_none_or(|copy| time > copy.time) {
                    chosen = Some(Copy {
                        path,
                        source,
                        time,
                        generation: None,
                    });
                }
                Ok(stop)
            }
            Err(error) if is_missing(&error) => Ok(false),
            Err(error @ StoreError::Damaged(_)) => {
                damaged.get_or_insert(error);
                Ok(false)
            }
            Err(error) => Err(error),
        }
    };
    consider(folder.join(WORKSPACE_NAME), Source::Workspace, false)?;
    for (name, _) in newest_first(&folder.join("backups"), "snapshot-", ".json")? {
        if consider(
            folder.join("backups").join(&name),
            Source::Backup(name),
            true,
        )? {
            break;
        }
    }
    let newest = chosen.as_ref().map_or(0, |copy| copy.time);
    match newer_journal(folder, newest, None, false, false)?.or(chosen) {
        Some(copy) => Ok(Some(copy)),
        None => damaged.map_or(Ok(None), Err),
    }
}

/// The newest readable journal entry based on this database generation. Old
/// journals have only a clock, so keep their strict timestamp comparison.
pub(crate) fn newer_journal(
    folder: &Path,
    time: i64,
    generation: Option<u64>,
    restored: bool,
    newer_main: bool,
) -> Result<Option<Copy>> {
    let folder = folder.join("recovery-journal");
    for (name, recorded_at) in newest_first(&folder, "edit-", ".json.gz")? {
        // The name tells when it was written, which is after it was saved.
        if generation.is_none() && recorded_at <= time {
            break;
        }
        let path = folder.join(&name);
        if generation.is_some() {
            // App-written headers precede the workspace. Old entries can hold
            // 128 MB of pictures: inspect only their small header on this path.
            match generation_prefix(&path) {
                Ok(Some(None)) if recorded_at <= time => continue,
                Err(_) => continue,
                Ok(Some(Some(based_on))) if Some(based_on) != generation && !restored => continue,
                _ => {}
            }
        }
        // A damaged entry is no reason to give up the older ones.
        let Ok((saved, based_on)) = journal_metadata(&path) else {
            continue;
        };
        let saved = saved.unwrap_or(recorded_at);
        let newer = match (generation, based_on) {
            (Some(current), Some(based_on)) => {
                current == based_on || restored && based_on > current && saved > time
            }
            _ => saved > time,
        };
        // A current-generation receipt orders same-time app fallbacks; a
        // strictly newer legacy file still wins over the earlier receipt.
        let current_receipt = generation.is_some() && based_on == generation;
        if newer && (!newer_main || saved > time || saved == time && current_receipt) {
            return Ok(Some(Copy {
                path,
                source: Source::Journal(name),
                time: saved,
                generation: based_on,
            }));
        }
    }
    Ok(None)
}

fn generation_prefix(path: &Path) -> Result<Option<Option<u64>>> {
    let mut prefix = Vec::new();
    open_json(path, true)?.take(1024).read_to_end(&mut prefix)?;
    let Some(end) = memchr::memmem::find(&prefix, b",\"workspace\":") else {
        return Ok(None);
    };
    prefix.truncate(end);
    prefix.push(b'}');
    let header = Fields::parse(&prefix)?;
    header
        .get("databaseGeneration")
        .map(|raw| {
            parse_generation(raw)
                .ok_or_else(|| StoreError::Damaged("số lần lưu của nhật ký không hợp lệ".into()))
        })
        .transpose()
        .map(Some)
}

fn journal_metadata(path: &Path) -> Result<(Option<i64>, Option<u64>)> {
    let light = light::skim(BufReader::new(open_json(path, true)?))?;
    let header = Fields::parse(&light)?;
    let generation = header
        .get("databaseGeneration")
        .map(|raw| {
            parse_generation(raw)
                .ok_or_else(|| StoreError::Damaged("số lần lưu của nhật ký không hợp lệ".into()))
        })
        .transpose()?;
    let workspace = import::entry(&light, true)?;
    import::as_projects(workspace.as_bytes())?;
    let time = Fields::parse(workspace.as_bytes())?
        .text("savedAt")
        .as_deref()
        .and_then(import::milliseconds);
    Ok((time, generation))
}

/// When the workspace in a file was saved, if the file can be used.
pub(crate) fn saved_at(path: &Path, journal: bool) -> Result<Option<i64>> {
    import::saved_at(BufReader::new(open_json(path, journal)?), journal)
}

/// The files of one kind, by the time in their names, newest first.
pub(crate) fn newest_first(
    folder: &Path,
    prefix: &str,
    suffix: &str,
) -> Result<Vec<(String, i64)>> {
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

pub(crate) fn remove_database(path: &Path) -> Result<()> {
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
        let label = labels.get(&name).map_or("", String::as_str);
        match import_backup(store, &folder, &name, created_at, label) {
            Ok(true) => report.added += 1,
            Ok(false) => report.known += 1,
            Err(StoreError::Damaged(reason)) => report.damaged.push((name, reason)),
            Err(error) => return Err(error),
        }
    }
    Ok(report)
}

fn import_backup(
    store: &mut Store,
    folder: &Path,
    name: &str,
    created_at: i64,
    label: &str,
) -> Result<bool> {
    let pinned = folder.join(format!("{name}.pin")).try_exists()?;
    let input = BufReader::new(open_json(&folder.join(name), false)?);
    store.import_snapshot(name, created_at, pinned, label, input)
}

/// Adds the newest file in `backups/` that the store does not have yet. Answers
/// its name, or `None` when all are there. One that cannot be read is put into
/// `skipped`; it stays where it is.
pub fn import_next_backup(
    store: &mut Store,
    folder: &Path,
    skipped: &mut HashSet<String>,
) -> Result<Option<String>> {
    let folder = folder.join("backups");
    for (name, created_at) in newest_first(&folder, "snapshot-", ".json")? {
        if skipped.contains(&name) || store.has_snapshot(&name)? {
            continue;
        }
        match import_backup(store, &folder, &name, created_at, "") {
            Err(StoreError::Damaged(_) | StoreError::Io(_) | StoreError::Locked(_)) => {
                skipped.insert(name.clone());
            }
            result => drop(result?),
        }
        return Ok(Some(name));
    }
    Ok(None)
}

/// Removes the files of snapshots that are too old. What cannot be removed now
/// is imported and removed again some other time.
pub fn remove_backup_files(folder: &Path, names: &[String]) {
    for name in names {
        for suffix in ["", ".pin"] {
            let _ = fs::remove_file(folder.join("backups").join(format!("{name}{suffix}")));
        }
    }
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

pub(crate) fn is_missing(error: &StoreError) -> bool {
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
