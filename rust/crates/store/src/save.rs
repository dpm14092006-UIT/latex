//! Saves the open workspace. The page sends the same JSON as always, except
//! that a document it did not change is only named by its id.

use std::collections::HashSet;
use std::io::BufRead;

use rusqlite::{Connection, OptionalExtension};

use crate::blob::{self, FileInfo, Hash};
use crate::error::{Result, StoreError};
use crate::import::{as_projects, entry, milliseconds};
use crate::json::{self, Fields};
use crate::store::Store;
use crate::{light, rows};

/// Pictures nobody uses stay this long, for an undo or an older window.
const KEEP_UNUSED_MS: i64 = 24 * 60 * 60 * 1000;
/// A generation also travels through JavaScript, without rounding.
pub(crate) const MAX_GENERATION: u64 = 9_007_199_254_740_991;

pub struct Saved {
    pub generation: u64,
    /// The hash of each picture and file that came with its bytes, in order.
    pub stored: Vec<Option<Hash>>,
    /// The new revision of each document that was not only named. The next save
    /// may send edits on top of it.
    pub revisions: Vec<(String, i64)>,
}

impl Store {
    /// Makes the store equal to `input` in one step: all of it or nothing.
    /// `whole` says that the page sent all it has.
    pub fn save(&mut self, input: impl BufRead, whole: bool, now: i64) -> Result<Saved> {
        let step = self.db.transaction()?;
        let (light, stored) = light::receive(&step, input, whole, now)?;
        let revisions = write(&step, &light)?;
        let generation = advance_generation(&step, None)?;
        crate::live::remember_older_stamp(&step)?;
        step.commit()?;
        Ok(Saved {
            stored,
            revisions,
            generation,
        })
    }

    /// Identifies the last committed workspace, independently of its clock.
    pub fn generation(&self) -> Result<u64> {
        generation(&self.db)
    }

    /// Keeps one picture or file for a page that is about to name it.
    pub fn put_file(&self, bytes: &[u8], now: i64) -> Result<FileInfo> {
        let hash = blob::put(&self.db, bytes, now)?;
        blob::info(&self.db, hash)?
            .ok_or_else(|| StoreError::Damaged(format!("không ghi được tệp {hash}")))
    }

    /// Makes the store equal to a file of an older version.
    pub(crate) fn replace(
        &mut self,
        input: impl BufRead,
        journal: bool,
        now: i64,
        based_on: Option<u64>,
    ) -> Result<()> {
        let step = self.db.transaction()?;
        let light = light::extract(&step, input, now)?;
        write(
            &step,
            as_projects(entry(&light, journal)?.as_bytes())?.as_bytes(),
        )?;
        advance_generation(&step, based_on)?;
        Ok(step.commit()?)
    }

    /// Whether there is no workspace yet, as on the first start.
    pub fn is_empty(&self) -> Result<bool> {
        Ok(!self.db.prepare_cached("SELECT 1 FROM folder")?.exists([])?)
    }

    /// When the page says it saved what is stored now, in milliseconds.
    pub(crate) fn saved_at(&self) -> Result<Option<i64>> {
        let time = self.setting("workspace.savedAt")?;
        Ok(time
            .as_deref()
            .and_then(json::text)
            .as_deref()
            .and_then(milliseconds))
    }

    pub(crate) fn setting(&self, key: &str) -> Result<Option<String>> {
        let mut query = self
            .db
            .prepare_cached("SELECT value FROM setting WHERE key = ?1")?;
        Ok(query.query_row([key], |row| row.get(0)).optional()?)
    }

    /// Deletes pictures that no document, version or setting names any more.
    /// Only for the moment before a page gets its data: an open page may still
    /// bring one back with an undo.
    pub fn remove_unused_blobs(&mut self, now: i64) -> Result<usize> {
        let step = self.db.transaction()?;
        let mut old = Vec::new();
        {
            let mut query = step.prepare_cached(
                "SELECT hash FROM blob WHERE created_at < ?1 AND NOT EXISTS (SELECT 1 FROM file WHERE blob_hash = hash)",
            )?;
            let rows = query.query_map([now - KEEP_UNUSED_MS], |row| Ok(Hash(row.get(0)?)))?;
            for hash in rows {
                old.push(hash?);
            }
        }
        if old.is_empty() {
            return Ok(0);
        }
        let used = used_blobs(&step)?;
        old.retain(|hash| !used.contains(hash));
        for hash in &old {
            step.prepare_cached("DELETE FROM blob WHERE hash = ?1")?
                .execute([hash.0])?;
        }
        step.commit()?;
        if !old.is_empty() {
            self.db.execute_batch("PRAGMA incremental_vacuum;")?;
        }
        Ok(old.len())
    }
}

pub(crate) fn parse_generation(raw: &str) -> Option<u64> {
    raw.parse().ok().filter(|value| *value <= MAX_GENERATION)
}

fn generation(db: &Connection) -> Result<u64> {
    let raw: Option<String> = db
        .prepare_cached("SELECT value FROM setting WHERE key = 'store.generation'")?
        .query_row([], |row| row.get(0))
        .optional()?;
    match raw {
        None => Ok(0),
        Some(raw) => parse_generation(&raw)
            .ok_or_else(|| StoreError::Damaged("số lần lưu không hợp lệ".into())),
    }
}

pub(crate) fn advance_generation(db: &Connection, based_on: Option<u64>) -> Result<u64> {
    let next = generation(db)?.max(based_on.unwrap_or(0)) + 1;
    if next > MAX_GENERATION {
        return Err(StoreError::Mismatch("số lần lưu đã đạt giới hạn".into()));
    }
    db.prepare_cached(
        "INSERT OR REPLACE INTO setting (key, value) VALUES ('store.generation', ?1)",
    )?
    .execute([next.to_string()])?;
    Ok(next)
}

/// Reads every text instead of keeping count: a wrong count loses a picture.
fn used_blobs(db: &Connection) -> Result<HashSet<Hash>> {
    let mut used = HashSet::new();
    for query in [
        "SELECT content FROM part",
        "SELECT content FROM version",
        "SELECT outline FROM snapshot",
        "SELECT patch FROM edit",
    ] {
        let mut query = db.prepare(query)?;
        let mut rows = query.query([])?;
        while let Some(row) = rows.next()? {
            let text = json::decompress(row.get_ref(0)?.as_blob().map_err(rusqlite::Error::from)?)?;
            light::references(text.as_bytes(), &mut used);
        }
    }
    for query in [
        "SELECT value FROM setting",
        "SELECT extra FROM folder WHERE extra IS NOT NULL",
        "SELECT extra FROM document WHERE extra IS NOT NULL",
    ] {
        let mut query = db.prepare(query)?;
        let mut rows = query.query([])?;
        while let Some(row) = rows.next()? {
            let text = row.get_ref(0)?.as_str().map_err(rusqlite::Error::from)?;
            light::references(text.as_bytes(), &mut used);
        }
    }
    Ok(used)
}

/// One entry of `tasks`.
enum Entry<'a> {
    Unchanged,
    Changed(Fields<'a>),
}

fn write(db: &Connection, light: &[u8]) -> Result<Vec<(String, i64)>> {
    let root = Fields::parse(light)?;
    let projects = root
        .get("projects")
        .and_then(json::array)
        .filter(|list| !list.is_empty() && root.get("version") == Some("1"))
        .ok_or_else(|| StoreError::Damaged("không phải không gian làm việc".into()))?;
    write_settings(db, &root)?;

    let mut gone = ids(db, "SELECT id FROM document")?;
    let mut old_folders = ids(db, "SELECT id FROM folder")?;
    let mut seen = HashSet::new();
    let mut unchanged = HashSet::new();
    let mut revisions = Vec::new();
    for (position, raw) in (0_i64..).zip(projects) {
        let (folder, project) = json::object(raw.get())
            .and_then(|fields| Some((new_id(fields.text("id")?, &mut seen)?, fields)))
            .ok_or_else(|| StoreError::Damaged("thư mục không có mã riêng".into()))?;
        let mut documents = Vec::new();
        for raw in project
            .get("tasks")
            .and_then(json::array)
            .ok_or_else(|| StoreError::Damaged(format!("thư mục {folder} không có danh sách")))?
        {
            let (id, entry) = match json::text(raw.get()) {
                Some(id) => (Some(id), Entry::Unchanged),
                None => json::object(raw.get()).map_or((None, Entry::Unchanged), |fields| {
                    (fields.text("id"), Entry::Changed(fields))
                }),
            };
            let id = id
                .and_then(|id| new_id(id, &mut seen))
                .ok_or_else(|| StoreError::Damaged("tài liệu không có mã riêng".into()))?;
            let stored = gone.remove(&id);
            if matches!(entry, Entry::Unchanged) {
                if !stored {
                    return Err(StoreError::Incomplete(format!("tài liệu {id}")));
                }
                unchanged.insert(id.clone());
            }
            documents.push((id, entry));
        }
        let known = documents.iter().map(|(id, _)| id.clone()).collect();
        rows::write_folder(db, position, &folder, &project, &known)?;
        old_folders.remove(&folder);
        for (position, (id, entry)) in (0_i64..).zip(&documents) {
            match entry {
                Entry::Changed(fields) => {
                    let revision = rows::write_document(db, &folder, position, id, fields, &known)?;
                    revisions.push((id.clone(), revision));
                }
                Entry::Unchanged => {
                    db.prepare_cached(
                        "UPDATE document SET folder_id = ?2, position = ?3 WHERE id = ?1 AND (folder_id, position) <> (?2, ?3)",
                    )?
                    .execute((id, &folder, position))?;
                }
            }
        }
    }
    for id in &gone {
        // The link of a version to its master goes with the master, and the
        // store no longer knows what the page still has there.
        let mut versions = db.prepare_cached("SELECT id FROM document WHERE cv_master_id = ?1")?;
        for version in versions.query_map([id], |row| row.get::<_, String>(0))? {
            if unchanged.contains(&version?) {
                return Err(StoreError::Incomplete(format!("bản gốc {id}")));
            }
        }
        db.prepare_cached("DELETE FROM document WHERE id = ?1")?
            .execute([id])?;
    }
    for id in &old_folders {
        db.prepare_cached("DELETE FROM folder WHERE id = ?1")?
            .execute([id])?;
    }
    Ok(revisions)
}

fn write_settings(db: &Connection, root: &Fields) -> Result<()> {
    let mut old = ids(
        db,
        "SELECT key FROM setting WHERE key >= 'workspace.' AND key < 'workspace/'",
    )?;
    for (name, value) in root.0.iter().filter(|(name, _)| name != "projects") {
        let key = format!("workspace.{name}");
        db.prepare_cached(
            "INSERT INTO setting (key, value) VALUES (?1, ?2)
             ON CONFLICT (key) DO UPDATE SET value = excluded.value WHERE value <> excluded.value",
        )?
        .execute((&key, value.get()))?;
        old.remove(&key);
    }
    for key in &old {
        db.prepare_cached("DELETE FROM setting WHERE key = ?1")?
            .execute([key])?;
    }
    Ok(())
}

fn new_id(id: String, seen: &mut HashSet<String>) -> Option<String> {
    (!id.is_empty() && seen.insert(id.clone())).then_some(id)
}

fn ids(db: &Connection, query: &str) -> Result<HashSet<String>> {
    let mut query = db.prepare_cached(query)?;
    let rows = query.query_map([], |row| row.get(0))?;
    Ok(rows.collect::<std::result::Result<_, _>>()?)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn generations_are_safe_integers_and_advance_only_with_the_workspace() {
        let mut store = Store::in_memory();
        let text =
            br#"{"version":1,"projects":[{"id":"p","tasks":[{"id":"a","title":"before"}]}]}"#;
        assert_eq!(store.generation().unwrap(), 0);
        assert_eq!(store.save(text.as_slice(), true, 1).unwrap().generation, 1);
        let before = store.light_workspace().unwrap().0;
        assert!(store.save(b"{}".as_slice(), true, 2).is_err());
        assert_eq!(store.generation().unwrap(), 1);
        for invalid in ["-1", "1.5", "\"1\"", "9007199254740992"] {
            store.set_generation_for_test(invalid);
            assert!(matches!(store.generation(), Err(StoreError::Damaged(_))));
        }
        store.set_generation_for_test(&MAX_GENERATION.to_string());
        let changed = String::from_utf8(text.to_vec())
            .unwrap()
            .replace("before", "after");
        assert!(matches!(
            store.save(changed.as_bytes(), true, 3),
            Err(StoreError::Mismatch(_))
        ));
        assert_eq!(store.generation().unwrap(), MAX_GENERATION);
        assert_eq!(store.light_workspace().unwrap().0, before);
    }

    impl Store {
        fn set_generation_for_test(&self, raw: &str) {
            self.db
                .execute(
                    "INSERT OR REPLACE INTO setting (key, value) VALUES ('store.generation', ?1)",
                    [raw],
                )
                .unwrap();
        }
    }
}
