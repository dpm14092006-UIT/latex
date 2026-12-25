//! Saves that name unchanged documents, and the database beside older files.

use std::fs;
use std::path::Path;

use serde_json::{Value, json};
use vietlatex_store::{Event, Source, Store, StoreError, open_folder};

const NOW: i64 = 1_798_246_923_004;
/// The 8 bytes every PNG starts with, which is all the store looks at.
const PICTURE: &str = "data:image/png;base64,iVBORw0KGgo=";

fn task(id: &str, text: &str) -> Value {
    json!({
        "id": id, "title": id, "document": {"type": "doc", "content": [{"type": "imageBlock", "attrs": {"src": PICTURE}}, {"type": "text", "text": text}]},
        "sourceDraft": "", "sourceEdited": false, "sourceDraftBackup": false, "activeDocumentTemplateId": "", "updatedAt": 5,
        "assets": [], "sourceTrusted": true, "includeInCompilation": true, "compilationPageBreak": false,
    })
}

fn workspace(time: &str, tasks: Value) -> Value {
    json!({"version": 1, "savedAt": format!("2026-12-26T{time}:00.000Z"), "projects": [
        {"id": "p", "name": "P", "tasks": tasks, "spellcheckWords": [], "mathSymbolMeanings": {}}]})
}

fn save(store: &mut Store, value: &Value) -> Result<usize, StoreError> {
    store
        .save(value.to_string().as_bytes(), false, NOW)
        .map(|stored| stored.len())
}

fn exported(store: &Store) -> Value {
    let mut output = Vec::new();
    store.export_workspace(&mut output).unwrap();
    serde_json::from_slice(&output).unwrap()
}

fn read(path: &Path) -> Value {
    serde_json::from_slice(&fs::read(path).unwrap()).unwrap()
}

#[test]
fn a_partial_save_equals_a_whole_one() {
    let folder = tempfile::tempdir().unwrap();
    let (mut store, event) = open_folder(folder.path(), NOW).unwrap();
    assert_eq!(event, Event::Empty);
    let whole = workspace(
        "01:00",
        json!([task("a", "1"), task("b", "1"), task("c", "1")]),
    );
    assert_eq!(save(&mut store, &whole).unwrap(), 3);
    assert_eq!(exported(&store), whole);

    // Reordered, one changed, one removed, one new.
    let partial = workspace("01:01", json!(["c", task("a", "2"), task("d", "1")]));
    save(&mut store, &partial).unwrap();
    let expected = workspace(
        "01:01",
        json!([task("c", "1"), task("a", "2"), task("d", "1")]),
    );
    assert_eq!(exported(&store), expected);

    // A name the store does not have changes nothing.
    let unknown = workspace("01:02", json!([task("a", "3"), "b"]));
    assert!(matches!(
        save(&mut store, &unknown),
        Err(StoreError::Incomplete(_))
    ));
    let mut lost = task("a", "3");
    lost["document"]["content"][0]["attrs"]["src"] = json!(format!("picture:{}", "0".repeat(64)));
    let lost = workspace("01:02", json!([lost]));
    assert!(matches!(
        save(&mut store, &lost),
        Err(StoreError::Incomplete(_))
    ));
    assert_eq!(exported(&store), expected);
    store.check().unwrap();
}

/// A page that never had the bytes sends every picture and file by name.
#[test]
fn a_page_can_work_with_names_alone() {
    let folder = tempfile::tempdir().unwrap();
    let (mut store, _) = open_folder(folder.path(), NOW).unwrap();
    let mut first = task("a", "1");
    first["assets"] = json!([{"filename": "số liệu.csv", "data": "YSxi"}]);
    let first = workspace("01:00", json!([first]));
    save(&mut store, &first).unwrap();

    let (text, files) = store.light_workspace().unwrap();
    assert!(!text.contains("base64"));
    let mut sizes: Vec<_> = files
        .iter()
        .map(|file| (file.size, &*file.media_type))
        .collect();
    sizes.sort_unstable();
    assert_eq!(sizes, [(3, "application/octet-stream"), (8, "image/png")]);
    store.save(text.as_bytes(), true, NOW).unwrap();
    assert_eq!(exported(&store), first);

    let added = store.put_file(b"\xff\xd8\xff\xe0", NOW).unwrap();
    let mut bytes = Vec::new();
    store.copy_blob(added.hash, &mut bytes).unwrap();
    assert_eq!(bytes, b"\xff\xd8\xff\xe0");

    // Names of files that are gone stay, and do not keep the rest from saving.
    let mut lost = task("a", "2");
    lost["document"]["content"][0]["attrs"]["src"] = json!(format!("picture:{}", "0".repeat(64)));
    lost["assets"] = json!([{"filename": "a.csv", "data": format!("file:{}", "1".repeat(64))}]);
    let lost = workspace("01:01", json!([lost]));
    store.save(lost.to_string().as_bytes(), true, NOW).unwrap();
    assert_eq!(exported(&store), lost);
    store.check().unwrap();
}

#[test]
fn an_older_app_can_take_turns_with_the_database() {
    let folder = tempfile::tempdir().unwrap();
    let folder = folder.path();
    let main = folder.join("workspace-v1.json");
    let backups = || fs::read_dir(folder.join("backups")).map_or(0, Iterator::count);
    let first = workspace("01:00", json!([task("a", "1")]));
    fs::write(&main, first.to_string()).unwrap();
    let (mut store, event) = open_folder(folder, NOW).unwrap();
    assert!(matches!(event, Event::Moved(_)));

    // Closed properly: the older app finds the newest state.
    let second = workspace("02:00", json!([task("a", "2")]));
    save(&mut store, &second).unwrap();
    store.export_for_older(folder).unwrap();
    store.close().unwrap();
    assert_eq!(read(&main), second);
    let (store, event) = open_folder(folder, NOW).unwrap();
    assert_eq!((event, backups()), (Event::Ready, 0));
    drop(store);

    // The older app saved something newer.
    let third = workspace("03:00", json!([task("a", "3"), task("b", "3")]));
    fs::write(&main, third.to_string()).unwrap();
    let (store, event) = open_folder(folder, NOW).unwrap();
    assert_eq!((event, backups()), (Event::Updated(Source::Workspace), 1));
    assert_eq!(exported(&store), third);
    drop(store);

    // Someone put an old file back: the database wins, the file is kept.
    fs::write(&main, first.to_string()).unwrap();
    let (store, event) = open_folder(folder, NOW).unwrap();
    assert_eq!((event, backups()), (Event::Ready, 2));
    assert_eq!(exported(&store), third);
    drop(store);

    // A damaged database is set aside and built again from the newest copy.
    fs::write(folder.join("studio.db"), "hỏng".repeat(5000)).unwrap();
    let (store, event) = open_folder(folder, NOW).unwrap();
    assert!(matches!(event, Event::Rebuilt(Some(_), _)));
    assert_eq!(exported(&store), second);
}
