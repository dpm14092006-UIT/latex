//! Where each line of `document.tex` was typeset. XeLaTeX records it with
//! `-synctex=1`; the page uses it to line a draft block up with the PDF.

use std::collections::BTreeMap;
use std::collections::btree_map;
use std::fmt::Write;
use std::io::{BufRead, BufReader, Read};
use std::path::Path;
use std::sync::{Arc, LazyLock, Mutex};

use bytes::Bytes;
use flate2::read::MultiGzDecoder;
use sha2::{Digest, Sha256};

use crate::recent::Recent;

const MAX_SYNCTEX_BYTES: u64 = 128 << 20;
const MAX_LINE_BYTES: u64 = 1 << 20;
const MAX_POSITIONS: usize = 60_000;
const MAX_RECORDS_PER_PAGE: usize = 200_000;
pub const MAX_ENTRIES: usize = 32;
pub const MAX_BYTES: usize = 32 << 20;
/// 24 PDF points in TeX's scaled points: how far a running head or a page
/// number stands from the text.
const FURNITURE_GAP: f64 = 1_578_762.24;
/// One inch in scaled points, TeX's page origin.
const PAGE_ORIGIN: f64 = 4_736_286.0;

/// How well a record tells where a line was typeset, best first.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
enum Rank {
    Text,
    Box,
    Furniture,
}

#[derive(Clone, Copy, Debug)]
struct Place {
    page: i64,
    y: f64,
    rank: Rank,
}

struct Record {
    line: u32,
    y: f64,
    rank: Rank,
}

/// A source line, its page, and its baseline from the top in PDF points.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Position {
    pub line: u32,
    pub page: i64,
    pub y: f64,
}

/// Reads as much as is intact; a damaged file only gives fewer positions.
pub fn parse(reader: impl Read, source: &str) -> Vec<Position> {
    let mut reader = BufReader::with_capacity(64 << 10, reader.take(MAX_SYNCTEX_BYTES));
    let mut found = BTreeMap::new();
    let mut records = Vec::new(); // of the current page
    let mut tag: Option<Vec<u8>> = None;
    let (mut page, mut y) = (0, 0.0);
    let (mut unit, mut offset) = (1.0, PAGE_ORIGIN);
    let mut buffer = Vec::new();
    loop {
        buffer.clear();
        let ended = reader
            .by_ref()
            .take(MAX_LINE_BYTES)
            .read_until(b'\n', &mut buffer)
            .is_err();
        let mut line = &buffer[..];
        match line.strip_suffix(b"\n") {
            Some(text) => line = text,
            None if line.len() as u64 == MAX_LINE_BYTES => break,
            None => {}
        }
        line = line.strip_suffix(b"\r").unwrap_or(line);
        match line {
            [] => {}
            [b'I', ..] if tag.is_none() => tag = input(line, source),
            [b'I', ..] => {}
            // The data broke off, so this may be the first half of a number.
            [b'U' | b'Y', ..] if ended => {}
            [b'{', number @ ..] => page = number_in(number).unwrap_or(0),
            [b'}', ..] => {
                finish_page(&mut found, &mut records, page, unit);
                page = 0;
            }
            _ => {
                if let Some(value) = line.strip_prefix(b"Unit:") {
                    unit = number_in(value)
                        .filter(|value: &f64| value.is_finite() && *value > 0.0)
                        .unwrap_or(unit);
                } else if let Some(value) = line.strip_prefix(b"Y Offset:") {
                    offset = number_in(value)
                        .filter(|value: &f64| value.is_finite())
                        .unwrap_or(offset);
                } else if page != 0
                    && let Some(fields) = Fields::read(line)
                {
                    // Records of every file set the height "=" repeats.
                    y = fields.y.unwrap_or(y);
                    if records.len() < MAX_RECORDS_PER_PAGE
                        && tag.as_deref() == Some(fields.tag)
                        && let Some(line) = fields.line
                    {
                        let rank = fields.rank;
                        records.push(Record { line, y, rank });
                    }
                }
            }
        }
        if ended || buffer.last() != Some(&b'\n') {
            break;
        }
    }
    found
        .into_iter()
        .map(|(line, place)| {
            let points = (place.y * unit + offset) / 65536.0 / 72.27 * 72.0;
            Position {
                line,
                page: place.page,
                y: (points * 10.0).round() / 10.0,
            }
        })
        .filter(|position| position.y.is_finite())
        .collect()
}

/// `Input:<tag>:<path>`, when the path names the source.
fn input(line: &[u8], source: &str) -> Option<Vec<u8>> {
    let (tag, path) = digits(line.strip_prefix(b"Input:")?)?;
    let path = path.strip_prefix(b":")?;
    // SyncTeX writes the separators of the system it ran on.
    let name = path.rsplit(|byte| matches!(byte, b'/' | b'\\')).next()?;
    (name == source.as_bytes()).then(|| tag.to_vec())
}

struct Fields<'a> {
    tag: &'a [u8],
    /// `None` for a number no source line has.
    line: Option<u32>,
    /// `None` when the record repeats the height of the one before.
    y: Option<f64>,
    rank: Rank,
}

impl<'a> Fields<'a> {
    /// `<kind><tag>,<line>[,<column>]:<x>,<y or =>…`
    fn read(line: &'a [u8]) -> Option<Self> {
        let (kind, rest) = line.split_first()?;
        // A paragraph's boxes carry the line where it ends; the glue and
        // kerns inside carry the line they were typed on, so prefer those.
        let rank = match kind {
            b'[' | b'(' | b'v' | b'h' => Rank::Box,
            b'x' | b'k' | b'g' | b'$' => Rank::Text,
            _ => return None,
        };
        let (tag, rest) = digits(rest)?;
        let (line, mut rest) = digits(rest.strip_prefix(b",")?)?;
        if let Some(column) = rest.strip_prefix(b",") {
            rest = integer(column)?.1;
        }
        let (_, rest) = integer(rest.strip_prefix(b":")?)?;
        let rest = rest.strip_prefix(b",")?;
        let y = match rest.first() {
            Some(b'=') => None,
            _ => Some(number_in::<i64>(integer(rest)?.0)? as f64),
        };
        let line = number_in(line).filter(|line| *line > 0);
        Some(Self { tag, line, y, rank })
    }
}

fn digits(text: &[u8]) -> Option<(&[u8], &[u8])> {
    let end = text.iter().position(|byte| !byte.is_ascii_digit());
    let end = end.unwrap_or(text.len());
    (end > 0).then(|| text.split_at(end))
}

fn integer(text: &[u8]) -> Option<(&[u8], &[u8])> {
    let sign = usize::from(text.first() == Some(&b'-'));
    let (number, _) = digits(&text[sign..])?;
    Some(text.split_at(sign + number.len()))
}

fn number_in<T: std::str::FromStr>(text: &[u8]) -> Option<T> {
    std::str::from_utf8(text).ok()?.parse().ok()
}

fn finish_page(found: &mut BTreeMap<u32, Place>, records: &mut Vec<Record>, page: i64, unit: f64) {
    mark_furniture(records, unit);
    for Record { line, y, rank } in records.drain(..) {
        let full = found.len() >= MAX_POSITIONS;
        let place = Place { page, y, rank };
        match found.entry(line) {
            btree_map::Entry::Vacant(entry) if !full => _ = entry.insert(place),
            btree_map::Entry::Vacant(_) => {}
            btree_map::Entry::Occupied(mut entry) => {
                let old = entry.get();
                if rank < old.rank || (rank == old.rank && old.page == page && y < old.y) {
                    entry.insert(place);
                }
            }
        }
    }
}

/// Finds the running head and the page number. TeX sets them while it reads
/// some later line, so they carry a line that is not theirs. They stand apart
/// from the text at the top or bottom of the page.
fn mark_furniture(records: &mut [Record], unit: f64) {
    let text = |record: &&mut Record| record.rank == Rank::Text;
    // The two smallest and the two largest heights that differ.
    let (mut top, mut second) = (f64::INFINITY, f64::INFINITY);
    let (mut bottom, mut before) = (f64::NEG_INFINITY, f64::NEG_INFINITY);
    for Record { y, .. } in records.iter_mut().filter(text) {
        if *y < top {
            (top, second) = (*y, top);
        } else if *y > top && *y < second {
            second = *y;
        }
        if *y > bottom {
            (bottom, before) = (*y, bottom);
        } else if *y < bottom && *y > before {
            before = *y;
        }
    }
    if second >= bottom {
        return; // fewer than three lines
    }
    let gap = FURNITURE_GAP / unit;
    let head = second - top >= gap;
    let foot = bottom - before >= gap;
    for record in records.iter_mut().filter(text) {
        if (head && record.y == top) || (foot && record.y == bottom) {
            record.rank = Rank::Furniture;
        }
    }
}

/// The compressed SyncTeX data of a compile. Reading it can take longer than
/// the rest of the work after typesetting, so that waits until the page asks.
/// A PDF without positions is still a valid PDF.
pub fn recorded(directory: &Path) -> Option<Vec<u8>> {
    let path = directory.join("document.synctex.gz");
    let size = std::fs::metadata(&path).ok()?.len();
    if size > MAX_BYTES as u64 {
        return None;
    }
    std::fs::read(path).ok()
}

/// The answer for the page, or `None` without any position.
pub fn to_json(compressed: &[u8]) -> Option<Bytes> {
    let positions = parse(MultiGzDecoder::new(compressed), "document.tex");
    if positions.is_empty() {
        return None;
    }
    let mut text = String::with_capacity(12 + positions.len() * 20);
    text.push_str("{\"lines\":");
    let mut separator = '[';
    for Position { line, page, y } in positions {
        let _ = write!(text, "{separator}[{line},{page},{y}]");
        separator = ',';
    }
    text.push_str("]}");
    Some(text.into())
}

/// The digest of a PDF names its positions, so every cached or shared copy
/// finds them.
pub fn digest(pdf: &[u8]) -> String {
    let mut text = String::with_capacity(64);
    for byte in Sha256::digest(pdf) {
        let _ = write!(text, "{byte:02x}");
    }
    text
}

/// Read once, when first asked for; the compressed data is dropped then.
type Decoded = LazyLock<Option<Bytes>, Box<dyn FnOnce() -> Option<Bytes> + Send>>;

/// SyncTeX data of recent PDFs.
#[derive(Clone)]
pub struct Positions(Arc<Mutex<Recent<String, Arc<Decoded>>>>);

impl Default for Positions {
    fn default() -> Self {
        Self(Arc::new(Mutex::new(Recent::new(MAX_ENTRIES, MAX_BYTES))))
    }
}

impl Positions {
    pub fn put(&self, digest: String, compressed: Vec<u8>) {
        if compressed.is_empty() {
            return;
        }
        let size = compressed.len();
        let decoded: Decoded = LazyLock::new(Box::new(move || to_json(&compressed)));
        let decoded = Arc::new(decoded);
        self.0.lock().unwrap().put(digest, decoded, size);
    }

    /// May read a large file, so it must not run where requests are answered.
    pub fn get(&self, digest: &str) -> Option<Bytes> {
        // The lock is free again before the data is read.
        let decoded = self.0.lock().unwrap().get(digest)?;
        (**decoded).clone()
    }

    /// How many PDFs there are, and the size of their compressed data.
    pub fn stats(&self) -> (usize, usize) {
        let recent = self.0.lock().unwrap();
        (recent.len(), recent.bytes())
    }
}

#[cfg(test)]
#[path = "positions_tests.rs"]
mod tests;
