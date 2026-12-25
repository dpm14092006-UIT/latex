//! The store as a program of its own, for as long as the window is Electron.
//!
//! A request is two little-endian lengths, a JSON header and a body. An answer
//! is a body in pieces, each after its length, a length of zero, then a JSON
//! header after its length. The header comes last because reading can fail
//! halfway through the body.

use std::io::{self, BufReader, BufWriter, Read, Write};
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};

use serde::Deserialize;
use serde_json::{Value, json};

use crate::error::{Result, StoreError};
use crate::live::{Event, open_folder};
use crate::profile::{ProfileReport, Source};
use crate::store::Store;

const PIECE: usize = 64 * 1024;
const MAX_HEADER_BYTES: u32 = 64 * 1024;
/// A little above the 128 MB an older version can read.
const MAX_BODY_BYTES: u32 = 160 * 1024 * 1024;

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "lowercase")]
enum Request {
    /// Opens the data folder, moving older files in when needed.
    Open { folder: PathBuf },
    /// Answers the whole workspace, or nothing before the first save.
    Load,
    /// The body is the workspace, see [`Store::save`].
    Save,
    /// Writes the whole workspace to a file.
    Export { path: PathBuf },
    /// Leaves the workspace for an older app and closes the database.
    Close,
}

/// Answers requests until `input` ends, which it does when the app is gone.
pub fn serve(input: impl Read, output: impl Write) -> io::Result<()> {
    let mut input = BufReader::new(input);
    let mut output = BufWriter::with_capacity(PIECE + 4, output);
    let mut open: Option<(Store, PathBuf)> = None;
    loop {
        let mut lengths = [0; 8];
        match input.read_exact(&mut lengths) {
            Err(error) if error.kind() == io::ErrorKind::UnexpectedEof => break,
            result => result?,
        }
        let [header, body] = [&lengths[..4], &lengths[4..]]
            .map(|bytes| u32::from_le_bytes(bytes.try_into().expect("four bytes")));
        if header > MAX_HEADER_BYTES || body > MAX_BODY_BYTES {
            return Err(io::Error::new(
                io::ErrorKind::InvalidData,
                "yêu cầu quá lớn",
            ));
        }
        let mut text = vec![0; header as usize];
        input.read_exact(&mut text)?;
        let mut body = input.by_ref().take(body.into());
        let mut pieces = Pieces(&mut output);
        let answer = match answer(&text, &mut body, &mut pieces, &mut open) {
            Ok(value) => json!({"ok": value}),
            Err(error) => json!({"error": {"kind": kind(&error), "message": error.to_string()}}),
        };
        io::copy(&mut body, &mut io::sink())?;
        output.write_all(&[0; 4])?;
        let answer = answer.to_string();
        output.write_all(&(answer.len() as u32).to_le_bytes())?;
        output.write_all(answer.as_bytes())?;
        output.flush()?;
    }
    if let Some((store, _)) = open {
        store.close().map_err(io::Error::other)?;
    }
    Ok(())
}

fn answer(
    header: &[u8],
    body: &mut impl Read,
    output: &mut impl Write,
    open: &mut Option<(Store, PathBuf)>,
) -> Result<Value> {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |time| time.as_millis() as i64);
    let request = serde_json::from_slice(header)?;
    if let Request::Open { folder } = request {
        // Closed first: one file never has two writers.
        *open = None;
        let (store, event) = open_folder(&folder, now)?;
        store.release_memory()?;
        *open = Some((store, folder));
        return Ok(describe(&event));
    }
    let Some((store, folder)) = open.as_mut() else {
        return Err(StoreError::Mismatch("kho chưa mở".into()));
    };
    match request {
        Request::Open { .. } => unreachable!("answered above"),
        Request::Load => {
            let empty = store.is_empty()?;
            if !empty {
                let mut output = BufWriter::with_capacity(PIECE, output);
                store.export_workspace(&mut output)?;
                output.flush()?;
                store.release_memory()?;
            }
            Ok(json!({"empty": empty}))
        }
        Request::Save => {
            let stored = store.save(BufReader::with_capacity(PIECE, body), now)?;
            let stored: Vec<_> = stored
                .iter()
                .map(|hash| hash.map(|hash| hash.to_string()))
                .collect();
            Ok(json!({"stored": stored}))
        }
        Request::Export { path } => {
            let written = !store.is_empty()?;
            if written {
                store.export_file(&path)?;
                store.release_memory()?;
            }
            Ok(json!({"written": written}))
        }
        Request::Close => {
            let result = store.export_for_older(folder);
            // The database holds everything even when the copy fails.
            if let Some((store, _)) = open.take() {
                store.close()?;
            }
            result.map(|()| json!({}))
        }
    }
}

fn describe(event: &Event) -> Value {
    let source = |source: &Source| match source {
        Source::Workspace => json!({"from": "workspace"}),
        Source::Journal(name) => json!({"from": "journal", "name": name}),
        Source::Backup(name) => json!({"from": "backup", "name": name}),
    };
    let report = |report: &ProfileReport| {
        let mut value = source(&report.source);
        value["documents"] = report.workspace.documents.into();
        value["skipped"] = report.workspace.skipped.into();
        value
    };
    match event {
        Event::Empty => json!({"event": "empty"}),
        Event::Ready => json!({"event": "ready"}),
        Event::Moved(moved) => json!({"event": "moved", "source": report(moved)}),
        Event::Updated(from) => json!({"event": "updated", "source": source(from)}),
        Event::Rebuilt(rebuilt, aside) => {
            json!({"event": "rebuilt", "source": rebuilt.as_ref().map(report), "aside": aside})
        }
    }
}

fn kind(error: &StoreError) -> &'static str {
    match error {
        StoreError::Locked(_) => "locked",
        StoreError::DiskFull => "full",
        StoreError::Damaged(_) => "damaged",
        StoreError::TooNew { .. } => "newer",
        StoreError::Mismatch(_) => "mismatch",
        StoreError::Incomplete(_) => "incomplete",
        StoreError::Database(_) | StoreError::Io(_) => "failed",
    }
}

/// Puts the length before every piece.
struct Pieces<'a, W>(&'a mut W);

impl<W: Write> Write for Pieces<'_, W> {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        let length = bytes.len().min(PIECE);
        if length > 0 {
            self.0.write_all(&(length as u32).to_le_bytes())?;
            self.0.write_all(&bytes[..length])?;
        }
        Ok(length)
    }
    fn flush(&mut self) -> io::Result<()> {
        self.0.flush()
    }
}
