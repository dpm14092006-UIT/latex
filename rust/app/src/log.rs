//! An installed app has no terminal, so what goes wrong is also written to
//! `main.log`, with two older files kept beside it.

use std::fmt::Display;
use std::fs::{self, OpenOptions};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

use time::OffsetDateTime;
use time::format_description::well_known::Rfc3339;

const MAX_ENTRY: usize = 8_000;
const MAX_FILE: u64 = 1 << 20;

static FOLDER: OnceLock<PathBuf> = OnceLock::new();
static TURN: Mutex<()> = Mutex::new(());

/// Keeps errors, and what a panic says of its place, in `folder`.
pub fn keep(folder: PathBuf) {
    let _ = FOLDER.set(folder);
    let print = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |panic| {
        // The message of a panic can hold a piece of a document.
        let place = panic.location().map(ToString::to_string);
        write(&format!("Lỗi chưa xử lý: {}", place.unwrap_or_default()));
        print(panic);
    }));
}

pub fn error(text: impl Display) {
    write(&text.to_string());
}

/// The time as JavaScript writes it.
pub fn now() -> String {
    let now = OffsetDateTime::now_utc();
    let now = now.replace_millisecond(now.millisecond()).unwrap_or(now);
    now.format(&Rfc3339).unwrap_or_default()
}

fn write(text: &str) {
    // Whoever started the app may have closed its output.
    let _ = writeln!(io::stderr(), "{text}");
    let _turn = TURN.lock().unwrap_or_else(|error| error.into_inner());
    if let Some(folder) = FOLDER.get() {
        // A full or read-only disk must not stop the app.
        let _ = append(folder, text);
    }
}

fn append(folder: &Path, text: &str) -> io::Result<()> {
    fs::create_dir_all(folder)?;
    let path = folder.join("main.log");
    if path.metadata().is_ok_and(|file| file.len() >= MAX_FILE) {
        let _ = fs::rename(folder.join("main.log.1"), folder.join("main.log.2"));
        fs::rename(&path, folder.join("main.log.1"))?;
    }
    let text: String = text.chars().take(MAX_ENTRY).collect();
    let mut file = OpenOptions::new().append(true).create(true).open(path)?;
    writeln!(file, "{} error {text}", now())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn old_logs_make_room() {
        let folder = tempfile::tempdir().unwrap();
        for name in ["main.log", "main.log.1"] {
            fs::write(folder.path().join(name), vec![b'x'; MAX_FILE as usize]).unwrap();
        }
        append(folder.path(), &"ế".repeat(MAX_ENTRY + 1)).unwrap();
        let text = fs::read_to_string(folder.path().join("main.log")).unwrap();
        let (start, rest) = text.split_once(" error ").unwrap();
        assert!(start.ends_with('Z'));
        assert_eq!(rest.trim_end().chars().count(), MAX_ENTRY);
        assert!(folder.path().join("main.log.2").exists());
    }
}
