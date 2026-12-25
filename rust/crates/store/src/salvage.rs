//! What can still be read from a damaged database. The copy that takes its place
//! is some minutes old, and usually only one document is damaged: the others
//! have a checksum that says whether their text is whole.

use std::collections::{HashMap, HashSet};
use std::path::Path;

use rusqlite::Connection;

use crate::blob::{self, Hash};
use crate::error::Result;
use crate::json::{self, Fields, Writer, quote};
use crate::store::Store;
use crate::{export, light};

struct Saved {
    id: String,
    folder: String,
    text: String,
}

/// Puts every document into `store` that is whole in `damaged`, and newer there.
pub fn salvage(store: &mut Store, damaged: &Path, now: i64) -> Result<usize> {
    let Ok(old) = Store::open(damaged) else {
        return Ok(0);
    };
    // The indexes hold nothing that the tables do not.
    let _ = old.db.execute_batch("REINDEX;");
    let light = store.light_workspace()?.0;
    let root = Fields::parse(light.as_bytes())?;
    let projects = root
        .get("projects")
        .and_then(json::array)
        .unwrap_or_default();
    let mut current = HashMap::new();
    for project in &projects {
        let project = Fields::parse(project.get().as_bytes())?;
        for task in project
            .get("tasks")
            .and_then(json::array)
            .unwrap_or_default()
        {
            let fields = Fields::parse(task.get().as_bytes())?;
            current.extend(fields.text("id").map(|id| (id, fields)));
        }
    }
    let mut found = Vec::new();
    for (id, folder) in documents(&old.db).unwrap_or_default() {
        if let Some(text) = whole(&old.db, &id, current.get(&id))
            && copy_files(&old.db, &store.db, &text, now)?
        {
            found.push(Saved { id, folder, text });
        }
    }
    let count = found.len();
    if count > 0 {
        let text = merged(&root, &projects, found, &old.db)?;
        store.save(text.as_bytes(), true, now)?;
    }
    Ok(count)
}

/// As far as the table can be read.
fn documents(db: &Connection) -> Result<Vec<(String, String)>> {
    let mut query = db.prepare("SELECT id, folder_id FROM document")?;
    let rows = query.query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?;
    Ok(rows.map_while(std::result::Result::ok).collect())
}

/// A document that is newer than `current` and has all that `current` has.
fn whole(db: &Connection, id: &str, current: Option<&Fields>) -> Option<String> {
    let text = export::document(db, id).ok()?;
    let fields = Fields::parse(text.as_bytes()).ok()?;
    fields.get("document")?;
    let time = |fields: &Fields| fields.get("updatedAt")?.parse::<i64>().ok();
    if let Some(current) = current {
        let lost = |(name, value): &(String, &serde_json::value::RawValue)| {
            fields
                .get(name)
                .is_none_or(|now| now == "\"\"" && value.get() != now)
        };
        if time(&fields)? <= time(current)? || current.0.iter().any(lost) {
            return None;
        }
    }
    // An index can lead to the text of another document.
    let mut parts = db
        .prepare_cached("SELECT id FROM part WHERE document_id = ?1")
        .ok()?;
    let parts = parts.query_map([id], |row| row.get::<_, i64>(0)).ok()?;
    for part in parts {
        let owner: String = db
            .prepare_cached("SELECT document_id FROM part WHERE id = ?1")
            .ok()?
            .query_row([part.ok()?], |row| row.get(0))
            .ok()?;
        if owner != id {
            return None;
        }
    }
    Some(text)
}

/// Whether every picture and file that `text` names is in `to` afterwards.
fn copy_files(from: &Connection, to: &Connection, text: &str, now: i64) -> Result<bool> {
    let mut names = HashSet::new();
    light::references(text.as_bytes(), &mut names);
    for hash in names {
        if blob::exists(to, hash)? {
            continue;
        }
        let mut bytes = Vec::new();
        if blob::copy(from, hash, &mut bytes).is_err() || Hash::of(&bytes) != hash {
            return Ok(false);
        }
        blob::put(to, &bytes, now)?;
    }
    Ok(true)
}

fn merged(
    root: &Fields,
    projects: &[&serde_json::value::RawValue],
    found: Vec<Saved>,
    old: &Connection,
) -> Result<String> {
    let mut texts: HashMap<_, _> = found
        .iter()
        .map(|saved| (saved.id.as_str(), saved))
        .collect();
    let mut result = Vec::new();
    for project in projects {
        let fields = Fields::parse(project.get().as_bytes())?;
        let mut tasks = Vec::new();
        for task in fields
            .get("tasks")
            .and_then(json::array)
            .unwrap_or_default()
        {
            let id = Fields::parse(task.get().as_bytes())?
                .text("id")
                .unwrap_or_default();
            tasks.push(
                texts
                    .remove(id.as_str())
                    .map_or(task.get(), |saved| &saved.text),
            );
        }
        result.push((fields, tasks));
    }
    // Documents, and perhaps folders, that are newer than the copy.
    let mut folders: HashMap<&str, Vec<&str>> = HashMap::new();
    for saved in found
        .iter()
        .filter(|saved| texts.contains_key(saved.id.as_str()))
    {
        let place = result
            .iter_mut()
            .find(|(fields, _)| fields.text("id").as_deref() == Some(&saved.folder));
        match place {
            Some((_, tasks)) => tasks.push(&saved.text),
            None => folders.entry(&saved.folder).or_default().push(&saved.text),
        }
    }
    let mut list = Vec::new();
    for (fields, tasks) in &result {
        let mut project = Writer::new();
        for (name, value) in fields.0.iter().filter(|(name, _)| name != "tasks") {
            project.field(name, value.get());
        }
        project.field("tasks", &json::list(tasks));
        list.push(project.finish());
    }
    for (folder, tasks) in folders {
        let name: Option<String> = old
            .query_row("SELECT name FROM folder WHERE id = ?1", [folder], |row| {
                row.get(0)
            })
            .ok();
        let mut project = Writer::new();
        project.field("id", &quote(folder));
        project.field("name", &quote(name.as_deref().unwrap_or("Dự án khôi phục")));
        project.field("tasks", &json::list(tasks));
        list.push(project.finish());
    }
    let mut workspace = Writer::new();
    for (name, value) in root.0.iter().filter(|(name, _)| name != "projects") {
        workspace.field(name, value.get());
    }
    workspace.field("projects", &json::list(list));
    Ok(workspace.finish())
}

#[cfg(test)]
mod tests {
    use crate::{Event, copy_database, open_folder};

    const NOW: i64 = 1_798_246_923_004;

    #[test]
    fn one_damaged_document_does_not_take_the_others_back() {
        let folder = tempfile::tempdir().unwrap();
        let folder = folder.path();
        let task = |id: &str, time: i64, text: &str| {
            serde_json::json!({"id": id, "title": id, "updatedAt": time, "sourceDraft": "", "assets": [],
                "document": {"type": "doc", "content": [{"type": "text", "text": text}, {"type": "imageBlock",
                    "attrs": {"src": format!("data:image/png;base64,iVBORw0KGgo{}=", ["A", "E", "I"][time as usize - 1])}}]}})
        };
        let save = |tasks: serde_json::Value, more: serde_json::Value| {
            let (mut store, _) = open_folder(folder, false, NOW).unwrap();
            let workspace = serde_json::json!({"savedAt": "2026-12-26T01:00:00.000Z", "version": 1, "projects": [
                {"id": "p", "name": "P", "tasks": tasks}, more]});
            store
                .save(workspace.to_string().as_bytes(), true, NOW)
                .unwrap();
            store
        };
        let other = |name: &str| serde_json::json!({"id": "q", "name": name, "tasks": [task("z", 1, "z1")]});
        let store = save(
            serde_json::json!([task("a", 1, "a1"), task("b", 1, "b1")]),
            other("Q"),
        );
        copy_database(&store, folder).unwrap();
        drop(store);
        let newer = serde_json::json!({"id": "r", "name": "Mới", "tasks": [task("d", 3, "d3")]});
        let store = save(
            serde_json::json!([task("a", 2, "a2"), task("b", 2, "b2"), task("c", 2, "c2")]),
            newer,
        );
        store
            .db
            .execute("UPDATE part SET content = CAST(substr(content, 1, length(content) - 1) || x'00' AS BLOB) WHERE document_id = 'b'", [])
            .unwrap();
        drop(store);

        let (store, event) = open_folder(folder, true, NOW).unwrap();
        assert!(matches!(event, Event::Restored(..)), "{event:?}");
        store.check().unwrap();
        let mut text = Vec::new();
        store.export_workspace(&mut text).unwrap();
        let text: serde_json::Value = serde_json::from_slice(&text).unwrap();
        let found: Vec<_> = text["projects"]
            .as_array()
            .unwrap()
            .iter()
            .map(|project| {
                let tasks = project["tasks"].as_array().unwrap();
                let texts = tasks
                    .iter()
                    .map(|task| task["document"]["content"][0]["text"].as_str().unwrap());
                (
                    project["name"].as_str().unwrap(),
                    texts.collect::<Vec<_>>().join(" "),
                )
            })
            .collect();
        assert_eq!(
            found
                .iter()
                .map(|(name, texts)| (*name, texts.as_str()))
                .collect::<Vec<_>>(),
            [("P", "a2 b1 c2"), ("Q", "z1"), ("Mới", "d3")],
        );
        let picture = &text["projects"][2]["tasks"][0]["document"]["content"][1]["attrs"]["src"];
        assert_eq!(picture, "data:image/png;base64,iVBORw0KGgoI=");
    }
}
