//! Takes pictures out of the JSON and puts them back.
//!
//! Most of a workspace file is base64. This works on the bytes as they stream
//! by, so memory holds one picture at a time instead of the whole file, and
//! everything else keeps its exact spelling.

use std::collections::HashSet;
use std::io::{BufRead, Write};

use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use base64::write::EncoderWriter;
use rusqlite::Connection;

use crate::blob::{self, Hash};
use crate::error::{Result, StoreError};

const PICTURE: &str = "picture:";
const FILE: &str = "file:";

/// The two JSON fields whose value may be a file.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Field {
    /// `"src"` of a picture: `data:image/png;base64,…`.
    Src,
    /// `"data"` of an attached file: base64 alone.
    Data,
}

impl Field {
    fn prefix(self) -> &'static str {
        match self {
            Self::Src => PICTURE,
            Self::Data => FILE,
        }
    }

    fn reference(self, value: &[u8]) -> Option<Hash> {
        Hash::parse(value.strip_prefix(self.prefix().as_bytes())?)
    }
}

/// Copies JSON without the spaces between its parts. `convert` sees the raw
/// value of every `src` and `data` string and answers whether it wrote a
/// replacement.
fn rewrite<W: Write>(
    mut input: impl BufRead,
    output: &mut W,
    mut convert: impl FnMut(Field, &[u8], &mut W) -> Result<bool>,
) -> Result<()> {
    let mut text = Vec::new();
    let mut plain = Vec::new();
    let mut field = None;
    let mut last = b',';
    let mut space = false;
    loop {
        // Between strings.
        let chunk = input.fill_buf()?;
        if chunk.is_empty() {
            return Ok(());
        }
        let quote = memchr::memchr(b'"', chunk);
        let outside = &chunk[..quote.unwrap_or(chunk.len())];
        plain.clear();
        for &byte in outside {
            match byte {
                b' ' | b'\t' | b'\r' | b'\n' => {
                    space = true;
                    continue;
                }
                b':' => {
                    field = match text.as_slice() {
                        b"src" => Some(Field::Src),
                        b"data" => Some(Field::Data),
                        _ => None,
                    }
                }
                _ => field = None,
            }
            // "1 2" is damaged and must not turn into 12.
            if space && !b"{}[]:,".contains(&last) && !b"{}[]:,".contains(&byte) {
                plain.push(b' ');
            }
            plain.push(byte);
            (last, space) = (byte, false);
        }
        output.write_all(&plain)?;
        let used = outside.len() + usize::from(quote.is_some());
        input.consume(used);
        if quote.is_none() {
            continue;
        }

        (last, space) = (b'"', false);
        text.clear();
        read_string(&mut input, &mut text)?;
        let converted = match field.take() {
            Some(field) => convert(field, &text, output)?,
            None => false,
        };
        if !converted {
            output.write_all(b"\"")?;
            output.write_all(&text)?;
            output.write_all(b"\"")?;
        }
    }
}

/// Reads up to the closing quote, which is consumed but not kept.
fn read_string(input: &mut impl BufRead, text: &mut Vec<u8>) -> Result<()> {
    let mut escaped = false;
    loop {
        let chunk = input.fill_buf()?;
        if chunk.is_empty() {
            return Err(StoreError::Damaged("tệp bị cắt giữa một chuỗi".into()));
        }
        if escaped {
            text.push(chunk[0]);
            input.consume(1);
            escaped = false;
            continue;
        }
        let Some(end) = memchr::memchr2(b'"', b'\\', chunk) else {
            text.extend_from_slice(chunk);
            let length = chunk.len();
            input.consume(length);
            continue;
        };
        text.extend_from_slice(&chunk[..end]);
        escaped = chunk[end] == b'\\';
        if escaped {
            text.push(b'\\');
        }
        input.consume(end + 1);
        if !escaped {
            return Ok(());
        }
    }
}

/// Stores each picture and attached file, and leaves its hash in the text. A
/// value that would not come back exactly the same stays as it is.
pub fn extract(db: &Connection, input: impl BufRead, now: i64) -> Result<Vec<u8>> {
    let mut light = Vec::new();
    let mut bytes = Vec::new();
    rewrite(input, &mut light, |field, value, output| {
        let hash = put(db, field, value, &mut bytes, now)?;
        if let Some(hash) = hash {
            write!(output, "\"{}{hash}\"", field.prefix())?;
        }
        Ok(hash.is_some())
    })?;
    Ok(light)
}

/// Like [`extract`], for a page that already names some pictures by hash. Also
/// answers which hash each value that came with its bytes now has, in order. A
/// name nobody knows is refused, unless the page has nothing better to send.
pub fn receive(
    db: &Connection,
    input: impl BufRead,
    whole: bool,
    now: i64,
) -> Result<(Vec<u8>, Vec<Option<Hash>>)> {
    let mut light = Vec::new();
    let mut bytes = Vec::new();
    let mut stored = Vec::new();
    rewrite(input, &mut light, |field, value, output| {
        if let Some(hash) = field.reference(value) {
            if !whole && !blob::exists(db, hash)? {
                return Err(StoreError::Incomplete(format!("tệp {hash}")));
            }
            return Ok(false);
        }
        let hash = put(db, field, value, &mut bytes, now)?;
        stored.push(hash);
        if let Some(hash) = hash {
            write!(output, "\"{}{hash}\"", field.prefix())?;
        }
        Ok(hash.is_some())
    })?;
    Ok((light, stored))
}

fn put(
    db: &Connection,
    field: Field,
    value: &[u8],
    bytes: &mut Vec<u8>,
    now: i64,
) -> Result<Option<Hash>> {
    let (declared, encoded) = match field {
        Field::Data => (None, value),
        Field::Src => match split_data_address(value) {
            Some((media, encoded)) => (Some(media), encoded),
            None => return Ok(None),
        },
    };
    bytes.clear();
    // STANDARD accepts only the one canonical spelling, so it can be rebuilt.
    if STANDARD.decode_vec(encoded, bytes).is_err()
        || declared.is_some_and(|media| media != blob::media_type(bytes).as_bytes())
    {
        return Ok(None);
    }
    blob::put(db, bytes, now).map(Some)
}

/// Adds every hash that `text` names, wherever it stands.
pub fn references(text: &[u8], found: &mut HashSet<Hash>) {
    for name in [PICTURE, FILE] {
        for at in memchr::memmem::find_iter(text, name) {
            let start = at + name.len();
            found.extend(text.get(start..start + 64).and_then(Hash::parse));
        }
    }
}

/// The text without any picture or file, for a look at the rest.
pub fn skim(input: impl BufRead) -> Result<Vec<u8>> {
    let mut light = Vec::new();
    rewrite(input, &mut light, |_, _, output| {
        output.write_all(b"\"\"")?;
        Ok(true)
    })?;
    Ok(light)
}

fn split_data_address(value: &[u8]) -> Option<(&[u8], &[u8])> {
    let rest = value.strip_prefix(b"data:")?;
    let comma = memchr::memchr(b',', rest)?;
    Some((rest[..comma].strip_suffix(b";base64")?, &rest[comma + 1..]))
}

/// The reverse of [`extract`]. A lost file keeps its name, so that the rest can
/// still be read.
pub fn restore(db: &Connection, light: &[u8], output: &mut impl Write) -> Result<()> {
    rewrite(light, output, |field, value, output| {
        let Some(hash) = field.reference(value) else {
            return Ok(false);
        };
        let Some(media) = blob::stored_media_type(db, hash)? else {
            return Ok(false);
        };
        output.write_all(b"\"")?;
        if field == Field::Src {
            write!(output, "data:{media};base64,")?;
        }
        let mut encoder = EncoderWriter::new(&mut *output, &STANDARD);
        blob::copy(db, hash, &mut encoder)?;
        encoder.finish()?;
        drop(encoder);
        output.write_all(b"\"")?;
        Ok(true)
    })
}

/// The hash in a `"file:…"` value, given the raw JSON string.
pub fn file_hash(raw: &str) -> Option<Hash> {
    let value = raw.strip_prefix('"')?.strip_suffix('"')?;
    Hash::parse(value.strip_prefix(FILE)?.as_bytes())
}

pub fn file_value(hash: Hash) -> String {
    format!("\"file:{hash}\"")
}
