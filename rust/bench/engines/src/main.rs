//! Runs one engine through the app's storage work: the same rows, one durable
//! transaction per save. Build with one engine feature; `run.mjs` drives it.
//!   engine-bench fill|session <folder> <scale>

use std::path::Path;
use std::time::Instant;

mod engines;
use engines::{Engine, Row, Store};

const DOCUMENTS: usize = 11;
const PICTURES: usize = 32;
const VERSIONS: usize = 41;
const SAVES: usize = 300;

/// Bytes that do not compress, like zstd text and PNG.
fn noise(seed: u64, length: usize) -> Vec<u8> {
    let mut state = seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1;
    let mut bytes = Vec::with_capacity(length + 8);
    while bytes.len() < length {
        state ^= state << 13;
        state ^= state >> 7;
        state ^= state << 17;
        bytes.extend_from_slice(&state.to_le_bytes());
    }
    bytes.truncate(length);
    bytes
}

fn key(document: usize, number: usize) -> Vec<u8> {
    let mut key = format!("task-{document:06}/").into_bytes();
    key.extend_from_slice(&(number as u64).to_be_bytes());
    key
}

fn row(table: usize, key: Vec<u8>, value: Vec<u8>) -> Row {
    Row { table, key, value }
}

const HEAD: usize = 0;
const BODY: usize = 1;
const EDIT: usize = 2;
const PICTURE: usize = 3;
const VERSION: usize = 4;

/// Private and resident bytes of this process, in KiB.
#[cfg(windows)]
fn memory() -> (usize, usize) {
    use windows_sys::Win32::System::ProcessStatus::*;
    use windows_sys::Win32::System::Threading::GetCurrentProcess;
    let mut counters: PROCESS_MEMORY_COUNTERS_EX = unsafe { std::mem::zeroed() };
    counters.cb = size_of::<PROCESS_MEMORY_COUNTERS_EX>() as u32;
    unsafe { GetProcessMemoryInfo(GetCurrentProcess(), (&raw mut counters).cast(), counters.cb) };
    (counters.PrivateUsage / 1024, counters.WorkingSetSize / 1024)
}
#[cfg(not(windows))]
fn memory() -> (usize, usize) {
    (0, 0)
}

fn time(runs: usize, mut action: impl FnMut(usize)) -> [f64; 2] {
    let mut values: Vec<f64> = (0..runs)
        .map(|run| {
            let started = Instant::now();
            action(run);
            started.elapsed().as_secs_f64() * 1e6
        })
        .collect();
    values.sort_by(f64::total_cmp);
    [values[runs / 2], values[runs * 95 / 100]]
}

fn main() {
    let arguments: Vec<String> = std::env::args().collect();
    let folder = Path::new(&arguments[2]);
    let scale: usize = arguments[3].parse().unwrap();
    if arguments[1] == "fill" {
        let store = Engine::open(folder);
        for document in 0..DOCUMENTS * scale {
            store.write(vec![
                row(HEAD, key(document, 0), noise(document as u64, 120)),
                row(BODY, key(document, 0), noise(document as u64, 30_000)),
            ]);
        }
        for picture in 0..PICTURES * scale {
            store.write(vec![row(PICTURE, noise(picture as u64 + 1, 32), noise(picture as u64, 350 * 1024))]);
        }
        for group in 0..scale {
            for version in 0..VERSIONS {
                store.write(vec![row(VERSION, key(group, version), noise(version as u64, 30_000))]);
            }
        }
        return;
    }
    let start = memory();
    let clock = Instant::now();
    let store = Engine::open(folder);
    assert_eq!(store.scan(HEAD, b"task-").len(), DOCUMENTS * scale);
    assert_eq!(store.get(BODY, &key(0, 0)).unwrap().len(), 30_000);
    let open = clock.elapsed().as_secs_f64() * 1e6;
    let opened = memory();
    let save = time(SAVES, |run| {
        store.write(vec![
            row(EDIT, key(0, run), noise(run as u64, 450)),
            row(HEAD, key(0, 0), noise(run as u64, 120)),
        ]);
    });
    let read_head = time(20_000, |run| assert!(store.get(HEAD, &key(run * 7 % (DOCUMENTS * scale), 0)).is_some()));
    let list = time(500, |_| assert_eq!(store.scan(HEAD, b"task-").len(), DOCUMENTS * scale));
    let edits = time(200, |_| assert_eq!(store.scan(EDIT, b"task-000000/").len(), SAVES));
    let read_body = time(2_000, |run| assert!(store.get(BODY, &key(run % DOCUMENTS, 0)).is_some()));
    let history = time(30, |_| assert_eq!(store.scan(VERSION, b"task-000000/").len(), VERSIONS));
    let read_picture = time(PICTURES * scale * 2, |run| {
        assert!(store.get(PICTURE, &noise((run % (PICTURES * scale)) as u64 + 1, 32)).is_some());
    });
    let add_picture = time(20, |run| {
        store.write(vec![row(PICTURE, noise(run as u64 + 900_000, 32), noise(run as u64, 350 * 1024))]);
    });
    let worked = memory();
    println!(
        "{{\"openUs\":{open:.0},\"saveUs\":{save:.0?},\"readHeadUs\":{read_head:.1?},\"listUs\":{list:.1?},\"readEditsUs\":{edits:.0?},\"readBodyUs\":{read_body:.0?},\"history41Us\":{history:.0?},\"readPictureUs\":{read_picture:.0?},\"addPictureUs\":{add_picture:.0?},\"privateKiB\":[{},{},{}],\"residentKiB\":[{},{},{}]}}",
        start.0, opened.0, worked.0, start.1, opened.1, worked.1
    );
}
