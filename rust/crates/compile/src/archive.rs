//! Reads ZIP archives, accepting and refusing the same ones as Go's
//! `archive/zip`. The `zip` crate keeps one entry per name, so it cannot tell
//! that an archive has two files of the same name.

use flate2::{Crc, Decompress, FlushDecompress, Status};

const END: &[u8] = b"PK\x05\x06";
const END_LENGTH: usize = 22;
const HEADER: usize = 46;

pub struct Entry {
    pub name: Vec<u8>,
    /// Unpacked, according to the archive.
    pub size: u64,
    flags: u16,
    method: u16,
    crc: u32,
    packed: u64,
    offset: i64,
    creator: u8,
    attributes: u32,
}

/// Why an entry could not be read.
#[derive(Debug, PartialEq, Eq)]
pub enum Error {
    /// It is not where the archive says, or packed in an unknown way.
    Unreadable,
    Damaged,
    /// Told to stop by `proceed`.
    Stopped,
}

impl Entry {
    pub fn is_encrypted(&self) -> bool {
        self.flags & 1 != 0
    }

    pub fn is_link(&self) -> bool {
        self.unix_mode() & 0xf000 == 0xa000
    }

    pub fn is_directory(&self) -> bool {
        let dos = matches!(self.creator, 0 | 11 | 14) && self.attributes & 0x10 != 0;
        self.name.ends_with(b"/") || dos || self.unix_mode() & 0xf000 == 0x4000
    }

    /// Unix and macOS store it, others do not.
    fn unix_mode(&self) -> u32 {
        match self.creator {
            3 | 19 => self.attributes >> 16,
            _ => 0,
        }
    }

    /// Unpacks the entry and passes it on in pieces. All of it has to be there
    /// and match its size and checksum.
    pub fn read(
        &self,
        archive: &[u8],
        proceed: impl Fn() -> bool,
        mut piece: impl FnMut(&[u8]),
    ) -> Result<(), Error> {
        let start = usize::try_from(self.offset).map_err(|_| Error::Unreadable)?;
        let header = archive.get(start..).ok_or(Error::Unreadable)?;
        if header.len() < 30 || !header.starts_with(b"PK\x03\x04") || !matches!(self.method, 0 | 8)
        {
            return Err(Error::Unreadable);
        }
        let skip = 30 + usize::from(u16_at(header, 26)) + usize::from(u16_at(header, 28));
        let rest = header.get(skip..).ok_or(Error::Damaged)?;
        let packed = usize::try_from(self.packed).unwrap_or(usize::MAX);
        let (body, after) = rest.split_at(packed.min(rest.len()));

        let mut crc = Crc::new();
        let mut size = 0;
        let mut take = |data: &[u8]| {
            size += data.len() as u64;
            if size > self.size {
                return Err(Error::Damaged);
            }
            crc.update(data);
            piece(data);
            if proceed() {
                Ok(())
            } else {
                Err(Error::Stopped)
            }
        };
        match self.method {
            0 => body.chunks(1 << 16).try_for_each(&mut take)?,
            _ => {
                let mut unpacker = Decompress::new(false);
                let mut buffer = vec![0; 1 << 16];
                loop {
                    let (read, written) = (unpacker.total_in(), unpacker.total_out());
                    let input = &body[read as usize..];
                    let status = unpacker
                        .decompress(input, &mut buffer, FlushDecompress::None)
                        .map_err(|_| Error::Damaged)?;
                    let new = (unpacker.total_out() - written) as usize;
                    take(&buffer[..new])?;
                    if status == Status::StreamEnd {
                        break;
                    }
                    if new == 0 && unpacker.total_in() == read {
                        return Err(Error::Damaged);
                    }
                }
            }
        }
        let checksum = if self.flags & 8 != 0 {
            // It is repeated after the data, with or without a signature.
            let after = after.strip_prefix(b"PK\x07\x08").unwrap_or(after);
            after.len() >= 8 && u32_at(after, 0) == self.crc && crc.sum() == self.crc
        } else {
            self.crc == 0 || crc.sum() == self.crc
        };
        if size == self.size && checksum {
            Ok(())
        } else {
            Err(Error::Damaged)
        }
    }
}

/// What the archive contains, or None when it is not a ZIP archive.
pub fn entries(archive: &[u8]) -> Option<Vec<Entry>> {
    let tail = archive.len().saturating_sub(65 << 10);
    // The last signature that has room for the record after it.
    let room = archive.len().checked_sub(END_LENGTH - END.len())?;
    let end = tail + memchr::memmem::rfind(archive.get(tail..room)?, END)?;
    listed(archive, end)
}

fn listed(archive: &[u8], end: usize) -> Option<Vec<Entry>> {
    let record = &archive[end..];
    if usize::from(u16_at(record, 20)) + END_LENGTH > record.len() {
        return None;
    }
    let mut end = end as u64;
    let mut count = u64::from(u16_at(record, 10));
    let mut size = u64::from(u32_at(record, 12));
    let mut start = u64::from(u32_at(record, 16));
    if (count == 0xffff || size == 0xffff || start == 0xffff_ffff)
        && let Some(found) = zip64_end(archive, end as usize)?
    {
        end = found;
        let record = archive.get(usize::try_from(end).ok()?..)?;
        if record.len() < 56 || !record.starts_with(b"PK\x06\x06") {
            return None;
        }
        count = u64_at(record, 32);
        size = u64_at(record, 40);
        start = u64_at(record, 48);
    }
    let (size, start) = (i64::try_from(size).ok()?, i64::try_from(start).ok()?);
    // Other data may come before the archive.
    let directory = (end as i64).checked_sub(size)?;
    let mut base = directory.checked_sub(start)?;
    if !(0..archive.len() as i64).contains(&directory) {
        return None;
    }
    let from = |position: i64| archive.get(usize::try_from(position).ok()?..);
    if base > 0 && from(start).is_some_and(|rest| matches!(entry(rest), Header::Entry(..))) {
        base = 0;
    }

    let mut rest = from(base + start)?;
    let mut entries = Vec::new();
    loop {
        match entry(rest) {
            Header::Entry(mut found, length) => {
                found.offset = found.offset.wrapping_add(base);
                entries.push(found);
                rest = &rest[length..];
            }
            Header::Other => break,
            Header::Ended => return None,
        }
    }
    (entries.len() as u16 == count as u16).then_some(entries)
}

/// Where the ZIP64 record is, if there is one.
fn zip64_end(archive: &[u8], end: usize) -> Option<Option<u64>> {
    let Some(start) = end.checked_sub(20) else {
        return Some(None);
    };
    let locator = &archive[start..];
    if !locator.starts_with(b"PK\x06\x07") || u32_at(locator, 4) != 0 || u32_at(locator, 16) != 1 {
        return Some(None);
    }
    let position = u64_at(locator, 8);
    // Go takes a negative position for "none".
    Some(i64::try_from(position).is_ok().then_some(position))
}

enum Header {
    Entry(Entry, usize),
    Other,
    /// The archive ends where an entry or its name should begin.
    Ended,
}

fn entry(from: &[u8]) -> Header {
    if from.is_empty() {
        return Header::Ended;
    }
    if from.len() < HEADER || !from.starts_with(b"PK\x01\x02") {
        return Header::Other;
    }
    let name = usize::from(u16_at(from, 28));
    let extra = usize::from(u16_at(from, 30));
    let length = HEADER + name + extra + usize::from(u16_at(from, 32));
    if from.len() < length {
        return if from.len() == HEADER {
            Header::Ended
        } else {
            Header::Other
        };
    }
    let mut packed = u64::from(u32_at(from, 20));
    let mut size = u64::from(u32_at(from, 24));
    let mut offset = i64::from(u32_at(from, 42));
    let too_large = u64::from(u32::MAX);
    let mut missing = [
        size == too_large,
        packed == too_large,
        offset == too_large as i64,
    ];
    let mut fields = &from[HEADER + name..HEADER + name + extra];
    while fields.len() >= 4 {
        let (tag, length) = (u16_at(fields, 0), usize::from(u16_at(fields, 2)));
        let Some(mut field) = fields.get(4..4 + length) else {
            break;
        };
        fields = &fields[4 + length..];
        if tag != 1 {
            continue;
        }
        for (index, missing) in missing.iter_mut().enumerate() {
            if !std::mem::take(missing) {
                continue;
            }
            if field.len() < 8 {
                return Header::Other;
            }
            let value = u64_at(field, 0);
            field = &field[8..];
            match index {
                0 => size = value,
                1 => packed = value,
                _ => offset = value as i64,
            }
        }
    }
    if missing[1] || missing[2] {
        return Header::Other;
    }
    let found = Entry {
        name: from[HEADER..HEADER + name].to_vec(),
        size,
        flags: u16_at(from, 8),
        method: u16_at(from, 10),
        crc: u32_at(from, 16),
        packed,
        offset,
        creator: from[5],
        attributes: u32_at(from, 38),
    };
    Header::Entry(found, length)
}

fn u16_at(data: &[u8], at: usize) -> u16 {
    u16::from_le_bytes(data[at..at + 2].try_into().unwrap())
}

fn u32_at(data: &[u8], at: usize) -> u32 {
    u32::from_le_bytes(data[at..at + 4].try_into().unwrap())
}

fn u64_at(data: &[u8], at: usize) -> u64 {
    u64::from_le_bytes(data[at..at + 8].try_into().unwrap())
}
