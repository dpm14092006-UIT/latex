//! Reads the workspace JSON of older versions into the tables.

use std::borrow::Cow;
use std::collections::HashSet;
use std::io::BufRead;

use rusqlite::Connection;
use serde_json::value::RawValue;

use crate::error::{Result, StoreError};
use crate::json::{self, Fields, Writer, compress};
use crate::store::Store;
use crate::{export, light};

/// The fields of a document that are stored as parts, with their old names.
pub const PARTS: [(&str, &str); 4] = [
    ("body", "document"),
    ("source", "sourceDraft"),
    ("settings", "settings"),
    ("notes", "notes"),
];
/// Old name, column, and what a missing field means.
pub const FLAGS: [(&str, &str, bool); 6] = [
    ("sourceEdited", "uses_source", false),
    ("sourceDraftBackup", "has_source_backup", false),
    ("sourceTrusted", "source_trusted", true),
    ("includeInCompilation", "in_compilation", true),
    ("compilationPageBreak", "page_break_before", false),
    ("emptyPlaceholder", "is_placeholder", false),
];

#[derive(Debug, Default, PartialEq, Eq)]
pub struct Imported {
    pub folders: usize,
    pub documents: usize,
    /// Entries without a usable id. The app has always ignored them; they are
    /// kept in the setting `import.skipped`.
    pub skipped: usize,
}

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

impl Store {
    /// Fills an empty store from a `workspace-v1.json`, then reads everything
    /// back and compares. On any error the store stays empty.
    pub fn import_workspace(&mut self, input: impl BufRead, now: i64) -> Result<Imported> {
        self.import(input, false, now)
    }

    pub(crate) fn import(
        &mut self,
        input: impl BufRead,
        journal: bool,
        now: i64,
    ) -> Result<Imported> {
        let step = self.db.transaction()?;
        if step.prepare("SELECT 1 FROM folder")?.exists([])? {
            return Err(StoreError::Mismatch("kho đã có dữ liệu".into()));
        }
        let light = light::extract(&step, input, now)?;
        let original = as_projects(entry(&light, journal)?.as_bytes())?;
        let imported = write(&step, &original)?;
        export::compare(&step, &original)?;
        step.commit()?;
        Ok(imported)
    }
}

/// When a file was saved, in milliseconds, if it can be imported at all. Reads
/// past the pictures without storing them.
pub fn saved_at(input: impl BufRead, journal: bool) -> Result<Option<i64>> {
    let light = light::skim(input)?;
    let workspace = entry(&light, journal)?;
    as_projects(workspace.as_bytes())?;
    Ok(Fields::parse(workspace.as_bytes())?
        .text("savedAt")
        .as_deref()
        .and_then(milliseconds))
}

/// The workspace itself. A journal entry wraps it with the time of recording.
fn entry(light: &[u8], journal: bool) -> Result<&str> {
    let text = str::from_utf8(light).map_err(|error| StoreError::Damaged(error.to_string()))?;
    if !journal {
        return Ok(text);
    }
    let fields = Fields::parse(light)?;
    fields
        .get("workspace")
        .filter(|_| fields.get("version") == Some("1"))
        .ok_or_else(|| StoreError::Damaged("không phải nhật ký chỉnh sửa".into()))
}

/// Reads `2026-12-26T01:02:03.004Z`, the only form the app writes.
fn milliseconds(time: &str) -> Option<i64> {
    let bytes = time.as_bytes();
    let fixed = bytes.len() == 24
        && bytes
            .iter()
            .zip(b"0000-00-00T00:00:00.000Z")
            .all(|(byte, form)| {
                if *form == b'0' {
                    byte.is_ascii_digit()
                } else {
                    byte == form
                }
            });
    if !fixed {
        return None;
    }
    let number = |from: usize, to: usize| time[from..to].parse::<i64>().ok();
    let (year, month, day) = (number(0, 4)?, number(5, 7)?, number(8, 10)?);
    // Days since 1970, counting years from March so a leap day comes last.
    let shifted = if month > 2 { year } else { year - 1 };
    let day_of_year = (153 * ((month + 9) % 12) + 2) / 5 + day - 1;
    let days = shifted * 365 + shifted.div_euclid(4) - shifted.div_euclid(100)
        + shifted.div_euclid(400)
        + day_of_year
        - 719_468;
    Some(
        (((days * 24 + number(11, 13)?) * 60 + number(14, 16)?) * 60 + number(17, 19)?) * 1000
            + number(20, 23)?,
    )
}

/// Versions before folders kept a single document at the root.
fn as_projects(light: &[u8]) -> Result<Cow<'_, str>> {
    let root = Fields::parse(light)?;
    if root.get("version") != Some("1") {
        return Err(StoreError::Damaged("không phải không gian làm việc".into()));
    }
    if root
        .get("projects")
        .is_some_and(|raw| json::array(raw).is_some_and(|list| !list.is_empty()))
    {
        return str::from_utf8(light)
            .map(Cow::Borrowed)
            .map_err(|error| StoreError::Damaged(error.to_string()));
    }
    let valid = root
        .get("document")
        .and_then(json::object)
        .is_some_and(|document| {
            document.get("type") == Some("\"doc\"")
                && document
                    .get("content")
                    .is_some_and(|raw| json::array(raw).is_some())
        });
    if !valid || root.get("projects").is_some_and(|raw| raw != "null") {
        return Err(StoreError::Damaged(
            "không gian làm việc không có tài liệu nào".into(),
        ));
    }
    let moved = [
        "title",
        "document",
        "sourceDraft",
        "sourceEdited",
        "activeDocumentTemplateId",
    ];
    let mut task = Writer::new();
    task.field("id", "\"task-legacy\"");
    if root.get("title").is_none() {
        task.field("title", "\"Chưa đặt tên\"");
    }
    let mut result = Writer::new();
    for (name, value) in &root.0 {
        if moved.contains(&name.as_str()) {
            task.field(name, value.get());
        } else if !["projects", "activeProjectId"].contains(&name.as_str()) {
            result.field(name, value.get());
        }
    }
    let mut project = Writer::new();
    project.field("id", "\"project-legacy\"");
    project.field("name", "\"Tài liệu của tôi\"");
    project.field("tasks", &json::list([task.finish()]));
    project.field("activeTaskId", "\"task-legacy\"");
    result.field("projects", &json::list([project.finish()]));
    result.field("activeProjectId", "\"project-legacy\"");
    Ok(result.finish().into())
}

/// The fields of a project or task when its id can be used: text, not empty,
/// and not taken by an earlier one.
pub fn identified<'a>(
    raw: &'a RawValue,
    seen: &mut HashSet<String>,
) -> Option<(String, Fields<'a>)> {
    let fields = json::object(raw.get())?;
    let id = fields.text("id").filter(|id| !id.is_empty())?;
    seen.insert(id.clone()).then_some((id, fields))
}

pub fn tasks<'a>(project: &Fields<'a>) -> Vec<&'a RawValue> {
    project
        .get("tasks")
        .and_then(json::array)
        .unwrap_or_default()
}

fn write(db: &Connection, original: &str) -> Result<Imported> {
    let root = Fields::parse(original.as_bytes())?;
    let mut setting =
        db.prepare_cached("INSERT OR REPLACE INTO setting (key, value) VALUES (?1, ?2)")?;
    for (name, value) in root.0.iter().filter(|(name, _)| name != "projects") {
        setting.execute((format!("workspace.{name}"), value.get()))?;
    }

    let mut imported = Imported::default();
    let mut seen = HashSet::new();
    let mut skipped = Vec::new();
    let mut folders = Vec::new();
    for raw in root
        .get("projects")
        .and_then(json::array)
        .unwrap_or_default()
    {
        let project = identified(raw, &mut seen).filter(|(_, fields)| {
            fields
                .get("tasks")
                .is_some_and(|raw| json::array(raw).is_some())
        });
        let Some((id, project)) = project else {
            skipped.push(raw.get());
            continue;
        };
        let mut documents = Vec::new();
        for raw in tasks(&project) {
            match identified(raw, &mut seen) {
                Some(document) => documents.push(document),
                None => skipped.push(raw.get()),
            }
        }
        folders.push((id, project, documents));
    }
    if !skipped.is_empty() {
        setting.execute(("import.skipped", json::list(&skipped)))?;
        imported.skipped = skipped.len();
    }

    for (position, (id, project, documents)) in (0_i64..).zip(&folders) {
        let known: HashSet<String> = documents.iter().map(|(id, _)| id.clone()).collect();
        let mut extra = Extra::default();
        let kind = extra.read(
            project,
            "kind",
            "documents",
            |raw| (raw == "\"cv\"").then_some("cv"),
            |_| "\"cv\"".into(),
        );
        let valid_json = |raw: &str| Some(raw.to_string());
        let row = (
            id,
            position,
            extra.text(project, "name", "Thư mục chưa đặt tên"),
            kind,
            extra.link(project, "activeTaskId", &known),
            extra.read(
                project,
                "spellcheckWords",
                "[]".into(),
                valid_json,
                String::clone,
            ),
            extra.read(
                project,
                "mathSymbolMeanings",
                "{}".into(),
                valid_json,
                String::clone,
            ),
        );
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
            "INSERT INTO folder (id, position, name, kind, active_document_id, spelling_words, symbol_meanings, extra) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
        )?
        .execute((row.0, row.1, row.2, row.3, row.4, row.5, row.6, extra.column()))?;
        for (position, (document, fields)) in (0_i64..).zip(documents) {
            write_document(db, id, position, document, fields, &known)?;
        }
        imported.folders += 1;
        imported.documents += documents.len();
    }
    if imported.documents == 0 {
        return Err(StoreError::Damaged(
            "không gian làm việc không có tài liệu nào".into(),
        ));
    }
    Ok(imported)
}

fn write_document(
    db: &Connection,
    folder: &str,
    position: i64,
    id: &str,
    fields: &Fields,
    known: &HashSet<String>,
) -> Result<()> {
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
    let files = fields.get("assets").map(|raw| (raw, read_files(raw)));
    let files = match files {
        Some((raw, None)) => {
            extra.keep("assets", raw);
            Vec::new()
        }
        Some((_, Some(files))) => files,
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
        ]
        .contains(&name)
            || PARTS.iter().any(|(_, field)| *field == name)
            || FLAGS.iter().any(|(field, ..)| *field == name)
    };
    for (name, value) in fields.0.iter().filter(|(name, _)| !known_name(name)) {
        extra.keep(name, value.get());
    }
    db.prepare_cached(
        "INSERT INTO document (id, folder_id, position, title, updated_at, cv_master_id, template_id, uses_source, has_source_backup,
           source_trusted, in_compilation, page_break_before, is_placeholder, extra)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)",
    )?
    .execute((
        id, folder, position, title, updated_at, master, template, flags[0], flags[1], flags[2], flags[3], flags[4],
        flags[5], extra.column(),
    ))?;
    for (kind, name) in PARTS {
        // An empty source is the default, so it needs no row.
        if let Some(raw) = fields
            .get(name)
            .filter(|raw| (kind, *raw) != ("source", "\"\""))
        {
            db.prepare_cached(
                "INSERT INTO part (document_id, kind, revision, content) VALUES (?1, ?2, 0, ?3)",
            )?
            .execute((id, kind, compress(raw)?))?;
        }
    }
    for (position, (filename, hash)) in (0_i64..).zip(&files) {
        db.prepare_cached(
            "INSERT INTO file (document_id, filename, position, blob_hash) VALUES (?1, ?2, ?3, ?4)",
        )?
        .execute((id, filename, position, hash.0))?;
    }
    Ok(())
}

/// Attached files, when the list has exactly the shape the table can hold.
fn read_files(raw: &str) -> Option<Vec<(String, crate::Hash)>> {
    let mut names = HashSet::new();
    json::array(raw)?
        .into_iter()
        .map(|item| {
            let fields = json::object(item.get())?;
            let [(first, filename), (second, data)] = fields.0.as_slice() else {
                return None;
            };
            let name = json::text(filename.get())?;
            let plain =
                first == "filename" && second == "data" && json::quote(&name) == filename.get();
            (plain && names.insert(name.to_ascii_lowercase()))
                .then_some((name, light::file_hash(data.get())?))
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::milliseconds;

    #[test]
    fn times_match_javascript() {
        for (time, expected) in [
            ("1970-01-01T00:00:00.000Z", Some(0)),
            ("2000-02-29T23:59:59.999Z", Some(951_868_799_999)),
            ("2026-12-26T01:02:03.004Z", Some(1_798_246_923_004)),
            ("2026-12-26", None),
            ("2026-12-26T01:02:03,004Z", None),
            ("", None),
        ] {
            assert_eq!(milliseconds(time), expected, "{time}");
        }
    }
}
