//! Versions of documents, and the snapshots that say which versions belong
//! together. A document that did not change is stored once for all snapshots.

use std::collections::HashMap;
use std::io::{BufRead, Write};

use rusqlite::{Connection, OptionalExtension};
use serde::Deserialize;

use crate::blob::Hash;
use crate::error::{Result, StoreError};
use crate::json::{self, Fields, Writer, compress, decompress};
use crate::retention::expire;
use crate::store::{Store, sql};
use crate::{export, light};

/// One version of a document, with the newest snapshot that holds it.
#[derive(Debug, PartialEq, Eq)]
pub struct HistoryEntry {
    pub version: i64,
    pub title: String,
    pub updated_at: i64,
    pub saved_at: i64,
}

/// Why a snapshot was taken.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Reason {
    Auto,
    Manual,
    BeforeUpdate,
}

impl Reason {
    fn name(self) -> &'static str {
        match self {
            Self::Auto => "auto",
            Self::Manual => "manual",
            Self::BeforeUpdate => "before_update",
        }
    }
}

/// A snapshot that was just taken, and the ones that made room for it.
#[derive(Debug, PartialEq, Eq)]
pub struct Snapshot {
    pub id: String,
    pub expired: Vec<String>,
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
        link(&step, id, &versions)?;
        step.commit()?;
        Ok(true)
    }

    /// Whether a snapshot of this name is there.
    pub(crate) fn has_snapshot(&self, id: &str) -> Result<bool> {
        Ok(self
            .db
            .prepare_cached("SELECT 1 FROM snapshot WHERE id = ?1")?
            .exists([id])?)
    }

    /// Keeps the workspace as it is now, and drops what is too old. An automatic
    /// snapshot that would equal the newest one is not taken.
    pub fn snapshot(&mut self, reason: Reason, now: i64) -> Result<Option<Snapshot>> {
        if self.is_empty()? {
            return Ok(None);
        }
        let text = export::workspace(&self.db)?;
        let step = self.db.transaction()?;
        let mut versions = Vec::new();
        let outline = outline(&step, &Fields::parse(text.as_bytes())?, &mut versions)?;
        if reason == Reason::Auto {
            let newest: Option<Vec<u8>> = step
                .prepare_cached("SELECT outline FROM snapshot ORDER BY created_at DESC LIMIT 1")?
                .query_row([], |row| row.get(0))
                .optional()?;
            if let Some(newest) = newest
                && same_but_time(&decompress(&newest)?, &outline)?
            {
                return Ok(None);
            }
        }
        // The form of the older file names, which the page and old pins expect.
        let hash = Hash::of(outline.as_bytes()).to_string();
        let id = format!("snapshot-{now}-{}.json", &hash[..32]);
        step.prepare_cached(
            "INSERT INTO snapshot (id, created_at, reason, outline) VALUES (?1, ?2, ?3, ?4)",
        )?
        .execute((&id, now, reason.name(), compress(&outline)?))?;
        link(&step, &id, &versions)?;
        let expired = expire(&step)?;
        step.commit()?;
        Ok(Some(Snapshot { id, expired }))
    }

    pub fn set_pinned(&self, id: &str, pinned: bool) -> Result<()> {
        let query = "UPDATE snapshot SET pinned = ?2 WHERE id = ?1";
        found(id, self.db.prepare_cached(query)?.execute((id, pinned))?)
    }

    pub fn set_label(&self, id: &str, label: &str) -> Result<()> {
        let query = "UPDATE snapshot SET label = ?2 WHERE id = ?1";
        found(id, self.db.prepare_cached(query)?.execute((id, label))?)
    }

    /// Which version of a document each snapshot holds, as `(snapshot, version)`.
    /// A document no snapshot knows is looked for by its title: an import gets a
    /// new id. The second value tells which of the two it was.
    pub fn document_snapshots(
        &self,
        document: &str,
        title: &str,
    ) -> Result<(Vec<(String, i64)>, bool)> {
        let by_id = pairs(&self.db, sql::SNAPSHOTS_OF_DOCUMENT, document)?;
        if !by_id.is_empty() {
            return Ok((by_id, true));
        }
        let wanted = title_key(title);
        let mut found = Vec::new();
        if !wanted.is_empty() {
            let mut query = self
                .db
                .prepare_cached("SELECT DISTINCT document_id, title FROM version")?;
            let mut rows = query.query([])?;
            while let Some(row) = rows.next()? {
                if title_key(&row.get::<_, String>(1)?) == wanted {
                    found.push(row.get::<_, String>(0)?);
                }
            }
        }
        found.sort_unstable();
        found.dedup();
        let mut best = HashMap::new();
        for document in &found {
            for (snapshot, version) in pairs(&self.db, sql::SNAPSHOTS_OF_DOCUMENT, document)? {
                let row = self.version_row(version)?;
                let newer = best
                    .get(&snapshot)
                    .is_none_or(|(updated_at, _)| row.1 > *updated_at);
                if title_key(&row.0) == wanted && newer {
                    best.insert(snapshot, (row.1, version));
                }
            }
        }
        let best = best.into_iter().map(|(id, (_, version))| (id, version));
        Ok((best.collect(), false))
    }

    fn version_row(&self, id: i64) -> Result<(String, i64)> {
        Ok(self
            .db
            .prepare_cached("SELECT title, updated_at FROM version WHERE id = ?1")?
            .query_row([id], |row| Ok((row.get(0)?, row.get(1)?)))?)
    }

    /// A snapshot as JSON with hashes in place of pictures and files.
    pub fn light_snapshot(&self, id: &str) -> Result<String> {
        let outline: Vec<u8> = self
            .db
            .prepare_cached("SELECT outline FROM snapshot WHERE id = ?1")?
            .query_row([id], |row| row.get(0))
            .optional()?
            .ok_or_else(|| unknown(id))?;
        rebuild(&self.db, &decompress(&outline)?)
    }

    /// Writes a snapshot as the complete JSON it came from, without the spaces
    /// between its parts.
    pub fn export_snapshot(&self, id: &str, output: &mut impl Write) -> Result<()> {
        light::restore(&self.db, self.light_snapshot(id)?.as_bytes(), output)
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

fn unknown(id: &str) -> StoreError {
    StoreError::Incomplete(format!("bản lưu {id}"))
}

fn found(id: &str, changed: usize) -> Result<()> {
    if changed == 0 {
        return Err(unknown(id));
    }
    Ok(())
}

fn link(db: &Connection, snapshot: &str, versions: &[i64]) -> Result<()> {
    for version in versions {
        db.prepare_cached(
            "INSERT OR IGNORE INTO snapshot_version (snapshot_id, version_id) VALUES (?1, ?2)",
        )?
        .execute((snapshot, version))?;
    }
    Ok(())
}

fn pairs(db: &Connection, query: &str, document: &str) -> Result<Vec<(String, i64)>> {
    let mut query = db.prepare_cached(query)?;
    let rows = query.query_map([document], |row| Ok((row.get(0)?, row.get(1)?)))?;
    Ok(rows.collect::<std::result::Result<_, _>>()?)
}

/// Titles that differ only in case or spaces are the same.
fn title_key(title: &str) -> String {
    let words: Vec<_> = title.split_whitespace().collect();
    words.join(" ").to_lowercase()
}

fn same_but_time(first: &str, second: &str) -> Result<bool> {
    let without = |text: &str| -> Result<Vec<(String, String)>> {
        let fields = Fields::parse(text.as_bytes())?;
        let mut rest: Vec<_> = (fields.0.iter())
            .filter(|(name, _)| name != "savedAt")
            .map(|(name, value)| (name.clone(), value.get().to_string()))
            .collect();
        rest.sort_unstable();
        Ok(rest)
    };
    Ok(without(first)? == without(second)?)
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
