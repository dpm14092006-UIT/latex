//! Reads the workspace JSON of older versions into the tables.

use std::borrow::Cow;
use std::collections::HashSet;
use std::io::BufRead;

use rusqlite::Connection;
use serde_json::value::RawValue;

use crate::error::{Result, StoreError};
use crate::json::{self, Fields, Writer};
use crate::store::Store;
use crate::{export, light, rows};

#[derive(Debug, Default, PartialEq, Eq)]
pub struct Imported {
    pub folders: usize,
    pub documents: usize,
    /// Entries without a usable id. The app has always ignored them; they are
    /// kept in the setting `import.skipped`.
    pub skipped: usize,
}

impl Store {
    /// Fills an empty store from a `workspace-v1.json`, then reads everything
    /// back and compares. On any error the store stays empty.
    pub fn import_workspace(&mut self, input: impl BufRead, now: i64) -> Result<Imported> {
        self.import(input, false, now, None)
    }

    pub(crate) fn import(
        &mut self,
        input: impl BufRead,
        journal: bool,
        now: i64,
        based_on: Option<u64>,
    ) -> Result<Imported> {
        let step = self.db.transaction()?;
        if step.prepare("SELECT 1 FROM folder")?.exists([])? {
            return Err(StoreError::Mismatch("kho đã có dữ liệu".into()));
        }
        let light = light::extract(&step, input, now)?;
        let original = as_projects(entry(&light, journal)?.as_bytes())?;
        let imported = write(&step, &original)?;
        export::compare(&step, &original)?;
        if based_on.is_some() {
            crate::save::advance_generation(&step, based_on)?;
        }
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
pub fn entry(light: &[u8], journal: bool) -> Result<&str> {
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
pub fn milliseconds(time: &str) -> Option<i64> {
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
pub fn as_projects(light: &[u8]) -> Result<Cow<'_, str>> {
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
        let Some((folder, project)) = project else {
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
        let known = documents.iter().map(|(id, _)| id.clone()).collect();
        rows::write_folder(db, imported.folders as i64, &folder, &project, &known)?;
        for (position, (id, fields)) in (0_i64..).zip(&documents) {
            rows::write_document(db, &folder, position, id, fields, &known)?;
        }
        imported.folders += 1;
        imported.documents += documents.len();
    }
    if !skipped.is_empty() {
        setting.execute(("import.skipped", json::list(&skipped)))?;
        imported.skipped = skipped.len();
    }
    if imported.documents == 0 {
        return Err(StoreError::Damaged(
            "không gian làm việc không có tài liệu nào".into(),
        ));
    }
    Ok(imported)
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
