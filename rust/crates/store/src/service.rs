//! The store as a program of its own, while the window is Electron, or as a
//! [`Session`] inside the app.
//!
//! A request is two little-endian lengths, a JSON header and a body. An answer
//! is a body in pieces, each after its length, a length of zero, then a JSON
//! header after its length. The header comes last because reading can fail
//! halfway through the body.

use std::collections::{BTreeSet, HashMap, HashSet};
use std::io::{self, BufReader, BufWriter, Read, Write};
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};

use serde::Deserialize;
use serde_json::{Value, json};

use crate::blob::{self, FileInfo, Hash};
use crate::error::{Result, StoreError};
use crate::history::Reason;
use crate::live::{Event, copy_database, open_folder};
use crate::profile::{ProfileReport, Source, import_next_backup, remove_backup_files};
use crate::store::Store;

const PIECE: usize = 64 * 1024;
const MAX_HEADER_BYTES: u32 = 64 * 1024;
/// A little above the 128 MB an older version can read.
const MAX_BODY_BYTES: u32 = 160 * 1024 * 1024;

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "lowercase")]
enum Request {
    /// Opens the data folder, moving older files in when needed.
    /// `check` reads every page first, for when a read found damage.
    Open {
        folder: PathBuf,
        #[serde(default)]
        check: bool,
    },
    /// Answers the workspace with pictures and files as hashes, and a list of
    /// `[hash, size, media type, width, height]`; nothing before the first save.
    Load,
    /// The body is the workspace, see [`Store::save`].
    Save {
        whole: bool,
    },
    /// Answers the bytes of one picture or file.
    Read {
        hash: String,
    },
    /// The body is one picture or file. Answers what `Load` lists of it.
    Put,
    /// Keeps the workspace as it is now. Answers the id, or null without one.
    Snapshot {
        reason: Reason,
    },
    /// Answers `[id, time, pinned, label]` of every snapshot, newest first.
    Snapshots,
    /// Answers a snapshot in the form of `Load`.
    Contents {
        id: String,
    },
    Pin {
        id: String,
        pinned: bool,
    },
    Label {
        id: String,
        label: String,
    },
    /// Answers every version of a document by its hash, and which one each
    /// snapshot holds.
    History {
        document: String,
        title: String,
    },
    /// Takes over one backup file of an older version. Answers whether there
    /// may be more.
    Import,
    /// Copies the database into `backups/`.
    Copy,
    /// Leaves the workspace for an older app and closes the database.
    Close,
}

struct Open {
    store: Store,
    folder: PathBuf,
    /// Backup files that could not be read.
    skipped: HashSet<String>,
}

/// One open data folder, for a program that holds the store itself.
#[derive(Default)]
pub struct Session(Option<Open>);

impl Session {
    /// Answers a request in the form [`serve`] reads: a JSON header and a body.
    /// An error comes with its kind.
    pub fn request(
        &mut self,
        header: &Value,
        mut body: &[u8],
    ) -> std::result::Result<(Value, Vec<u8>), (&'static str, String)> {
        let mut output = Vec::new();
        let header = header.to_string();
        answer(header.as_bytes(), &mut body, &mut output, &mut self.0)
            .map(|value| (value, output))
            .map_err(|error| (kind(&error), error.to_string()))
    }
}

/// Answers requests until `input` ends, which it does when the app is gone.
pub fn serve(input: impl Read, output: impl Write) -> io::Result<()> {
    let mut input = BufReader::new(input);
    let mut output = BufWriter::with_capacity(PIECE + 4, output);
    let mut open: Option<Open> = None;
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
    if let Some(Open { store, .. }) = open {
        store.close().map_err(io::Error::other)?;
    }
    Ok(())
}

fn answer(
    header: &[u8],
    body: &mut impl Read,
    output: &mut impl Write,
    open: &mut Option<Open>,
) -> Result<Value> {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |time| time.as_millis() as i64);
    let request = serde_json::from_slice(header)?;
    if let Request::Open { folder, check } = request {
        // Closed first: one file never has two writers.
        *open = None;
        let (store, event) = open_folder(&folder, check, now)?;
        let generation = store.generation()?;
        store.release_memory()?;
        *open = Some(Open {
            store,
            folder,
            skipped: HashSet::new(),
        });
        let mut described = describe(&event);
        described["generation"] = generation.into();
        return Ok(described);
    }
    let Some(Open {
        store,
        folder,
        skipped,
    }) = open.as_mut()
    else {
        return Err(StoreError::Mismatch("kho chưa mở".into()));
    };
    match request {
        Request::Open { .. } => unreachable!("answered above"),
        Request::Load => {
            if store.is_empty()? {
                return Ok(json!({"empty": true, "generation": store.generation()?}));
            }
            let (text, files) = store.light_workspace()?;
            output.write_all(text.as_bytes())?;
            store.release_memory()?;
            let files: Vec<_> = files.iter().map(describe_file).collect();
            let (theme, documents) = store.overview()?;
            Ok(
                json!({"empty": false, "files": files, "theme": theme, "documents": documents, "generation": store.generation()?}),
            )
        }
        Request::Read { hash } => {
            let hash = Hash::parse(hash.as_bytes())
                .ok_or_else(|| StoreError::Mismatch("mã băm không hợp lệ".into()))?;
            let info = blob::info(&store.db, hash)?
                .ok_or_else(|| StoreError::Incomplete(format!("tệp {hash}")))?;
            store.copy_blob(hash, output)?;
            Ok(json!({"mediaType": info.media_type}))
        }
        Request::Put => {
            let mut bytes = Vec::new();
            body.read_to_end(&mut bytes)?;
            Ok(json!({"file": describe_file(&store.put_file(&bytes, now)?)}))
        }
        Request::Save { whole } => {
            let saved = store.save(BufReader::with_capacity(PIECE, body), whole, now)?;
            let stored: Vec<_> = (saved.stored)
                .iter()
                .map(|hash| hash.map(|hash| hash.to_string()))
                .collect();
            Ok(
                json!({"stored": stored, "revisions": saved.revisions, "generation": saved.generation}),
            )
        }
        Request::Snapshot { reason } => {
            let snapshot = store.snapshot(reason, now)?;
            if let Some(snapshot) = &snapshot {
                remove_backup_files(folder, &snapshot.expired);
            }
            Ok(json!({"id": snapshot.map(|snapshot| snapshot.id)}))
        }
        Request::Snapshots => {
            let list: Vec<_> = (store.snapshots()?.iter())
                .map(|entry| json!([entry.id, entry.created_at, entry.pinned, entry.label]))
                .collect();
            Ok(json!({"snapshots": list}))
        }
        Request::Contents { id } => {
            let text = store.light_snapshot(&id)?;
            output.write_all(text.as_bytes())?;
            let files: Vec<_> = store.files_in(&text)?.iter().map(describe_file).collect();
            Ok(json!({"files": files}))
        }
        Request::Pin { id, pinned } => store.set_pinned(&id, pinned).map(|()| json!({})),
        Request::Label { id, label } => store.set_label(&id, &label).map(|()| json!({})),
        Request::History { document, title } => {
            let (snapshots, by_id) = store.document_snapshots(&document, &title)?;
            let ids: BTreeSet<_> = snapshots.iter().map(|(_, version)| *version).collect();
            let mut names = HashMap::new();
            let mut files = HashMap::new();
            output.write_all(b"{\"versions\":{")?;
            for (index, id) in ids.into_iter().enumerate() {
                let text = store.version(id)?;
                let name = Hash::of(text.as_bytes()).to_string();
                let comma = if index == 0 { "" } else { "," };
                write!(output, "{comma}\"{name}\":{text}")?;
                names.insert(id, name);
                for file in store.files_in(&text)? {
                    files.insert(file.hash, describe_file(&file));
                }
            }
            output.write_all(b"}}")?;
            let snapshots: Vec<_> = (snapshots.iter())
                .map(|(snapshot, version)| json!([snapshot, names[version]]))
                .collect();
            let files: Vec<_> = files.into_values().collect();
            Ok(json!({"byId": by_id, "snapshots": snapshots, "files": files}))
        }
        Request::Import => {
            let name = import_next_backup(store, folder, skipped)?;
            store.release_memory()?;
            Ok(json!({"more": name.is_some()}))
        }
        Request::Copy => {
            if !store.is_empty()? {
                copy_database(store, folder)?;
                store.release_memory()?;
            }
            Ok(json!({}))
        }
        Request::Close => {
            let result = store.export_for_older(folder);
            // The database holds everything even when the copy fails.
            if let Some(Open { store, .. }) = open.take() {
                store.close()?;
            }
            result.map(|()| json!({}))
        }
    }
}

fn describe_file(file: &FileInfo) -> Value {
    json!([
        file.hash.to_string(),
        file.size,
        file.media_type,
        file.width,
        file.height
    ])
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
        Event::Restored(copy, aside) => {
            json!({"event": "rebuilt", "source": {"from": "copy", "name": copy}, "aside": aside})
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
