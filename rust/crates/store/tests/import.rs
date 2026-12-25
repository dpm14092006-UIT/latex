//! Old files in, the same files out; damaged files refused without a trace.

use std::collections::BTreeMap;
use std::fs;
use std::io::Write;
use std::path::Path;

use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use flate2::Compression;
use flate2::write::GzEncoder;
use proptest::prelude::*;
use serde_json::{Value, json};
use vietlatex_store::{
    DATABASE_NAME, Hash, Source, Store, StoreError, import_backups, import_profile,
};

const NOW: i64 = 1_798_246_923_004;

fn png(seed: u8, length: usize) -> Vec<u8> {
    let mut bytes = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR\0\0\0\x07\0\0\0\x05".to_vec();
    bytes.extend((0..length).map(|index| (index as u8).wrapping_mul(31) ^ seed));
    bytes
}

fn picture(bytes: &[u8]) -> Value {
    json!({"type": "imageBlock", "attrs": {"src": format!("data:image/png;base64,{}", STANDARD.encode(bytes)), "caption": "Hình \"1\"\n"}})
}

fn task(id: &str, blocks: &[Value]) -> Value {
    json!({
        "id": id, "title": format!("Tài liệu {id}"), "document": {"type": "doc", "content": blocks}, "sourceDraft": "",
        "sourceEdited": false, "sourceDraftBackup": false, "activeDocumentTemplateId": "", "updatedAt": 1_700_000_000_000_i64,
        "settings": {"fontSize": 12.5}, "assets": [], "sourceTrusted": true, "includeInCompilation": true, "compilationPageBreak": false,
    })
}

fn paragraph(text: &str) -> Value {
    json!({"type": "paragraph", "content": [{"type": "text", "text": text}]})
}

fn workspace(saved_at: &str) -> Value {
    let shared = png(1, 5000);
    let mut second = task(
        "task-2",
        &[
            picture(&shared),
            picture(&png(2, 100_000)),
            paragraph("đề tài"),
        ],
    );
    second["assets"] = json!([{"filename": "dữ liệu/Bảng.csv", "data": STANDARD.encode("a,b\n1,2")}, {"filename": "anh.png", "data": STANDARD.encode(&shared)}]);
    second["sourceDraft"] = json!("\\section{Mở đầu}\n");
    second["notes"] = json!([{"id": "n1", "text": "Nhớ sửa"}]);
    let mut version = task("cv-2", &[paragraph("CV")]);
    version["cvBase"] = json!("cv-1");
    json!({
        "version": 1, "activeTaskId": "task-2", "mode": "visual", "theme": "dark", "customTemplates": [{"src": "data:image/png;base64,không phải"}],
        "documentTemplates": [],
        "projects": [
            {"id": "project-1", "name": "Luận văn", "tasks": [task("task-1", &[picture(&shared)]), second], "activeTaskId": "task-2",
             "spellcheckWords": ["VietLaTeX"], "mathSymbolMeanings": {"\\alpha": "góc"}},
            {"id": "project-2", "name": "CV", "kind": "cv", "tasks": [version, task("cv-1", &[paragraph("Gốc")])], "activeTaskId": "cv-1",
             "spellcheckWords": [], "mathSymbolMeanings": {}},
        ],
        "activeProjectId": "project-1", "savedAt": saved_at,
    })
}

fn open(folder: &Path) -> Store {
    Store::open(&folder.join("thử.db")).unwrap()
}

fn exported(store: &Store) -> Value {
    let mut output = Vec::new();
    store.export_workspace(&mut output).unwrap();
    serde_json::from_slice(&output).unwrap()
}

fn round_trip(value: &Value) -> Value {
    let folder = tempfile::tempdir().unwrap();
    let mut store = open(folder.path());
    store
        .import_workspace(value.to_string().as_bytes(), NOW)
        .unwrap();
    store.check().unwrap();
    exported(&store)
}

#[test]
fn a_workspace_comes_back_the_same() {
    let folder = tempfile::tempdir().unwrap();
    let mut store = open(folder.path());
    let original = workspace("2026-12-26T01:02:03.004Z");
    let imported = store
        .import_workspace(original.to_string().as_bytes(), NOW)
        .unwrap();
    assert_eq!(
        (imported.folders, imported.documents, imported.skipped),
        (2, 4, 0)
    );
    assert_eq!(exported(&store), original);

    let titles: Vec<String> = store
        .documents()
        .unwrap()
        .into_iter()
        .map(|row| row.id)
        .collect();
    assert_eq!(titles, ["task-1", "task-2", "cv-2", "cv-1"]);
    let body = store.part("task-1", "body").unwrap().unwrap();
    let shared = png(1, 5000);
    assert!(
        body.contains(&format!("\"picture:{}\"", Hash::of(&shared))) && body.len() < 300,
        "{body}"
    );
    let mut bytes = Vec::new();
    store.copy_blob(Hash::of(&shared), &mut bytes).unwrap();
    assert_eq!(bytes, shared);
    assert_eq!(store.part("task-1", "notes").unwrap(), None);
    // A second import must not mix two workspaces.
    assert!(matches!(
        store.import_workspace(original.to_string().as_bytes(), NOW),
        Err(StoreError::Mismatch(_))
    ));
}

#[test]
fn spaces_between_the_parts_do_not_matter() {
    let original = workspace("2026-12-26T01:02:03.004Z");
    let folder = tempfile::tempdir().unwrap();
    let mut store = open(folder.path());
    let pretty = serde_json::to_string_pretty(&original).unwrap();
    store.import_workspace(pretty.as_bytes(), NOW).unwrap();
    assert_eq!(exported(&store), original);
}

#[test]
fn unusual_values_are_kept_word_for_word() {
    let mut odd = workspace("2026-12-26T01:02:03.004Z");
    let project = &mut odd["projects"][0];
    project["kind"] = json!("báo cáo");
    project["activeTaskId"] = json!("đã xóa");
    project["mới"] = json!({"a": [1, null]});
    let task = &mut project["tasks"][0];
    task["cvBase"] = json!("không có");
    task["updatedAt"] = json!(1.5);
    task["title"] = json!(null);
    task["sourceTrusted"] = json!("yes");
    task["assets"] = json!([{"filename": "a.txt", "data": "không phải base64"}]);
    task["tương lai"] =
        json!([{"src": format!("data:image/png;base64,{}", STANDARD.encode(png(9, 10)))}]);
    // Not canonical base64, a wrong type, and a type the app never writes.
    task["document"]["content"] = json!([
        {"attrs": {"src": "data:image/png;base64,iVBORw0KGgp="}}, {"attrs": {"src": "data:image/png;base64,/9j/AAAA"}},
        {"attrs": {"src": "data:image/gif;base64,R0lGODlh"}}, {"text": "picture:abc"},
    ]);
    assert_eq!(round_trip(&odd), odd);
}

#[test]
fn text_javascript_accepts_and_rust_does_not_is_kept() {
    let folder = tempfile::tempdir().unwrap();
    let mut store = open(folder.path());
    // Half of an emoji, which JSON.stringify writes as an escape, and a number no float holds.
    let original = r#"{"version":1,"projects":[{"id":"p","tasks":[{"id":"t","title":"a\ud83d","document":{"type":"doc","content":[{"text":"\ud83d"}]},"settings":{"x":0.10000000000000000001}}]}]}"#;
    store.import_workspace(original.as_bytes(), NOW).unwrap();
    let mut output = Vec::new();
    store.export_workspace(&mut output).unwrap();
    let output = String::from_utf8(output).unwrap();
    for part in [
        r#""title":"a\ud83d""#,
        r#"{"text":"\ud83d"}"#,
        r#"{"x":0.10000000000000000001}"#,
    ] {
        assert!(output.contains(part), "{output}");
    }
}

#[test]
fn entries_without_an_id_are_set_aside_not_lost() {
    let mut damaged = workspace("2026-12-26T01:02:03.004Z");
    let good = damaged["projects"][0].clone();
    damaged["projects"] =
        json!([null, {"id": "", "tasks": []}, good, good, {"id": "x", "tasks": 5}]);
    damaged["projects"][2]["tasks"]
        .as_array_mut()
        .unwrap()
        .push(json!({"id": 7}));
    let folder = tempfile::tempdir().unwrap();
    let mut store = open(folder.path());
    let imported = store
        .import_workspace(damaged.to_string().as_bytes(), NOW)
        .unwrap();
    assert_eq!(
        (imported.folders, imported.documents, imported.skipped),
        (1, 2, 5)
    );
    assert_eq!(exported(&store)["projects"], json!([good]));
}

#[test]
fn the_single_document_of_early_versions_becomes_a_folder() {
    let old = json!({"version": 1, "title": "Cũ", "document": {"type": "doc", "content": [paragraph("a"), picture(&png(3, 50))]}, "sourceDraft": "x", "theme": "light"});
    let new = round_trip(&old);
    let task = &new["projects"][0]["tasks"][0];
    assert_eq!(
        (&task["title"], &task["document"], &task["sourceDraft"]),
        (&old["title"], &old["document"], &old["sourceDraft"])
    );
    assert_eq!((&new["theme"], new.get("title")), (&old["theme"], None));
}

#[test]
fn damaged_files_are_refused_and_change_nothing() {
    let good = workspace("2026-12-26T01:02:03.004Z").to_string();
    let folder = tempfile::tempdir().unwrap();
    let mut store = open(folder.path());
    let mut inputs: Vec<Vec<u8>> = [
        "",
        "null",
        "[]",
        "{}",
        "đứt",
        r#"{"version":2,"projects":[{"id":"a","tasks":[{"id":"b"}]}]}"#,
        r#"{"version":1}"#,
        r#"{"version":1,"projects":[]}"#,
        r#"{"version":1,"projects":[{"id":"a","tasks":[]}]}"#,
        r#"{"version":1,"document":{"type":"doc"}}"#,
    ]
    .map(|text| text.as_bytes().to_vec())
    .into();
    inputs.push(format!("{good}}}").into_bytes());
    inputs.push(format!("\u{feff}{good}").into_bytes());
    inputs.push(vec![0; 4096]);
    inputs.push(
        good.replace("\"version\":1", "\"version\":1 2")
            .into_bytes(),
    );
    inputs.push(good.replace("true", "tr ue").into_bytes());
    let mut not_text = good.clone().into_bytes();
    let at = good.find("Luận").unwrap() + 3;
    not_text[at] = 0xff;
    inputs.push(not_text);
    // Cut at many places, as after a crash.
    inputs.extend((1..60).map(|step| good.as_bytes()[..good.len() * step / 60].to_vec()));
    for input in inputs {
        let shown = String::from_utf8_lossy(&input[..input.len().min(80)]).into_owned();
        let result = store.import_workspace(input.as_slice(), NOW);
        assert!(
            matches!(result, Err(StoreError::Damaged(_))),
            "{shown}: {result:?}"
        );
        assert!(store.documents().unwrap().is_empty());
    }
    store.import_workspace(good.as_bytes(), NOW).unwrap();
}

fn write(folder: &Path, name: &str, value: &Value) {
    let path = folder.join(name);
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, value.to_string()).unwrap();
}

fn write_journal(folder: &Path, time: i64, value: &Value) -> String {
    let name = format!("edit-{time:013}-00000000-0000-4000-8000-000000000000.json.gz");
    fs::create_dir_all(folder.join("recovery-journal")).unwrap();
    let mut file = GzEncoder::new(
        fs::File::create(folder.join("recovery-journal").join(&name)).unwrap(),
        Compression::fast(),
    );
    file.write_all(
        json!({"version": 1, "recordedAt": time, "workspace": value})
            .to_string()
            .as_bytes(),
    )
    .unwrap();
    file.finish().unwrap();
    name
}

/// Every file with its content, to show that a move changed none of them.
fn contents(folder: &Path) -> BTreeMap<String, Vec<u8>> {
    let mut files = BTreeMap::new();
    for entry in fs::read_dir(folder).unwrap() {
        let path = entry.unwrap().path();
        if path.is_dir() {
            files.extend(contents(&path));
        } else {
            files.insert(
                path.to_string_lossy().into_owned(),
                fs::read(&path).unwrap(),
            );
        }
    }
    files
}

#[test]
fn a_whole_folder_moves_and_keeps_every_old_file() {
    let folder = tempfile::tempdir().unwrap();
    let folder = folder.path();
    let current = workspace("2026-12-26T01:00:00.000Z");
    let mut older = current.clone();
    older["projects"][0]["tasks"][0]["title"] = json!("Tên trước");
    write(folder, "workspace-v1.json", &current);
    write(
        folder,
        "spellcheck-v1.json",
        &json!({"version": 1, "words": ["alpha", "bêta"], "revision": 3}),
    );
    let id = |time: i64| format!("snapshot-{time}-00000000-0000-4000-8000-00000000000a.json");
    write(folder, &format!("backups/{}", id(1000)), &older);
    write(folder, &format!("backups/{}", id(2000)), &current);
    write(folder, &format!("backups/{}", id(3000)), &current);
    fs::write(
        folder.join("backups").join(id(4000)),
        "{\"version\":1,\"proj",
    )
    .unwrap();
    fs::write(folder.join(format!("backups/{}.pin", id(1000))), "").unwrap();
    fs::write(
        folder.join(format!("{DATABASE_NAME}.new")),
        "bỏ dở lần trước",
    )
    .unwrap();
    let mut before = contents(folder);
    before.retain(|name, _| !name.ends_with(".new"));

    let report = import_profile(folder, NOW).unwrap().unwrap();
    assert_eq!(
        (
            report.source,
            report.workspace.documents,
            report.personal_words
        ),
        (Source::Workspace, 4, 2)
    );
    let mut store = Store::open(&folder.join(DATABASE_NAME)).unwrap();
    assert_eq!(exported(&store), current);

    let labels = BTreeMap::from([(id(2000), "Nộp thầy".to_string())]);
    let backups = import_backups(&mut store, folder, &labels).unwrap();
    assert_eq!(
        (backups.added, backups.known, backups.damaged.len()),
        (3, 0, 1)
    );
    assert_eq!(
        import_backups(&mut store, folder, &labels).unwrap().known,
        3
    );
    let snapshots = store.snapshots().unwrap();
    let shown: Vec<_> = snapshots
        .iter()
        .map(|entry| (entry.created_at, entry.pinned, entry.label.as_str()))
        .collect();
    assert_eq!(
        shown,
        [
            (3000, false, ""),
            (2000, false, "Nộp thầy"),
            (1000, true, "")
        ]
    );
    let history = store.history("task-1").unwrap();
    assert_eq!(
        history
            .iter()
            .map(|entry| (entry.title.as_str(), entry.saved_at))
            .collect::<Vec<_>>(),
        [("Tài liệu task-1", 3000), ("Tên trước", 1000)]
    );
    assert_eq!(store.history("task-2").unwrap().len(), 1);
    assert!(
        store
            .version(history[1].version)
            .unwrap()
            .contains("Tên trước")
    );
    let mut output = Vec::new();
    store.export_snapshot(&id(1000), &mut output).unwrap();
    assert_eq!(output, older.to_string().into_bytes());
    store.check().unwrap();
    store.close().unwrap();

    let mut after = contents(folder);
    after.retain(|name, _| !name.contains(DATABASE_NAME));
    assert_eq!(after, before);
    assert!(matches!(
        import_profile(folder, NOW),
        Err(StoreError::Mismatch(_))
    ));
}

#[test]
fn the_newest_readable_copy_is_chosen() {
    let choose = |main: Option<&str>, backup: Option<&str>, journal: Option<&str>| {
        let folder = tempfile::tempdir().unwrap();
        let folder = folder.path();
        match main {
            Some("damaged") => {
                fs::write(folder.join("workspace-v1.json"), "{\"version\":1").unwrap()
            }
            Some(time) => write(folder, "workspace-v1.json", &workspace(time)),
            None => {}
        }
        if let Some(time) = backup {
            write(folder, "backups/snapshot-5-a.json", &workspace(time));
        }
        if let Some(time) = journal {
            write_journal(folder, 1_798_250_400_007, &workspace(time));
            let broken = write_journal(folder, 1_798_250_400_009, &workspace(time));
            fs::write(folder.join("recovery-journal").join(broken), "hỏng").unwrap();
        }
        let result = import_profile(folder, NOW).map(|report| report.map(|report| report.source));
        assert_eq!(
            folder.join(DATABASE_NAME).exists(),
            matches!(result, Ok(Some(_)))
        );
        assert!(!folder.join(format!("{DATABASE_NAME}.new")).exists());
        result
    };
    let (early, late) = ("2026-12-26T01:00:00.000Z", "2026-12-26T02:00:00.000Z");
    let backup = || Source::Backup("snapshot-5-a.json".into());
    let journal = || {
        Source::Journal("edit-1798250400007-00000000-0000-4000-8000-000000000000.json.gz".into())
    };
    for (main, saved, recorded, expected) in [
        (Some(late), Some(late), Some(early), Some(Source::Workspace)),
        (Some(late), None, Some(late), Some(Source::Workspace)),
        (Some(early), None, Some(late), Some(journal())),
        (Some("damaged"), Some(late), Some(early), Some(backup())),
        (Some("damaged"), Some(early), Some(late), Some(journal())),
        (None, Some(early), None, Some(backup())),
        (None, None, Some(early), Some(journal())),
        (None, None, None, None),
    ] {
        assert_eq!(
            choose(main, saved, recorded).unwrap(),
            expected,
            "{main:?} {saved:?} {recorded:?}"
        );
    }
    assert!(matches!(
        choose(Some("damaged"), None, None),
        Err(StoreError::Damaged(_))
    ));
}

/// A locked file says nothing about its content, so no older copy may win.
#[cfg(windows)]
#[test]
fn a_locked_file_stops_the_move() {
    use std::os::windows::fs::OpenOptionsExt;
    let folder = tempfile::tempdir().unwrap();
    let folder = folder.path();
    write(
        folder,
        "workspace-v1.json",
        &workspace("2026-12-26T02:00:00.000Z"),
    );
    write(
        folder,
        "backups/snapshot-5-a.json",
        &workspace("2026-12-26T01:00:00.000Z"),
    );
    let held = fs::OpenOptions::new()
        .read(true)
        .write(true)
        .share_mode(0)
        .open(folder.join("workspace-v1.json"))
        .unwrap();
    assert!(matches!(
        import_profile(folder, NOW),
        Err(StoreError::Locked(_))
    ));
    drop(held);
    assert_eq!(
        import_profile(folder, NOW).unwrap().unwrap().source,
        Source::Workspace
    );
}

#[test]
fn a_changed_byte_in_a_picture_is_noticed() {
    let folder = tempfile::tempdir().unwrap();
    let mut store = open(folder.path());
    store
        .import_workspace(workspace("").to_string().as_bytes(), NOW)
        .unwrap();
    store.close().unwrap();
    let path = folder.path().join("thử.db");
    let mut file = fs::read(&path).unwrap();
    let marker = &png(2, 100_000)[..64];
    let at = file.windows(64).position(|part| part == marker).unwrap();
    file[at + 40] ^= 1;
    fs::write(&path, file).unwrap();
    let store = open(folder.path());
    assert!(matches!(
        store.export_workspace(&mut Vec::new()),
        Err(StoreError::Damaged(_))
    ));
}

fn any_json() -> impl Strategy<Value = Value> {
    let leaf = prop_oneof![
        Just(Value::Null),
        any::<bool>().prop_map(Value::from),
        any::<i64>().prop_map(Value::from),
        "\\PC{0,12}|[\\x00-\\x1f\"\\\\/]{0,6}".prop_map(Value::from),
        proptest::collection::vec(any::<u8>(), 0..40)
            .prop_map(|bytes| STANDARD.encode(bytes).into()),
        (0..4_u8, 0..200_usize).prop_map(|(seed, length)| format!(
            "data:image/png;base64,{}",
            STANDARD.encode(png(seed, length))
        )
        .into()),
    ];
    leaf.prop_recursive(4, 40, 6, |inner| {
        let name = prop_oneof![
            Just("src".to_string()),
            Just("data".to_string()),
            Just("tasks".to_string()),
            "\\PC{0,6}"
        ];
        prop_oneof![
            proptest::collection::vec(inner.clone(), 0..6).prop_map(Value::from),
            proptest::collection::btree_map(name, inner, 0..6)
                .prop_map(|map| Value::Object(map.into_iter().collect())),
        ]
    })
}

proptest! {
    #![proptest_config(ProptestConfig { cases: 96, ..ProptestConfig::default() })]

    /// Whatever the fields hold, nothing changes on the way in and out.
    #[test]
    fn any_values_come_back_the_same(values in proptest::collection::vec(any_json(), 12)) {
        let mut original = workspace("2026-12-26T01:02:03.004Z");
        let mut values = values.into_iter();
        let mut next = || values.next().unwrap();
        original["theme"] = next();
        original["khác"] = next();
        for name in ["name", "kind", "activeTaskId", "spellcheckWords"] {
            original["projects"][0][name] = next();
        }
        for name in ["title", "document", "settings", "assets", "updatedAt", "cvBase"] {
            original["projects"][0]["tasks"][1][name] = next();
        }
        prop_assert_eq!(round_trip(&original), original.clone());

        let folder = tempfile::tempdir().unwrap();
        let mut store = open(folder.path());
        store.import_snapshot("snapshot-1-a.json", 1, false, "", original.to_string().as_bytes()).unwrap();
        let mut output = Vec::new();
        store.export_snapshot("snapshot-1-a.json", &mut output).unwrap();
        prop_assert_eq!(String::from_utf8(output).unwrap(), original.to_string());
    }
}
