//! Turns the fields of folders and documents into rows. Used by the first
//! import and by every save after it.

use std::collections::HashSet;

use rusqlite::Connection;

use crate::error::Result;
use crate::json::{self, Fields, Writer, compress};
use crate::{Hash, blob, edits, light};

/// The fields of a document that are stored as parts, with their old names.
pub const PARTS: [(&str, &str); 4] = [
    ("body", "document"),
    ("source", "sourceDraft"),
    ("settings", "settings"),
    ("notes", "notes"),
];
/// What the page sends instead of `document` when it only changed some blocks.
pub const EDIT: &str = "documentEdit";
/// Old name, column, and what a missing field means.
pub const FLAGS: [(&str, &str, bool); 6] = [
    ("sourceEdited", "uses_source", false),
    ("sourceDraftBackup", "has_source_backup", false),
    ("sourceTrusted", "source_trusted", true),
    ("includeInCompilation", "in_compilation", true),
    ("compilationPageBreak", "page_break_before", false),
    ("emptyPlaceholder", "is_placeholder", false),
];

/// Fields whose column would not give back the same text, such as a time
/// written as 1.5. They are kept word for word.
#[derive(Default)]
struct Extra(Vec<(String, String)>);

impl Extra {
    fn keep(&mut self, name: &str, raw: &str) {
        self.0.push((name.into(), raw.into()));
    }

    /// The parsed value, or the default with the original kept aside.
    fn read<T>(
        &mut self,
        fields: &Fields,
        name: &str,
        default: T,
        parse: impl Fn(&str) -> Option<T>,
        show: impl Fn(&T) -> String,
    ) -> T {
        let Some(raw) = fields.get(name) else {
            return default;
        };
        match parse(raw) {
            Some(value) if show(&value) == raw => value,
            _ => {
                self.keep(name, raw);
                default
            }
        }
    }

    fn text(&mut self, fields: &Fields, name: &str, default: &str) -> String {
        self.read(fields, name, default.into(), json::text, |text| {
            json::quote(text)
        })
    }

    /// A link that must lead to one of `known`.
    fn link(&mut self, fields: &Fields, name: &str, known: &HashSet<String>) -> Option<String> {
        let parse = |raw: &str| json::text(raw).filter(|id| known.contains(id)).map(Some);
        self.read(fields, name, None, parse, |id| {
            json::quote(id.as_deref().unwrap_or_default())
        })
    }

    fn column(self) -> Option<String> {
        let mut object = Writer::new();
        for (name, raw) in &self.0 {
            object.field(name, raw);
        }
        (!self.0.is_empty()).then(|| object.finish())
    }
}

/// Adds or updates one row of `folder`. `known` are the ids of its documents.
pub fn write_folder(
    db: &Connection,
    position: i64,
    id: &str,
    project: &Fields,
    known: &HashSet<String>,
) -> Result<()> {
    let mut extra = Extra::default();
    let kind = extra.read(
        project,
        "kind",
        "documents",
        |raw| (raw == "\"cv\"").then_some("cv"),
        |_| "\"cv\"".into(),
    );
    let name = extra.text(project, "name", "Thư mục chưa đặt tên");
    let active = extra.link(project, "activeTaskId", known);
    let [words, meanings] =
        [("spellcheckWords", "[]"), ("mathSymbolMeanings", "{}")].map(|(name, default)| {
            extra.read(
                project,
                name,
                default.into(),
                |raw| Some(raw.to_string()),
                String::clone,
            )
        });
    for (name, value) in &project.0 {
        if ![
            "id",
            "name",
            "kind",
            "tasks",
            "activeTaskId",
            "spellcheckWords",
            "mathSymbolMeanings",
        ]
        .contains(&name.as_str())
        {
            extra.keep(name, value.get());
        }
    }
    db.prepare_cached(
        "INSERT INTO folder (id, position, name, kind, active_document_id, spelling_words, symbol_meanings, extra)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
         ON CONFLICT (id) DO UPDATE SET position = excluded.position, name = excluded.name, kind = excluded.kind,
           active_document_id = excluded.active_document_id, spelling_words = excluded.spelling_words,
           symbol_meanings = excluded.symbol_meanings, extra = excluded.extra
         WHERE (position, name, kind, active_document_id, spelling_words, symbol_meanings, extra) IS NOT
           (excluded.position, excluded.name, excluded.kind, excluded.active_document_id, excluded.spelling_words,
            excluded.symbol_meanings, excluded.extra)",
    )?
    .execute((id, position, name, kind, active, words, meanings, extra.column()))?;
    Ok(())
}

/// Adds or updates one document and answers its revision. Parts that did not
/// change are not written.
pub fn write_document(
    db: &Connection,
    folder: &str,
    position: i64,
    id: &str,
    fields: &Fields,
    known: &HashSet<String>,
) -> Result<i64> {
    let mut extra = Extra::default();
    let title = extra.text(fields, "title", "Chưa đặt tên");
    let updated_at = extra.read(
        fields,
        "updatedAt",
        0,
        |raw| raw.parse::<i64>().ok(),
        i64::to_string,
    );
    let master = extra.link(fields, "cvBase", known);
    let template = extra.text(fields, "activeDocumentTemplateId", "");
    let flags = FLAGS.map(|(name, _, default)| {
        extra.read(
            fields,
            name,
            default,
            |raw| raw.parse::<bool>().ok(),
            bool::to_string,
        )
    });
    let files = match fields.get("assets") {
        Some(raw) => read_files(db, raw).unwrap_or_else(|| {
            extra.keep("assets", raw);
            Vec::new()
        }),
        None => Vec::new(),
    };
    let known_name = |name: &str| {
        [
            "id",
            "title",
            "updatedAt",
            "cvBase",
            "activeDocumentTemplateId",
            "assets",
            EDIT,
        ]
        .contains(&name)
            || PARTS.iter().any(|(_, field)| *field == name)
            || FLAGS.iter().any(|(field, ..)| *field == name)
    };
    for (name, value) in fields.0.iter().filter(|(name, _)| !known_name(name)) {
        extra.keep(name, value.get());
    }
    let revision: i64 = db
        .prepare_cached(
            "INSERT INTO document (id, folder_id, position, title, updated_at, cv_master_id, template_id, uses_source,
               has_source_backup, source_trusted, in_compilation, page_break_before, is_placeholder, extra)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)
             ON CONFLICT (id) DO UPDATE SET folder_id = excluded.folder_id, position = excluded.position,
               title = excluded.title, revision = revision + 1, updated_at = excluded.updated_at,
               cv_master_id = excluded.cv_master_id, template_id = excluded.template_id,
               uses_source = excluded.uses_source, has_source_backup = excluded.has_source_backup,
               source_trusted = excluded.source_trusted, in_compilation = excluded.in_compilation,
               page_break_before = excluded.page_break_before, is_placeholder = excluded.is_placeholder,
               extra = excluded.extra
             RETURNING revision",
        )?
        .query_row(
            (
                id, folder, position, title, updated_at, master, template, flags[0], flags[1], flags[2], flags[3],
                flags[4], flags[5], extra.column(),
            ),
            |row| row.get(0),
        )?;
    match fields.get(EDIT) {
        Some(edit) => edits::add(db, id, revision, edit)?,
        None => edits::clear(db, id)?,
    }
    for (kind, name) in PARTS {
        if kind == "body" && fields.get(EDIT).is_some() {
            continue;
        }
        // An empty source is the default, so it needs no row.
        match fields
            .get(name)
            .filter(|raw| (kind, *raw) != ("source", "\"\""))
        {
            Some(raw) => db
                .prepare_cached(
                    "INSERT INTO part (document_id, kind, revision, content) VALUES (?1, ?2, ?3, ?4)
                     ON CONFLICT (document_id, kind) DO UPDATE SET revision = excluded.revision, content = excluded.content
                     WHERE content <> excluded.content",
                )?
                .execute((id, kind, revision, compress(raw)?))?,
            None => db
                .prepare_cached("DELETE FROM part WHERE document_id = ?1 AND kind = ?2")?
                .execute((id, kind))?,
        };
    }
    if stored_files(db, id)? != files {
        db.prepare_cached("DELETE FROM file WHERE document_id = ?1")?
            .execute([id])?;
        for (position, (filename, hash)) in (0_i64..).zip(&files) {
            db.prepare_cached(
                "INSERT INTO file (document_id, filename, position, blob_hash) VALUES (?1, ?2, ?3, ?4)",
            )?
            .execute((id, filename, position, hash.0))?;
        }
    }
    Ok(revision)
}

/// The names and hashes of the files attached to a document, in order.
pub fn stored_files(db: &Connection, document: &str) -> Result<Vec<(String, Hash)>> {
    let mut query = db.prepare_cached(
        "SELECT filename, blob_hash FROM file WHERE document_id = ?1 ORDER BY position",
    )?;
    let rows = query.query_map([document], |row| Ok((row.get(0)?, Hash(row.get(1)?))))?;
    Ok(rows.collect::<std::result::Result<_, _>>()?)
}

/// Attached files, when the list has exactly the shape the table can hold.
fn read_files(db: &Connection, raw: &str) -> Option<Vec<(String, Hash)>> {
    let mut names = HashSet::new();
    json::array(raw)?
        .into_iter()
        .map(|item| {
            let fields = json::object(item.get())?;
            let [(first, filename), (second, data)] = fields.0.as_slice() else {
                return None;
            };
            let name = json::text(filename.get())?;
            let hash = light::file_hash(data.get())?;
            let plain =
                first == "filename" && second == "data" && json::quote(&name) == filename.get();
            // The table refuses a file without its bytes.
            (plain && names.insert(name.to_ascii_lowercase()) && blob::exists(db, hash).ok()?)
                .then_some((name, hash))
        })
        .collect()
}
