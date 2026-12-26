//! Pictures and attached files, each stored once and named by its SHA-256.

use std::fmt;
use std::io::{Read, Write};

use rusqlite::{Connection, MAIN_DB, OptionalExtension};
use sha2::{Digest, Sha256};

use crate::error::{Result, StoreError};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub struct Hash(pub [u8; 32]);

impl Hash {
    pub fn of(bytes: &[u8]) -> Self {
        Self(Sha256::digest(bytes).into())
    }

    /// Lowercase only: any other spelling would not come back the same.
    pub fn parse(text: &[u8]) -> Option<Self> {
        if text.len() != 64 {
            return None;
        }
        let digit = |byte: u8| match byte {
            b'0'..=b'9' => Some(byte - b'0'),
            b'a'..=b'f' => Some(byte - b'a' + 10),
            _ => None,
        };
        let mut hash = [0; 32];
        for (target, pair) in hash.iter_mut().zip(text.as_chunks::<2>().0) {
            *target = digit(pair[0])? << 4 | digit(pair[1])?;
        }
        Some(Self(hash))
    }
}

impl fmt::Display for Hash {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        self.0
            .iter()
            .try_for_each(|byte| write!(formatter, "{byte:02x}"))
    }
}

/// What the bytes are, never what someone said they are. One picture attached
/// both to a page and as a file therefore still has one row.
pub fn media_type(bytes: &[u8]) -> &'static str {
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        "image/png"
    } else if bytes.starts_with(b"\xff\xd8\xff") {
        "image/jpeg"
    } else {
        "application/octet-stream"
    }
}

/// Width and height as shown, from the header, without decoding the picture.
fn dimensions(bytes: &[u8]) -> Option<(u32, u32)> {
    let short = |at: usize| {
        Some(u32::from(u16::from_be_bytes(
            bytes.get(at..at + 2)?.try_into().ok()?,
        )))
    };
    let mut turned = false;
    match media_type(bytes) {
        "image/png" => {
            let long =
                |at: usize| Some(u32::from_be_bytes(bytes.get(at..at + 4)?.try_into().ok()?));
            (bytes.get(12..16)? == b"IHDR").then_some((long(16)?, long(20)?))
        }
        "image/jpeg" => {
            let mut at = 2;
            loop {
                if *bytes.get(at)? != 0xff {
                    return None;
                }
                match *bytes.get(at + 1)? {
                    0xff => at += 1,
                    // A start-of-frame segment; C4, C8 and CC are other tables.
                    0xc0..=0xc3 | 0xc5..=0xc7 | 0xc9..=0xcb | 0xcd..=0xcf => {
                        let (width, height) = (short(at + 7)?, short(at + 5)?);
                        return Some(if turned {
                            (height, width)
                        } else {
                            (width, height)
                        });
                    }
                    0x01 | 0xd0..=0xd9 => at += 2,
                    marker => {
                        let end = at + 2 + short(at + 2)? as usize;
                        if marker == 0xe1 {
                            turned = bytes.get(at + 4..end).is_some_and(is_turned);
                        }
                        at = end;
                    }
                }
            }
        }
        _ => None,
    }
}

/// Whether an Exif segment says the camera was held on its side.
fn is_turned(segment: &[u8]) -> bool {
    let read = || {
        let tiff = segment.strip_prefix(b"Exif\0\0")?;
        let little = match tiff.get(..2)? {
            b"II" => true,
            b"MM" => false,
            _ => return None,
        };
        let number = |at: usize, length: usize| {
            let bytes = tiff.get(at..at.checked_add(length)?)?;
            let join = |sum: usize, byte: &u8| sum << 8 | usize::from(*byte);
            Some(if little {
                bytes.iter().rev().fold(0, join)
            } else {
                bytes.iter().fold(0, join)
            })
        };
        let list = number(4, 4)?;
        (0..number(list, 2)?).find_map(|index| {
            let entry = list + 2 + index * 12;
            (number(entry, 2)? == 0x0112).then(|| number(entry + 8, 2))?
        })
    };
    matches!(read(), Some(5..=8))
}

/// What a page has to know about a file it holds only by hash.
#[derive(Debug, PartialEq, Eq)]
pub struct FileInfo {
    pub hash: Hash,
    pub size: i64,
    pub media_type: String,
    pub width: Option<u32>,
    pub height: Option<u32>,
}

pub fn info(db: &Connection, hash: Hash) -> Result<Option<FileInfo>> {
    // length() of a blob comes from the row's header, not from its bytes.
    Ok(db
        .prepare_cached(
            "SELECT length(bytes), media_type, width, height FROM blob WHERE hash = ?1",
        )?
        .query_row([hash.0], |row| {
            Ok(FileInfo {
                hash,
                size: row.get(0)?,
                media_type: row.get(1)?,
                width: row.get(2)?,
                height: row.get(3)?,
            })
        })
        .optional()?)
}

pub fn exists(db: &Connection, hash: Hash) -> Result<bool> {
    Ok(db
        .prepare_cached("SELECT 1 FROM blob WHERE hash = ?1")?
        .exists([hash.0])?)
}

/// Stores the bytes unless they are already there.
pub fn put(db: &Connection, bytes: &[u8], now: i64) -> Result<Hash> {
    let hash = Hash::of(bytes);
    if !exists(db, hash)? {
        let size = dimensions(bytes);
        db.prepare_cached(
            "INSERT INTO blob (hash, media_type, width, height, created_at, bytes) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        )?
        .execute((hash.0, media_type(bytes), size.map(|it| it.0), size.map(|it| it.1), now, bytes))?;
    }
    Ok(hash)
}

fn missing(hash: Hash) -> StoreError {
    StoreError::Damaged(format!("thiếu tệp {hash}"))
}

pub fn stored_media_type(db: &Connection, hash: Hash) -> Result<Option<String>> {
    Ok(db
        .prepare_cached("SELECT media_type FROM blob WHERE hash = ?1")?
        .query_row([hash.0], |row| row.get(0))
        .optional()?)
}

/// Copies the bytes in small pieces, checking them against the hash.
pub fn copy(db: &Connection, hash: Hash, output: &mut impl Write) -> Result<()> {
    let id: i64 = db
        .prepare_cached("SELECT id FROM blob WHERE hash = ?1")?
        .query_row([hash.0], |row| row.get(0))
        .optional()?
        .ok_or_else(|| missing(hash))?;
    let mut bytes = db.blob_open(MAIN_DB, "blob", "bytes", id, true)?;
    let mut digest = Sha256::new();
    let mut piece = [0; 32 * 1024];
    loop {
        let length = bytes.read(&mut piece)?;
        if length == 0 {
            break;
        }
        digest.update(&piece[..length]);
        output.write_all(&piece[..length])?;
    }
    if digest.finalize().as_slice() != hash.0 {
        return Err(StoreError::Damaged(format!("tệp {hash} không khớp mã băm")));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_hash_survives_its_text_form() {
        let hash = Hash::of("ảnh".as_bytes());
        assert_eq!(Hash::parse(hash.to_string().as_bytes()), Some(hash));
        assert_eq!(
            Hash::parse(hash.to_string().to_uppercase().as_bytes()),
            None
        );
        assert_eq!(Hash::parse(b"abc"), None);
    }

    #[test]
    fn dimensions_come_from_the_header() {
        let mut png = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR".to_vec();
        png.extend([0, 0, 2, 0, 0, 0, 1, 0]);
        assert_eq!(dimensions(&png), Some((512, 256)));
        assert_eq!(dimensions(&png[..20]), None);
        // An APP0 segment of 4 bytes, then a baseline frame of 3 by 5.
        let jpeg = [
            0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 1, 0xff, 0xc0, 0, 11, 8, 0, 5, 0, 3,
        ];
        assert_eq!(dimensions(&jpeg), Some((3, 5)));
        // The same frame after an Exif segment with orientation 6.
        let mut turned = b"\xff\xd8\xff\xe1\0\x22Exif\0\0MM\0*\0\0\0\x08\0\x01".to_vec();
        turned.extend([1, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0]);
        turned.extend(&jpeg[8..]);
        assert_eq!(dimensions(&turned), Some((5, 3)));
        assert_eq!(dimensions(&[0xff, 0xd8, 0xff, 0xe0, 0, 0]), None);
        assert_eq!(dimensions(b"%PDF-1.7"), None);
    }
}
