//! Takes over what the Electron version of the app kept in its browser's
//! storage: small choices, and notes of versions before the database.

use std::fs;
use std::path::Path;

use rusty_leveldb::{DB, LdbIterator, Options};
use serde_json::{Map, Value};

use crate::log;

/// Written once the page has them.
const DONE: &str = "browser-storage-moved";
const FOLDER: &str = "Local Storage/leveldb";
/// Each entry has the address of its page before the name.
const PAGE: &[u8] = b"_vietlatex://bundle\0";

/// The entries, until [`done`] is called.
pub fn browser_storage(profile: &Path) -> Value {
    let source = profile.join(FOLDER);
    if profile.join(DONE).exists() || !source.is_dir() {
        return Value::Object(Map::new());
    }
    read(&source).unwrap_or_else(|error| {
        log::error(format!("Không đọc được lựa chọn của bản cũ: {error}"));
        Value::Object(Map::new())
    })
}

pub fn done(profile: &Path) {
    let _ = fs::write(profile.join(DONE), "");
}

/// Reading a database of this kind also writes to it, so a copy is read.
fn read(source: &Path) -> Result<Value, Box<dyn std::error::Error>> {
    let copy = tempfile::tempdir()?;
    for entry in fs::read_dir(source)? {
        let entry = entry?;
        if entry.file_type()?.is_file() && entry.file_name() != "LOCK" {
            fs::copy(entry.path(), copy.path().join(entry.file_name()))?;
        }
    }
    let options = Options {
        create_if_missing: false,
        ..Options::default()
    };
    let mut database = DB::open(copy.path(), options)?;
    let mut entries = database.new_iter()?;
    let mut found = Map::new();
    while let Some((name, value)) = entries.next() {
        let name = name.strip_prefix(PAGE).and_then(text);
        if let Some((name, value)) = name.zip(text(&value)) {
            found.insert(name, value.into());
        }
    }
    drop(entries);
    drop(database);
    Ok(found.into())
}

/// Text after a byte that says how it is written.
fn text(bytes: &[u8]) -> Option<String> {
    match bytes.split_first()? {
        (0, rest) => {
            let (pairs, _) = rest.as_chunks::<2>();
            let units = pairs.iter().map(|pair| u16::from_le_bytes(*pair));
            String::from_utf16(&units.collect::<Vec<_>>()).ok()
        }
        (1, rest) => Some(rest.iter().map(|byte| char::from(*byte)).collect()),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn old_choices_are_read_once_and_left_as_they_were() {
        let profile = tempfile::tempdir().unwrap();
        let folder = profile.path().join(FOLDER);
        fs::create_dir_all(folder.parent().unwrap()).unwrap();
        let mut database = DB::open(&folder, Options::default()).unwrap();
        let wide: Vec<u8> = "Đậm".encode_utf16().flat_map(u16::to_le_bytes).collect();
        for (name, value) in [
            (
                &b"_vietlatex://bundle\0\x01latex-theme"[..],
                b"\x01light".to_vec(),
            ),
            (
                b"_vietlatex://bundle\0\x01latex-note",
                [&[0], &wide[..]].concat(),
            ),
            (b"_https://example.com\0\x01a", b"\x01b".to_vec()),
            (b"VERSION", b"1".to_vec()),
        ] {
            database.put(name, &value).unwrap();
        }
        database.flush().unwrap();
        database.close().unwrap();
        let found = browser_storage(profile.path());
        assert_eq!(
            found,
            serde_json::json!({"latex-theme": "light", "latex-note": "Đậm"})
        );
        assert_eq!(browser_storage(profile.path()), found);
        done(profile.path());
        assert_eq!(browser_storage(profile.path()), serde_json::json!({}));
    }
}
