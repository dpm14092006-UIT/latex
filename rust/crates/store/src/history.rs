//! Versions of documents, and the snapshots that say which versions belong
//! together. A document that did not change is stored once for all snapshots.

use std::io::{BufRead, Write};

use rusqlite::{Connection, OptionalExtension};

use crate::blob::Hash;
use crate::error::{Result, StoreError};
use crate::json::{self, Fields, Writer, compress, decompress};
use crate::light;
use crate::store::{Store, sql};

/// One version of a document, with the newest snapshot that holds it.
#[derive(Debug, PartialEq, Eq)]
pub struct HistoryEntry {
    pub version: i64,
    pub title: String,
    pub updated_at: i64,
    pub saved_at: i64,
}

#[derive(Debug, PartialEq, Eq)]
pub struct SnapshotEntry {
    pub id: String,
    pub created_at: i64,
    pub pinned: bool,
    pub label: String,
}

impl Store {
    /// Adds one old backup file. Returns `false` when it is already there.
    pub fn import_snapshot(
        &mut self,
        id: &str,
        created_at: i64,
        pinned: bool,
        label: &str,
        input: impl BufRead,
    ) -> Result<bool> {
        let step = self.db.transaction()?;
        if step
            .prepare_cached("SELECT 1 FROM snapshot WHERE id = ?1")?
            .exists([id])?
        {
            return Ok(false);
        }
        let light = light::extract(&step, input, created_at)?;
        let root = Fields::parse(&light)?;
        if root.get("version") != Some("1") {
            return Err(StoreError::Damaged("không phải không gian làm việc".into()));
        }
        let mut versions = Vec::new();
        let outline = outline(&step, &root, &mut versions)?;
        if rebuild(&step, &outline)?.as_bytes() != light {
            return Err(StoreError::Mismatch(format!("bản sao lưu {id}")));
        }
        step.prepare_cached("INSERT INTO snapshot (id, created_at, reason, pinned, label, outline) VALUES (?1, ?2, 'imported', ?3, ?4, ?5)")?
            .execute((id, created_at, pinned, label, compress(&outline)?))?;
        let mut link = step.prepare_cached(
            "INSERT OR IGNORE INTO snapshot_version (snapshot_id, version_id) VALUES (?1, ?2)",
        )?;
        for version in versions {
            link.execute((id, version))?;
        }
        drop(link);
        step.commit()?;
        Ok(true)
    }

    /// Writes a snapshot as the complete JSON it came from, without the spaces
    /// between its parts.
    pub fn export_snapshot(&self, id: &str, output: &mut impl Write) -> Result<()> {
        let outline: Vec<u8> = self
            .db
            .prepare_cached("SELECT outline FROM snapshot WHERE id = ?1")?
            .query_row([id], |row| row.get(0))
            .optional()?
            .ok_or_else(|| StoreError::Damaged(format!("thiếu bản sao lưu {id}")))?;
        light::restore(
            &self.db,
            rebuild(&self.db, &decompress(&outline)?)?.as_bytes(),
            output,
        )
    }

    /// Every snapshot, newest first.
    pub fn snapshots(&self) -> Result<Vec<SnapshotEntry>> {
        let mut query = self.db.prepare_cached(sql::SNAPSHOTS)?;
        let rows = query.query_map([], |row| {
            Ok(SnapshotEntry {
                id: row.get(0)?,
                created_at: row.get(1)?,
                pinned: row.get(2)?,
                label: row.get(3)?,
            })
        })?;
        Ok(rows.collect::<std::result::Result<_, _>>()?)
    }

    /// Every version of one document, newest first. No content is read.
    pub fn history(&self, document: &str) -> Result<Vec<HistoryEntry>> {
        let mut query = self.db.prepare_cached(sql::HISTORY)?;
        let rows = query.query_map([document], |row| {
            Ok(HistoryEntry {
                version: row.get(0)?,
                title: row.get(1)?,
                updated_at: row.get(2)?,
                saved_at: row.get(3)?,
            })
        })?;
        Ok(rows.collect::<std::result::Result<_, _>>()?)
    }

    /// The JSON of one version, with hashes in place of pictures.
    pub fn version(&self, id: i64) -> Result<String> {
        version(&self.db, id)
    }
}

fn version(db: &Connection, id: i64) -> Result<String> {
    db.prepare_cached(sql::VERSION)?
        .query_row([id], |row| Ok(decompress(row.get_ref(0)?.as_blob()?)))
        .optional()?
        .ok_or_else(|| StoreError::Damaged(format!("thiếu phiên bản {id}")))?
}

/// The workspace with every document stored as a version and replaced by a
/// reference. Anything else is copied as it is.
fn outline(db: &Connection, root: &Fields, versions: &mut Vec<i64>) -> Result<String> {
    replace_tasks(root, |raw| {
        let Some(fields) = json::object(raw) else {
            return Ok(raw.to_string());
        };
        let document = fields.text("id").unwrap_or_default();
        let hash = Hash::of(raw.as_bytes());
        let known = db
            .prepare_cached("SELECT id FROM version WHERE document_id = ?1 AND content_hash = ?2")?
            .query_row((&document, hash.0), |row| row.get(0))
            .optional()?;
        let id = match known {
            Some(id) => id,
            None => {
                let updated_at = fields
                    .get("updatedAt")
                    .and_then(|raw| raw.parse::<i64>().ok())
                    .unwrap_or(0);
                let title = fields.text("title").unwrap_or_default();
                db.prepare_cached("INSERT INTO version (document_id, content_hash, updated_at, title, content) VALUES (?1, ?2, ?3, ?4, ?5)")?
                    .execute((document, hash.0, updated_at, title, compress(raw)?))?;
                db.last_insert_rowid()
            }
        };
        versions.push(id);
        Ok(format!("{{\"version\":{id}}}"))
    })
}

fn rebuild(db: &Connection, outline: &str) -> Result<String> {
    replace_tasks(&Fields::parse(outline.as_bytes())?, |raw| {
        let id = json::object(raw).and_then(|fields| fields.get("version")?.parse().ok());
        id.map_or_else(|| Ok(raw.to_string()), |id| version(db, id))
    })
}

/// Copies the workspace, passing each entry of each `tasks` list through `change`.
fn replace_tasks(root: &Fields, mut change: impl FnMut(&str) -> Result<String>) -> Result<String> {
    let mut result = Writer::new();
    for (name, value) in &root.0 {
        let Some(projects) = json::array(value.get()).filter(|_| name == "projects") else {
            result.field(name, value.get());
            continue;
        };
        let mut copies = Vec::new();
        for raw in projects {
            let Some(project) = json::object(raw.get()) else {
                copies.push(raw.get().to_string());
                continue;
            };
            let mut copy = Writer::new();
            for (name, value) in &project.0 {
                match json::array(value.get()).filter(|_| name == "tasks") {
                    Some(tasks) => {
                        let tasks = tasks
                            .iter()
                            .map(|raw| change(raw.get()))
                            .collect::<Result<Vec<_>>>()?;
                        copy.field(name, &json::list(tasks));
                    }
                    None => copy.field(name, value.get()),
                }
            }
            copies.push(copy.finish());
        }
        result.field(name, &json::list(copies));
    }
    Ok(result.finish())
}
