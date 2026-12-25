//! One damaged bit or block anywhere in the file: the text of a document is never wrong
//! without a word. Names and other short fields have no checksum: going back to
//! a copy for one of them would lose more than it repairs.

use std::fs;

use vietlatex_store::{Event, StoreError, copy_database, open_folder};

const NOW: i64 = 1_798_246_923_004;

fn random(state: &mut u64) -> usize {
    *state = state
        .wrapping_mul(6_364_136_223_846_793_005)
        .wrapping_add(1_442_695_040_888_963_407);
    (*state >> 33) as usize
}

#[test]
fn damaged_text_is_noticed() {
    let rounds: usize = std::env::var("VIETLATEX_DAMAGE_ROUNDS")
        .ok()
        .and_then(|rounds| rounds.parse().ok())
        .unwrap_or(150);
    let folder = tempfile::tempdir().unwrap();
    let folder = folder.path();
    let path = folder.join("studio.db");
    let mut state = 26;
    let words = [
        "phương", "trình", "vi", "phân", "mô", "tả", "hệ", "theo", "thời", "gian",
    ];
    let mut paragraph = || {
        let text: Vec<_> = (0..40).map(|_| words[random(&mut state) % 10]).collect();
        serde_json::json!({"type": "paragraph", "content": [{"type": "text", "text": text.join(" ")}]})
    };
    let tasks: Vec<_> = (0..12)
        .map(|n| {
            let content: Vec<_> = (0..25).map(|_| paragraph()).collect();
            serde_json::json!({"id": format!("t{n}"), "title": format!("Tài liệu {n}"), "updatedAt": n, "sourceDraft": "", "assets": [],
                "document": {"type": "doc", "content": content}})
        })
        .collect();
    let workspace = serde_json::json!({"savedAt": "2026-12-26T01:00:00.000Z", "version": 1,
        "projects": [{"id": "p", "name": "Dự án", "tasks": tasks}]});
    let (mut store, _) = open_folder(folder, false, NOW).unwrap();
    let saved = store
        .save(workspace.to_string().as_bytes(), true, NOW)
        .unwrap();
    // The copy that a damaged database is replaced with is older.
    copy_database(&store, folder).unwrap();
    let older = store.light_workspace().unwrap().0;
    // Documents written whole after it, and an edit that is not merged yet.
    let task = |n: usize, text: serde_json::Value| {
        serde_json::json!({"id": format!("t{n}"), "title": format!("Tài liệu {n}"), "updatedAt": 100 + n, "sourceDraft": "",
            "assets": [], "document": {"type": "doc", "content": [text]}})
    };
    let edit = serde_json::json!({"savedAt": "2026-12-26T01:01:00.000Z", "version": 1, "projects": [{"id": "p", "name": "Dự án",
        "tasks": [{"id": "t0", "title": "Tài liệu 0", "updatedAt": 100, "sourceDraft": "", "assets": [],
            "documentEdit": {"base": saved.revisions[0].1, "from": 3, "remove": 1, "size": 25, "insert": [paragraph()]}},
            task(1, paragraph()), task(2, paragraph()), task(3, paragraph()), task(4, paragraph()), "t5", "t6", "t7", "t8", "t9", "t10", "t11"]}]});
    store.save(edit.to_string().as_bytes(), false, NOW).unwrap();
    // Opened again, so that it counts as checked today.
    drop(store);
    let (store, _) = open_folder(folder, false, NOW).unwrap();
    let right = store.light_workspace().unwrap().0;
    // Without merging, as after a crash, but with everything in one file.
    let other = tempfile::tempdir().unwrap();
    copy_database(&store, other.path()).unwrap();
    let whole = other.path().join("backups").read_dir().unwrap().next();
    let bytes = fs::read(whole.unwrap().unwrap().path()).unwrap();
    drop(store);

    let documents = |text: &str| -> Vec<serde_json::Value> {
        let workspace: serde_json::Value = serde_json::from_str(text).unwrap();
        let tasks = workspace["projects"][0]["tasks"].as_array().unwrap();
        tasks.iter().map(|task| task["document"].clone()).collect()
    };
    let (expected, older) = (documents(&right), documents(&older));
    let (mut noticed, mut kept) = (0, 0);
    for round in 0..rounds {
        let mut bytes = bytes.clone();
        let at = random(&mut state) % bytes.len();
        if round % 4 < 2 {
            bytes[at] ^= 1 << (random(&mut state) % 8);
        } else {
            // A block of the disk that reads as zeros, or as something else.
            let block = at / 4096 * 4096;
            for byte in &mut bytes[block..block + 4096] {
                *byte = if round % 8 < 4 {
                    0
                } else {
                    random(&mut state) as u8
                };
            }
        }
        fs::write(&path, &bytes).unwrap();
        // As the app does: opened, then read, and checked when reading fails.
        // The daily check is due every second time.
        let now = NOW + (round % 2) as i64 * 2 * 24 * 60 * 60 * 1000;
        let open = |check| {
            let (store, event) = open_folder(folder, check, now)?;
            Ok::<_, StoreError>((store.light_workspace()?.0, event))
        };
        let (text, event) = open(false).or_else(|_| open(true)).unwrap();
        let found = documents(&text);
        if event == Event::Ready {
            assert!(found == expected, "byte {at}");
        } else {
            // Each document as it was last, or as it is in the copy.
            assert_eq!(found.len(), expected.len(), "byte {at}, {event:?}");
            for (n, document) in found.iter().enumerate() {
                assert!(
                    *document == expected[n] || *document == older[n],
                    "byte {at}, {event:?}, document {n}"
                );
            }
            noticed += 1;
            kept += usize::from(found.iter().zip(&expected).filter(|(a, b)| a == b).count() >= 11);
        }
        for entry in fs::read_dir(folder).unwrap() {
            let path = entry.unwrap().path();
            if path.is_file() {
                fs::remove_file(path).unwrap();
            }
        }
    }
    assert!(noticed > rounds / 50, "{noticed} of {rounds}");
    assert!(kept > noticed / 4, "{kept} of {noticed}");
}
