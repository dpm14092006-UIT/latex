//! Writes the live tables back as the `workspace-v1.json` older versions read.

use std::collections::{HashMap, HashSet};
use std::io::Write;

use rusqlite::{Connection, OptionalExtension};
use serde_json::value::RawValue;

use crate::blob::{self, FileInfo};
use crate::error::{Result, StoreError};
use crate::import::{identified, tasks};
use crate::json::{self, Fields, Writer, decompress, quote};
use crate::rows::{self, FLAGS, PARTS};
use crate::store::{Store, sql};
use crate::{edits, light};

impl Store {
    /// Writes the complete JSON, pictures included, without holding it in memory.
    pub fn export_workspace(&self, output: &mut impl Write) -> Result<()> {
        light::restore(&self.db, workspace(&self.db)?.as_bytes(), output)
    }

    /// The same JSON with hashes in place of pictures and files, and what a page
    /// has to know about each of them.
    pub fn light_workspace(&self) -> Result<(String, Vec<FileInfo>)> {
        let text = workspace(&self.db)?;
        let files = self.files_in(&text)?;
        Ok((text, files))
    }

    /// What is known of the pictures and files a text names.
    pub fn files_in(&self, text: &str) -> Result<Vec<FileInfo>> {
        let mut hashes = HashSet::new();
        light::references(text.as_bytes(), &mut hashes);
        let mut files = Vec::with_capacity(hashes.len());
        for hash in hashes {
            files.extend(blob::info(&self.db, hash)?);
        }
        Ok(files)
    }
}

/// The workspace JSON with hashes in place of pictures.
pub(crate) fn workspace(db: &Connection) -> Result<String> {
    let mut root = Writer::new();
    let mut settings = db.prepare_cached(
        "SELECT substr(key, 11), value FROM setting WHERE key >= 'workspace.' AND key < 'workspace/' ORDER BY key",
    )?;
    let mut rows = settings.query([])?;
    while let Some(row) = rows.next()? {
        root.field(&row.get::<_, String>(0)?, &valid(row.get(1)?)?);
    }
    let mut projects = Vec::new();
    let mut seen = HashSet::new();
    let mut folders = db.prepare_cached(
        "SELECT id, name, kind, active_document_id, spelling_words, symbol_meanings, extra FROM folder ORDER BY position",
    )?;
    let mut rows = folders.query([])?;
    while let Some(row) = rows.next()? {
        let id: String = row.get(0)?;
        let mut project = Overridden::new(row.get(6)?)?;
        project.field("id", &quote(&id));
        project.field("name", &quote(&row.get::<_, String>(1)?));
        if row.get::<_, String>(2)? == "cv" {
            project.field("kind", "\"cv\"");
        }
        let mut documents =
            db.prepare_cached("SELECT id FROM document WHERE folder_id = ?1 ORDER BY position")?;
        let ids = documents.query_map([&id], |row| row.get::<_, String>(0))?;
        let tasks = ids
            .map(|id| {
                let id = id?;
                let task = document(db, &id)?;
                seen.insert(id);
                Ok(task)
            })
            .collect::<Result<Vec<_>>>()?;
        project.field("tasks", &json::list(tasks));
        if let Some(active) = row.get::<_, Option<String>>(3)? {
            project.field("activeTaskId", &quote(&active));
        }
        project.field("spellcheckWords", &valid(row.get(4)?)?);
        project.field("mathSymbolMeanings", &valid(row.get(5)?)?);
        projects.push(project.finish());
    }
    root.field("projects", &json::list(projects));
    // With a damaged index a document could be missing, look empty, or have the
    // text of another one.
    let found: bool = db
        .prepare_cached(
            "SELECT (SELECT count(*) FROM document) = ?1 AND (SELECT count(*) FROM part) = (SELECT count(DISTINCT part.rowid) FROM document CROSS JOIN part ON document_id = document.id
               AND part.kind IN ('body', 'source', 'settings', 'notes'))",
        )?
        .query_row([seen.len() as i64], |row| row.get(0))?;
    if !found {
        return Err(StoreError::Damaged(
            "không tìm thấy một phần tài liệu".into(),
        ));
    }
    Ok(root.finish())
}

/// JSON that goes out as it is stored: one damaged value would spoil the rest.
fn valid(raw: String) -> Result<String> {
    serde_json::from_str::<&RawValue>(&raw)?;
    Ok(raw)
}

pub(crate) fn document(db: &Connection, id: &str) -> Result<String> {
    let mut query = db.prepare_cached(
        "SELECT title, updated_at, cv_master_id, template_id, uses_source, has_source_backup, source_trusted, in_compilation,
           page_break_before, is_placeholder, extra FROM document WHERE id = ?1",
    )?;
    let mut rows = query.query([id])?;
    let row = rows
        .next()?
        .ok_or_else(|| StoreError::Damaged(format!("thiếu tài liệu {id}")))?;
    let mut task = Overridden::new(row.get(10)?)?;
    task.field("id", &quote(id));
    task.field("title", &quote(&row.get::<_, String>(0)?));
    task.field("updatedAt", &row.get::<_, i64>(1)?.to_string());
    if let Some(master) = row.get::<_, Option<String>>(2)? {
        task.field("cvBase", &quote(&master));
    }
    task.field(
        "activeDocumentTemplateId",
        &quote(&row.get::<_, String>(3)?),
    );
    for (index, (name, _, default)) in FLAGS.iter().enumerate() {
        let value: bool = row.get(4 + index)?;
        if *name != "emptyPlaceholder" || value != *default {
            task.field(name, &value.to_string());
        }
    }
    for (kind, name) in PARTS {
        let content = if kind == "body" {
            edits::body(db, id)?
        } else {
            db.prepare_cached(sql::PART)?
                .query_row([id, kind], |row| Ok(decompress(row.get_ref(0)?.as_blob()?)))
                .optional()?
                .transpose()?
        };
        match content {
            Some(content) => task.field(name, &content),
            None if kind == "source" => task.field(name, "\"\""),
            None => {}
        }
    }
    let files = rows::stored_files(db, id)?.into_iter().map(|(name, hash)| {
        let mut asset = Writer::new();
        asset.field("filename", &quote(&name));
        asset.field("data", &light::file_value(hash));
        asset.finish()
    });
    task.field("assets", &json::list(files));
    Ok(task.finish())
}

/// An object whose `extra` fields win over the columns.
struct Overridden {
    object: Writer,
    extra: String,
    names: HashSet<String>,
}

impl Overridden {
    fn new(extra: Option<String>) -> Result<Self> {
        let extra = extra.unwrap_or_else(|| "{}".into());
        let names = Fields::parse(extra.as_bytes())?
            .0
            .into_iter()
            .map(|(name, _)| name)
            .collect();
        Ok(Self {
            object: Writer::new(),
            extra,
            names,
        })
    }

    fn field(&mut self, name: &str, raw: &str) {
        if !self.names.contains(name) {
            self.object.field(name, raw);
        }
    }

    fn finish(mut self) -> String {
        for (name, value) in json::object(&self.extra)
            .into_iter()
            .flat_map(|fields| fields.0)
        {
            self.object.field(&name, value.get());
        }
        self.object.finish()
    }
}

/// Checks that the tables give back every field of `original`, letter for
/// letter, and add nothing but the defaults of fields it did not have.
pub fn compare(db: &Connection, original: &str) -> Result<()> {
    let exported = workspace(db)?;
    let (before, after) = (
        Fields::parse(original.as_bytes())?,
        Fields::parse(exported.as_bytes())?,
    );
    same("gốc", &before, &after, "projects")?;
    let mut seen = HashSet::new();
    let mut written = after
        .get("projects")
        .and_then(json::array)
        .unwrap_or_default()
        .into_iter();
    for raw in before
        .get("projects")
        .and_then(json::array)
        .unwrap_or_default()
    {
        let Some((id, project)) = identified(raw, &mut seen).filter(|(_, fields)| {
            fields
                .get("tasks")
                .is_some_and(|raw| json::array(raw).is_some())
        }) else {
            continue;
        };
        let copy = next(&mut written, &id)?;
        same(&id, &project, &copy, "tasks")?;
        let mut copies: HashMap<String, _> = tasks(&copy)
            .into_iter()
            .filter_map(|raw| Some((json::object(raw.get())?.text("id")?, raw)))
            .collect();
        let mut order = Vec::new();
        for raw in tasks(&project) {
            if let Some((id, task)) = identified(raw, &mut seen) {
                let copy = copies
                    .remove(&id)
                    .and_then(|raw| json::object(raw.get()))
                    .ok_or_else(|| lost(&id, "id"))?;
                same(&id, &task, &copy, "")?;
                order.push(id);
            }
        }
        let written: Vec<_> = tasks(&copy)
            .iter()
            .filter_map(|raw| json::object(raw.get())?.text("id"))
            .collect();
        if written != order {
            return Err(lost(&id, "thứ tự tài liệu"));
        }
    }
    match written.next() {
        Some(_) => Err(lost("gốc", "projects")),
        None => Ok(()),
    }
}

fn next<'a>(
    written: &mut impl Iterator<Item = &'a serde_json::value::RawValue>,
    id: &str,
) -> Result<Fields<'a>> {
    written
        .next()
        .and_then(|raw| json::object(raw.get()))
        .filter(|fields| fields.text("id").as_deref() == Some(id))
        .ok_or_else(|| lost(id, "id"))
}

fn lost(id: &str, name: &str) -> StoreError {
    StoreError::Mismatch(format!("{name} của {id}"))
}

fn same(id: &str, before: &Fields, after: &Fields, nested: &str) -> Result<()> {
    for (name, _) in before.0.iter().filter(|(name, _)| name != nested) {
        if before.get(name) != after.get(name) {
            return Err(lost(id, name));
        }
    }
    for (name, value) in after
        .0
        .iter()
        .filter(|(name, _)| name != nested && before.get(name).is_none())
    {
        let expected = match name.as_str() {
            "name" => "\"Thư mục chưa đặt tên\"",
            "title" => "\"Chưa đặt tên\"",
            "updatedAt" => "0",
            "activeDocumentTemplateId" | "sourceDraft" => "\"\"",
            "spellcheckWords" | "assets" => "[]",
            "mathSymbolMeanings" => "{}",
            name => FLAGS
                .iter()
                .find(|(flag, ..)| *flag == name)
                .map_or("", |(.., default)| if *default { "true" } else { "false" }),
        };
        if value.get() != expected {
            return Err(lost(id, name));
        }
    }
    Ok(())
}
