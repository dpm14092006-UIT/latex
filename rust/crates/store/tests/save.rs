//! Saves that name unchanged documents, and the database beside older files.

use std::collections::HashSet;
use std::fs;
use std::io::Write;
use std::path::Path;

use serde_json::{Value, json};
use vietlatex_store::{
    Event, Reason, Source, Store, StoreError, copy_database, import_next_backup, open_folder,
    remove_backup_files,
};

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
        .map(|saved| saved.stored.len())
}

fn exported(store: &Store) -> Value {
    let mut output = Vec::new();
    store.export_workspace(&mut output).unwrap();
    serde_json::from_slice(&output).unwrap()
}

fn read(path: &Path) -> Value {
    serde_json::from_slice(&fs::read(path).unwrap()).unwrap()
}

fn write_journal(folder: &Path, workspace: &Value, generation: Value, recorded_at: i64) -> String {
    let journal = folder.join("recovery-journal");
    fs::create_dir_all(&journal).unwrap();
    let name = format!("edit-{recorded_at}-aa.json.gz");
    let envelope = json!({"version": 1, "databaseGeneration": generation,
        "recordedAt": recorded_at, "workspace": workspace});
    let mut compressed = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::fast());
    compressed
        .write_all(envelope.to_string().as_bytes())
        .unwrap();
    fs::write(journal.join(&name), compressed.finish().unwrap()).unwrap();
    name
}

#[test]
fn a_partial_save_equals_a_whole_one() {
    let folder = tempfile::tempdir().unwrap();
    let (mut store, event) = open_folder(folder.path(), false, NOW).unwrap();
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
    let (mut store, _) = open_folder(folder.path(), false, NOW).unwrap();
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
    let (mut store, event) = open_folder(folder, false, NOW).unwrap();
    assert!(matches!(event, Event::Moved(_)));

    // Closed properly: the older app finds the newest state.
    let second = workspace("02:00", json!([task("a", "2")]));
    save(&mut store, &second).unwrap();
    store.export_for_older(folder).unwrap();
    store.close().unwrap();
    assert_eq!(read(&main), second);
    let (mut store, event) = open_folder(folder, false, NOW).unwrap();
    assert_eq!((event, backups()), (Event::Ready, 0));

    // Saved again without a change: the file is left alone, until it is gone.
    save(&mut store, &workspace("02:30", json!([task("a", "2")]))).unwrap();
    store.export_for_older(folder).unwrap();
    assert_eq!(read(&main), second);
    fs::remove_file(&main).unwrap();
    store.export_for_older(folder).unwrap();
    assert_eq!(read(&main), workspace("02:30", json!([task("a", "2")])));
    save(&mut store, &second).unwrap();
    store.export_for_older(folder).unwrap();
    save(&mut store, &workspace("02:40", json!([task("b", "2")]))).unwrap();
    store.export_for_older(folder).unwrap();
    assert_eq!(read(&main)["projects"][0]["tasks"][0]["id"], "b");
    save(&mut store, &second).unwrap();
    store.export_for_older(folder).unwrap();
    assert_eq!(read(&main), second);
    drop(store);

    // The older app saved something newer.
    let third = workspace("03:00", json!([task("a", "3"), task("b", "3")]));
    fs::write(&main, third.to_string()).unwrap();
    let (store, event) = open_folder(folder, false, NOW).unwrap();
    assert_eq!((event, backups()), (Event::Updated(Source::Workspace), 1));
    assert_eq!(exported(&store), third);
    drop(store);

    // Someone put an old file back: the database wins, the file is kept.
    fs::write(&main, first.to_string()).unwrap();
    let (store, event) = open_folder(folder, false, NOW).unwrap();
    assert_eq!((event, backups()), (Event::Ready, 2));
    assert_eq!(exported(&store), third);
    drop(store);

    // A damaged database is set aside and built again from the newest copy.
    fs::write(folder.join("studio.db"), "hỏng".repeat(5000)).unwrap();
    let (store, event) = open_folder(folder, false, NOW).unwrap();
    assert!(matches!(event, Event::Rebuilt(Some(_), _)));
    assert_eq!(exported(&store), second);
}

#[test]
fn fallback_journals_follow_the_database_generation_instead_of_the_clock() {
    for (time, generation, saved_again, accepted) in [
        ("01:00", json!(1), false, true),
        ("00:00", json!(1), false, true),
        ("02:00", json!(1), true, false),
        ("02:00", json!(2), false, false),
        ("02:00", json!(-1), false, false),
        ("02:00", json!("1"), false, false),
        ("02:00", json!(1.5), false, false),
        ("02:00", json!(9_007_199_254_740_992_u64), false, false),
    ] {
        let folder = tempfile::tempdir().unwrap();
        let folder = folder.path();
        let (mut store, _) = open_folder(folder, false, NOW).unwrap();
        let first = workspace("01:00", json!([task("a", "database")]));
        save(&mut store, &first).unwrap();
        assert_eq!(store.generation().unwrap(), 1);
        let mut fallback: Value =
            serde_json::from_str(&store.light_workspace().unwrap().0).unwrap();
        fallback["savedAt"] = json!(format!("2026-12-26T{time}:00.000Z"));
        fallback["projects"][0]["tasks"][0]["document"]["content"][1]["text"] = json!("fallback");
        if saved_again {
            save(&mut store, &first).unwrap();
        }
        let before = store.generation().unwrap();
        store.close().unwrap();
        let name = write_journal(folder, &fallback, generation, NOW - 7_200_000);

        let (store, event) = open_folder(folder, false, NOW + 1).unwrap();
        assert_eq!(
            event,
            if accepted {
                Event::Updated(Source::Journal(name))
            } else {
                Event::Ready
            }
        );
        let expected = if accepted { "fallback" } else { "database" };
        assert_eq!(
            exported(&store)["projects"][0]["tasks"][0]["document"]["content"][1]["text"],
            expected
        );
        assert_eq!(store.generation().unwrap(), before + u64::from(accepted));
        store.close().unwrap();
        let (store, event) = open_folder(folder, false, NOW + 2).unwrap();
        assert_eq!(event, Event::Ready);
        assert_eq!(
            exported(&store)["projects"][0]["tasks"][0]["document"]["content"][1]["text"],
            expected
        );
    }
}

#[test]
fn a_rebuilt_database_advances_past_the_generation_of_its_journal() {
    for with_copy in [false, true] {
        let folder = tempfile::tempdir().unwrap();
        let folder = folder.path();
        let first = workspace("01:00", json!([task("a", "before")]));
        if with_copy {
            let (mut store, _) = open_folder(folder, false, NOW).unwrap();
            save(&mut store, &first).unwrap();
            copy_database(&store, folder).unwrap();
            save(&mut store, &first).unwrap();
            store.close().unwrap();
            fs::write(folder.join("studio.db"), "damaged".repeat(5000)).unwrap();
        }
        let fallback = workspace("02:00", json!([task("a", "fallback")]));
        write_journal(folder, &fallback, json!(2), NOW);
        let (store, _) = open_folder(folder, false, NOW + 1).unwrap();
        assert_eq!(exported(&store), fallback);
        assert_eq!(store.generation().unwrap(), 3);
        store.close().unwrap();
        let (store, event) = open_folder(folder, false, NOW + 2).unwrap();
        assert_eq!(event, Event::Ready);
        assert_eq!(exported(&store), fallback);
        assert_eq!(store.generation().unwrap(), 3);
    }
}

#[test]
fn a_newer_legacy_save_wins_over_an_older_matching_generation_journal() {
    let folder = tempfile::tempdir().unwrap();
    let folder = folder.path();
    let (mut store, _) = open_folder(folder, false, NOW).unwrap();
    save(
        &mut store,
        &workspace("01:00", json!([task("a", "database")])),
    )
    .unwrap();
    store.export_for_older(folder).unwrap();
    store.close().unwrap();
    let fallback = workspace("02:00", json!([task("a", "fallback")]));
    write_journal(folder, &fallback, json!(1), NOW);
    let legacy = workspace("03:00", json!([task("a", "older app edit")]));
    fs::write(folder.join("workspace-v1.json"), legacy.to_string()).unwrap();
    let (store, event) = open_folder(folder, false, NOW + 1).unwrap();
    assert_eq!(event, Event::Updated(Source::Workspace));
    assert_eq!(exported(&store), legacy);
    assert_eq!(store.generation().unwrap(), 2);
}

#[test]
fn a_later_database_save_consumes_existing_legacy_fallback_despite_clock_changes() {
    let folder = tempfile::tempdir().unwrap();
    let folder = folder.path();
    let main = folder.join("workspace-v1.json");
    let (mut store, _) = open_folder(folder, false, NOW).unwrap();
    save(&mut store, &workspace("01:00", json!([task("a", "first")]))).unwrap();
    store.export_for_older(folder).unwrap();
    let fallback = workspace("02:00", json!([task("a", "fallback")]));
    fs::write(&main, fallback.to_string()).unwrap();
    write_journal(folder, &fallback, json!(1), NOW);
    // The same process resumes saving, but the wall clock moved backwards.
    let latest = workspace("00:00", json!([task("a", "latest database edit")]));
    save(&mut store, &latest).unwrap();
    store.close().unwrap(); // No compatibility export, as after a crash.
    let (store, event) = open_folder(folder, false, NOW + 1).unwrap();
    assert_eq!(event, Event::Ready);
    assert_eq!(exported(&store), latest);
    assert_eq!(store.generation().unwrap(), 2);
    store.close().unwrap();

    // A legacy edit made after that committed save must still be detected.
    let legacy = workspace("03:00", json!([task("a", "later older app edit")]));
    fs::write(&main, legacy.to_string()).unwrap();
    let (store, event) = open_folder(folder, false, NOW + 2).unwrap();
    assert_eq!(event, Event::Updated(Source::Workspace));
    assert_eq!(exported(&store), legacy);
}

#[test]
fn snapshots_keep_what_the_workspace_lost() {
    let folder = tempfile::tempdir().unwrap();
    let (mut store, _) = open_folder(folder.path(), false, NOW).unwrap();
    assert_eq!(store.snapshot(Reason::Manual, NOW).unwrap(), None);
    let minute = 60_000;
    save(
        &mut store,
        &workspace("01:00", json!([task("a", "1"), task("b", "1")])),
    )
    .unwrap();
    let first = store.snapshot(Reason::Auto, NOW).unwrap().unwrap();

    // Only the time differs: nothing to keep, unless the user asks.
    save(&mut store, &workspace("01:01", json!(["a", "b"]))).unwrap();
    assert_eq!(store.snapshot(Reason::Auto, NOW + 1).unwrap(), None);
    let manual = store.snapshot(Reason::Manual, NOW + 2).unwrap().unwrap();

    save(&mut store, &workspace("01:02", json!([task("a", "2")]))).unwrap();
    let last = store.snapshot(Reason::Auto, NOW + minute).unwrap().unwrap();
    let text = store.light_snapshot(&first.id).unwrap();
    let before: Value = serde_json::from_str(&text).unwrap();
    assert_eq!(before["projects"][0]["tasks"][1]["id"], "b");
    assert_eq!(store.files_in(&text).unwrap().len(), 1);

    let (deleted, by_id) = store.document_snapshots("b", "khác").unwrap();
    assert!(by_id);
    assert_eq!(deleted.len(), 2);
    assert_eq!(
        deleted[0].1, deleted[1].1,
        "an unchanged document is kept once"
    );
    let (all, _) = store.document_snapshots("a", "").unwrap();
    assert_eq!(all.len(), 3);
    // An imported copy has another id.
    let (named, by_id) = store.document_snapshots("mới", " B ").unwrap();
    assert!(!by_id);
    assert_eq!(named.len(), 2);

    store.set_pinned(&first.id, true).unwrap();
    store.set_label(&first.id, "Trước khi gửi").unwrap();
    assert!(matches!(
        store.set_pinned("không có", true),
        Err(StoreError::Incomplete(_))
    ));
    // Too many: the oldest ones go, with their versions, except the pinned one.
    let mut expired = Vec::new();
    for index in 0..40 {
        save(
            &mut store,
            &workspace("01:03", json!([task("a", &format!("{index}"))])),
        )
        .unwrap();
        let time = NOW + 2 * minute + index;
        expired.extend(store.snapshot(Reason::Auto, time).unwrap().unwrap().expired);
    }
    assert!(expired.contains(&manual.id) && expired.contains(&last.id));
    let left = store.snapshots().unwrap();
    assert!(left.len() < 20);
    let kept = left.last().unwrap();
    assert_eq!(
        (&*kept.id, kept.pinned, &*kept.label),
        (&*first.id, true, "Trước khi gửi")
    );
    assert_eq!(store.document_snapshots("b", "").unwrap().0.len(), 1);
    assert_eq!(store.history("a").unwrap().len(), left.len());
    store.check().unwrap();
}

#[test]
fn a_damaged_database_comes_back_with_its_history() {
    let folder = tempfile::tempdir().unwrap();
    let folder = folder.path();
    let (mut store, _) = open_folder(folder, false, NOW).unwrap();
    let first = workspace("01:00", json!([task("a", "1")]));
    save(&mut store, &first).unwrap();
    store.snapshot(Reason::Manual, NOW).unwrap();
    copy_database(&store, folder).unwrap();
    copy_database(&store, folder).unwrap();
    drop(store);
    let copies: Vec<_> = fs::read_dir(folder.join("backups"))
        .unwrap()
        .map(|entry| entry.unwrap().file_name().into_string().unwrap())
        .collect();
    assert_eq!(copies.len(), 1, "{copies:?}");
    // Structurally valid SQLite can still hold damaged compressed text.
    let bad_text = folder.join("backups/studio-29980101.db");
    fs::copy(folder.join("backups").join(&copies[0]), &bad_text).unwrap();
    let damaged = rusqlite::Connection::open(&bad_text).unwrap();
    damaged
        .execute("UPDATE part SET content = x'00' WHERE kind = 'body'", [])
        .unwrap();
    let integrity: String = damaged
        .query_row("PRAGMA integrity_check", [], |row| row.get(0))
        .unwrap();
    assert_eq!(integrity, "ok");
    drop(damaged);
    // Generation metadata is JSON too, but must also be a safe integer.
    let bad_generation = folder.join("backups/studio-29970101.db");
    fs::copy(folder.join("backups").join(&copies[0]), &bad_generation).unwrap();
    let damaged = rusqlite::Connection::open(&bad_generation).unwrap();
    damaged
        .execute(
            "INSERT OR REPLACE INTO setting (key, value) VALUES ('store.generation', '\"wrong\"')",
            [],
        )
        .unwrap();
    drop(damaged);
    // A newer copy that is damaged itself is passed over.
    fs::write(folder.join("backups/studio-29990101.db"), "hỏng").unwrap();
    fs::write(folder.join("studio.db"), "hỏng".repeat(5000)).unwrap();

    let (mut store, event) = open_folder(folder, false, NOW).unwrap();
    assert!(matches!(event, Event::Restored(copy, _) if copy == copies[0]));
    assert_eq!(exported(&store), first);
    assert_eq!(store.snapshots().unwrap().len(), 1);

    // What was left on closing is newer than the copy.
    let second = workspace("02:00", json!([task("a", "2")]));
    save(&mut store, &second).unwrap();
    store.export_for_older(folder).unwrap();
    drop(store);
    fs::write(folder.join("studio.db"), "hỏng".repeat(5000)).unwrap();
    let (store, _) = open_folder(folder, false, NOW + 1).unwrap();
    assert_eq!(exported(&store), second);
    assert_eq!(store.snapshots().unwrap().len(), 1);
    store.check().unwrap();
}

#[test]
fn a_picture_only_an_edit_names_survives_a_crash_and_the_cleaning() {
    let folder = tempfile::tempdir().unwrap();
    let folder = folder.path();
    let (mut store, _) = open_folder(folder, false, NOW).unwrap();
    let [kept, unused] = [&b"\x89PNG\r\n\x1a\nkept"[..], b"\x89PNG\r\n\x1a\nunused"]
        .map(|bytes| store.put_file(bytes, NOW).unwrap().hash);
    let mut first = task("a", "1");
    let blocks: Vec<_> = (0..9)
        .map(|n| json!({"type": "paragraph", "n": n}))
        .collect();
    first["document"] = json!({"type": "doc", "content": blocks});
    let saved = store
        .save(
            workspace("01:00", json!([first])).to_string().as_bytes(),
            true,
            NOW,
        )
        .unwrap();
    let mut second = task("a", "1");
    second.as_object_mut().unwrap().remove("document");
    let picture = json!({"type": "imageBlock", "attrs": {"src": format!("picture:{kept}")}});
    second["documentEdit"] = json!({"base": saved.revisions[0].1, "from": 9, "remove": 0, "size": 10, "insert": [picture]});
    store
        .save(
            workspace("02:00", json!([second])).to_string().as_bytes(),
            false,
            NOW,
        )
        .unwrap();
    drop(store);
    let (store, _) = open_folder(folder, false, NOW + 3 * 24 * 60 * 60 * 1000).unwrap();
    let (text, files) = store.light_workspace().unwrap();
    assert!(text.contains(&format!("picture:{kept}")));
    assert_eq!(
        files.iter().map(|file| file.hash).collect::<Vec<_>>(),
        [kept]
    );
    let known = format!("picture:{kept} picture:{unused}");
    assert_eq!(store.files_in(&known).unwrap().len(), 1);
}

#[test]
fn every_page_is_read_once_a_day_after_a_crash_and_when_asked() {
    const DAY: i64 = 24 * 60 * 60 * 1000;
    let folder = tempfile::tempdir().unwrap();
    let folder = folder.path();
    let path = folder.join("studio.db");
    let (mut store, _) = open_folder(folder, false, NOW).unwrap();
    save(&mut store, &workspace("01:00", json!([task("a", "1")]))).unwrap();
    store.snapshot(Reason::Manual, NOW).unwrap();
    copy_database(&store, folder).unwrap();
    store.close().unwrap();
    open_folder(folder, false, NOW).unwrap().0.close().unwrap();
    let good = fs::read(&path).unwrap();
    // Damage where opening and loading do not look.
    let page: u32 = rusqlite::Connection::open(&path)
        .unwrap()
        .query_row(
            "SELECT rootpage FROM sqlite_schema WHERE name = 'version'",
            [],
            |row| row.get(0),
        )
        .unwrap();
    let mut damaged = good.clone();
    let end = page as usize * 8192;
    damaged[end - 8192..end].fill(0xAA);
    let open = |bytes: &[u8], log: &[u8], check, now| {
        fs::write(&path, bytes).unwrap();
        fs::write(folder.join("studio.db-wal"), log).unwrap();
        open_folder(folder, check, now).unwrap().1
    };
    assert_eq!(open(&damaged, b"", false, NOW + 1), Event::Ready);
    for (log, check, now) in [
        (&b""[..], true, NOW + 1),
        (b"", false, NOW + DAY),
        (b"", false, NOW - 1),
        (b"left by a crash", false, NOW + 1),
    ] {
        assert!(matches!(
            open(&damaged, log, check, now),
            Event::Restored(..)
        ));
        assert_eq!(open(&good, b"", check, now), Event::Ready);
    }
}

#[test]
fn older_backup_files_move_in_one_by_one() {
    let folder = tempfile::tempdir().unwrap();
    let folder = folder.path();
    let backups = folder.join("backups");
    fs::create_dir(&backups).unwrap();
    let name = |time: i64| format!("snapshot-{time}-aa.json");
    for time in [1, 2, 3] {
        let value = workspace("01:00", json!([task("a", &time.to_string())]));
        fs::write(backups.join(name(time)), value.to_string()).unwrap();
    }
    fs::write(backups.join(name(2)), "{").unwrap();
    fs::write(backups.join(name(1) + ".pin"), "").unwrap();
    let (mut store, _) = open_folder(folder, false, NOW).unwrap();
    let mut skipped = HashSet::new();
    for time in [3, 2, 1] {
        assert_eq!(
            import_next_backup(&mut store, folder, &mut skipped).unwrap(),
            Some(name(time))
        );
    }
    assert_eq!(
        import_next_backup(&mut store, folder, &mut skipped).unwrap(),
        None
    );
    let list: Vec<_> = (store.snapshots().unwrap().into_iter())
        .map(|entry| (entry.id, entry.pinned))
        .collect();
    assert_eq!(list, [(name(3), false), (name(1), true)]);
    assert!(backups.join(name(2)).exists());
    remove_backup_files(folder, &[name(3)]);
    assert!(!backups.join(name(3)).exists());
}

#[test]
fn a_document_can_be_saved_by_its_edits() {
    let folder = tempfile::tempdir().unwrap();
    let (mut store, _) = open_folder(folder.path(), false, NOW).unwrap();
    let block = |text: usize| json!({"type": "paragraph", "content": [{"type": "text", "text": text.to_string()}]});
    let mut blocks: Vec<_> = (0..30).map(block).collect();
    let whole = |blocks: &[Value]| {
        let mut task = task("a", "");
        task["document"] = json!({"type": "doc", "content": blocks});
        workspace("01:00", json!([task]))
    };
    let edit = |edit: Value| {
        let mut task = task("a", "");
        task.as_object_mut().unwrap().remove("document");
        task["documentEdit"] = edit;
        workspace("01:00", json!([task])).to_string()
    };
    let saved = store
        .save(whole(&blocks).to_string().as_bytes(), true, NOW)
        .unwrap();
    let mut base = saved.revisions[0].1;
    // Past one merge.
    for index in 0..250 {
        let from = index * 7 % blocks.len();
        blocks.splice(from..=from, [block(1000 + index), block(index)]);
        let sent = edit(
            json!({"base": base, "from": from, "remove": 1, "size": blocks.len(), "insert": blocks[from..from + 2]}),
        );
        base = store.save(sent.as_bytes(), false, NOW).unwrap().revisions[0].1;
        if index % 60 == 0 {
            assert_eq!(exported(&store), whole(&blocks));
        }
    }
    store.snapshot(Reason::Manual, NOW).unwrap();
    // Edits of another state, or that do not fit, change nothing.
    for (base, from, size) in [
        (base - 1, 0, blocks.len()),
        (base, blocks.len() + 1, blocks.len()),
        (base, 0, blocks.len() + 5),
    ] {
        let sent =
            edit(json!({"base": base, "from": from, "remove": 0, "size": size, "insert": []}));
        assert!(matches!(
            store.save(sent.as_bytes(), false, NOW),
            Err(StoreError::Incomplete(_))
        ));
    }
    store.close().unwrap();
    let (mut store, _) = open_folder(folder.path(), false, NOW).unwrap();
    assert_eq!(exported(&store), whole(&blocks));
    // Sent whole again, it forgets the edits.
    blocks.truncate(3);
    save(&mut store, &whole(&blocks)).unwrap();
    assert_eq!(exported(&store), whole(&blocks));
    store.check().unwrap();
}
