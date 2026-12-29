use std::io::Write;

use flate2::{Compression, Crc, write::DeflateEncoder};
use serde_json::json;

use super::*;

const INVALID: Refused = Some("Gói Word không hợp lệ.");
const DAMAGED: Refused = Some("Kích thước hoặc dữ liệu gói Word không hợp lệ.");
const UNSAFE: Refused = Some("Gói Word có đường dẫn tệp không an toàn.");
const LINK: Refused = Some("Gói Word chứa tệp mã hóa hoặc liên kết không được hỗ trợ.");

struct File {
    name: Vec<u8>,
    data: Vec<u8>,
    method: u16,
    flags: u16,
    creator: u16,
    attributes: u32,
    /// The size to claim, when it is not the real one.
    size: Option<u32>,
}

fn file(name: &str, data: &[u8]) -> File {
    File {
        name: name.into(),
        data: data.into(),
        method: 8,
        flags: 0,
        creator: 20,
        attributes: 0,
        size: None,
    }
}

fn zip(files: &[File]) -> Vec<u8> {
    let (mut archive, mut directory) = (Vec::new(), Vec::new());
    for file in files {
        let mut crc = Crc::new();
        crc.update(&file.data);
        let body = if file.method == 8 {
            let mut packer = DeflateEncoder::new(Vec::new(), Compression::fast());
            packer.write_all(&file.data).unwrap();
            packer.finish().unwrap()
        } else {
            file.data.clone()
        };
        let mut common = Vec::new();
        for value in [20, file.flags, file.method, 0, 0] {
            common.extend(value.to_le_bytes());
        }
        let size = file.size.unwrap_or(file.data.len() as u32);
        for value in [crc.sum(), body.len() as u32, size] {
            common.extend(value.to_le_bytes());
        }
        common.extend((file.name.len() as u16).to_le_bytes());
        common.extend([0, 0]);

        directory.extend(b"PK\x01\x02");
        directory.extend(file.creator.to_le_bytes());
        directory.extend(&common);
        directory.extend([0; 6]);
        directory.extend(file.attributes.to_le_bytes());
        directory.extend((archive.len() as u32).to_le_bytes());
        directory.extend(&file.name);

        archive.extend(b"PK\x03\x04");
        archive.extend(&common);
        archive.extend(&file.name);
        archive.extend(&body);
        if file.flags & 8 != 0 {
            archive.extend(b"PK\x07\x08");
            archive.extend(crc.sum().to_le_bytes());
            archive.extend([0; 8]);
        }
    }
    let start = archive.len() as u32;
    archive.extend(&directory);
    archive.extend(b"PK\x05\x06\0\0\0\0");
    let count = (files.len() as u16).to_le_bytes();
    archive.extend(count);
    archive.extend(count);
    archive.extend((directory.len() as u32).to_le_bytes());
    archive.extend(start.to_le_bytes());
    archive.extend([0, 0]);
    archive
}

fn check(archive: &[u8]) -> Result<usize, Refused> {
    validate(archive, || true).map(|entries| entries.len())
}

fn check_file(file: File) -> Result<usize, Refused> {
    check(&zip(&[file]))
}

#[test]
fn accepts_ordinary_archives() {
    let stored = File {
        method: 0,
        ..file("b/ế.xml", b"stored")
    };
    let described = File {
        flags: 8,
        ..file("c", b"described")
    };
    let folder = File {
        method: 0,
        ..file("d/", b"")
    };
    let archive = zip(&[file("a.xml", &[b'x'; 200_000]), stored, described, folder]);
    assert_eq!(check(&archive), Ok(4));
    // Something before the archive or a comment after it does no harm.
    assert_eq!(check(&[b"start".as_slice(), &archive].concat()), Ok(4));
    let mut commented = archive.clone();
    let end = commented.len();
    commented[end - 2] = 7;
    commented.extend(b"comment");
    assert_eq!(check(&commented), Ok(4));
    commented.pop();
    assert_eq!(check(&commented), Err(INVALID));
    let entries = validate(&archive, || true).unwrap();
    let mut text = Vec::new();
    entries[2]
        .read(&archive, || true, |piece| text.extend_from_slice(piece))
        .unwrap();
    assert_eq!(text, b"described");
}

#[test]
fn refuses_what_is_no_archive_or_cut_off() {
    for data in [
        &b""[..],
        b"PK",
        b"PK\x05\x06",
        b"not a ZIP archive at all, just text",
    ] {
        assert_eq!(check(data), Err(INVALID));
    }
    let archive = zip(&[file("a", b"some text"), file("b", b"more text")]);
    for length in 0..archive.len() {
        assert_eq!(check(&archive[..length]), Err(INVALID), "{length}");
    }
    // Damage anywhere never panics, and damaged data is never accepted.
    let body = 30 + 1;
    for position in 0..archive.len() {
        for bit in 0..8 {
            let mut damaged = archive.clone();
            damaged[position] ^= 1 << bit;
            let result = check(&damaged);
            if position == body {
                assert_eq!(result, Err(DAMAGED));
            }
        }
    }
}

#[test]
fn refuses_unsafe_names() {
    for name in [
        "", "/a", "//a", "../a", "a/../b", "a/./b", "a//b", "a\\b", "C:a", "a\nb", "a\0", "a\t",
        "..", ".", "/", "a//",
    ] {
        assert_eq!(check_file(file(name, b"")), Err(UNSAFE), "{name:?}");
    }
    for name in ["a", "...", "a..b/.c", "thư mục/ảnh.png", "a b"] {
        assert_eq!(check_file(file(name, b"")), Ok(1), "{name:?}");
    }
    let twice = zip(&[file("word/Ế.xml", b"1"), file("WORD/ế.XML", b"2")]);
    assert_eq!(check(&twice), Err(Some("Gói Word có tên tệp trùng.")));
}

#[test]
fn refuses_encrypted_files_and_links() {
    assert_eq!(
        check_file(File {
            flags: 1,
            ..file("a", b"")
        }),
        Err(LINK)
    );
    let link = |creator: u16| File {
        creator: creator << 8,
        attributes: 0xa1ff_0000,
        ..file("a", b"/etc/passwd")
    };
    assert_eq!(check_file(link(3)), Err(LINK));
    assert_eq!(check_file(link(19)), Err(LINK));
    // On Windows the same bits mean nothing.
    assert_eq!(check_file(link(0)), Ok(1));
    assert_eq!(
        check_file(File {
            method: 12,
            ..file("a", b"x")
        }),
        Err(Some("Không đọc được gói Word."))
    );
}

#[test]
fn limits_files_and_sizes() {
    let many = |count: usize| {
        let files: Vec<_> = (0..count)
            .map(|index| file(&index.to_string(), b""))
            .collect();
        check(&zip(&files))
    };
    let count = Err(Some("Gói Word có quá nhiều tệp hoặc không hợp lệ."));
    assert_eq!(many(0), count);
    assert_eq!(many(300), Ok(300));
    assert_eq!(many(301), count);

    let size = Err(Some("Gói Word vượt quá dung lượng giải nén 64 MB."));
    let zeros = vec![0; 32 << 20];
    let half = |name: &str| file(name, &zeros);
    assert_eq!(check(&zip(&[half("a"), half("b")])), Ok(2));
    assert_eq!(check(&zip(&[half("a"), half("b"), file("c", b"x")])), size);
    // A wrong size in either direction, also for data stored as it is.
    for method in [0, 8] {
        for claimed in [0, 9, 11, 1 << 20] {
            let wrong = File {
                method,
                size: Some(claimed),
                ..file("a", b"ten bytes!")
            };
            assert_eq!(check_file(wrong), Err(DAMAGED), "{method} {claimed}");
        }
    }
    let huge = File {
        size: Some(u32::MAX),
        ..file("a", b"x")
    };
    assert_eq!(check_file(huge), size);
}

#[test]
fn refuses_an_entry_that_covers_the_end_record() {
    let mut archive = zip(&[file("a", b"x")]);
    let entry = archive.len() - 22 - 47;
    assert!(archive[entry..].starts_with(b"PK\x01\x02"));
    // Its comment is as long as the end record, so nothing follows it.
    archive[entry + 32] = 22;
    assert_eq!(check(&archive), Err(INVALID));
}

#[test]
fn stops_while_unpacking() {
    let archive = zip(&[file("a", &vec![0; 8 << 20])]);
    let pieces = std::cell::Cell::new(0);
    let proceed = || {
        pieces.set(pieces.get() + 1);
        pieces.get() < 5
    };
    assert_eq!(validate(&archive, proceed).err(), Some(None));
    assert_eq!(pieces.get(), 5);
}

fn scanned(xml: &str) -> Option<Metadata> {
    let archive = zip(&[
        file("other.xml", b"<a/>"),
        file("word/document.xml", xml.as_bytes()),
    ]);
    metadata(&archive, &entries_of(&archive))
}

fn entries_of(archive: &[u8]) -> Vec<Entry> {
    validate(archive, || true).unwrap()
}

#[test]
fn restores_labels_and_reports_page_breaks() {
    let long = "x".repeat(101);
    let xml = format!(
        r#"<?xml version="1.0"?><w:document xmlns:w="w"><w:body>
        <w:bookmarkStart w:id="0" w:name="sec:one"/>
        <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:bookmarkStart w:name="not a label"/></w:p>
        <w:p><w:pPr><w:pStyle w:val="Heading2"/></w:pPr><w:bookmarkStart w:name="old"/><w:bookmarkStart w:name="sec&#58;two"/><w:bookmarkStart w:name="{long}"/></w:p>
        <w:p><w:bookmarkStart w:name="plain"/><w:r><w:br w:type="page"/><w:br/><w:br w:type="page"/></w:r></w:p>
        <w:p><w:pPr><w:pStyle w:val="TableCaption"/></w:pPr><w:bookmarkStart w:name="tab:a"/></w:p><w:tbl/>
        </w:body></w:document>"#
    );
    let metadata = scanned(&xml).unwrap();
    assert_eq!(metadata.page_breaks, 2);
    let header = |label: &str| json!({"t": "Header", "c": [1, [label, [], []], []]});
    let table = |label: &str| json!({"t": "Table", "c": [[label, [], []], []]});
    let raw = json!({"t": "RawBlock", "c": ["openxml", PAGE_BREAK]});
    let mut ast = json!({"blocks": [
        header("a"), {"t": "Div", "c": [["", [], []], [header("b")]]}, header("c"), table(""), raw,
    ]});
    restore(&mut ast, &metadata);
    let expected = json!({
        "blocks": [
            header("sec:one"),
            {"t": "Div", "c": [["", [], []], [header("sec:two")]]},
            header("c"), table("tab:a"), raw,
        ],
        "_vietlatexWarnings": ["1 ngắt trang Word chưa được giữ khi nhập; hãy kiểm tra lại bố cục trang."],
    });
    assert_eq!(ast, expected);
    // Fewer or oddly shaped nodes are left alone.
    for mut odd in [
        json!({"blocks": []}),
        json!([{"t": "Header", "c": 1}, {"t": "Header"}]),
    ] {
        let before = odd.clone();
        let no_breaks = Metadata {
            page_breaks: 0,
            bookmarks: scanned(&xml).unwrap().bookmarks,
        };
        restore(&mut odd, &no_breaks);
        assert_eq!(odd, before);
    }
}

#[test]
fn ignores_documents_that_are_not_well_formed() {
    assert_eq!(scanned("<a><p/></a>"), Some(Metadata::default()));
    for xml in [
        "<a>",
        "<a></b>",
        "<a",
        "<a><p></a></p>",
        "<a b=\"&unknown;\" name='&unknown;'><bookmarkStart name='&x;'/></a>",
    ] {
        assert_eq!(scanned(xml), None, "{xml}");
    }
    let without = zip(&[file("a", b"")]);
    assert_eq!(metadata(&without, &entries_of(&without)), None);
    // Entities of a document are not expanded, so they cannot grow.
    let bomb =
        r#"<!DOCTYPE a [<!ENTITY x "xx"><!ENTITY y "&x;&x;">]><a><bookmarkStart name="&y;"/></a>"#;
    assert_eq!(scanned(bomb), None);
}

/// One stored file whose sizes and place are only in the ZIP64 records.
/// `extra` is what its extra field holds, `locator` changes the locator.
fn zip64(extra: &[u8], locator: impl Fn(&mut Vec<u8>)) -> Vec<u8> {
    let mut archive = zip(&[File {
        method: 0,
        ..file("a", b"data")
    }]);
    let end = archive.len() - 22;
    let start = 30 + 1 + 4;
    let mut directory = archive[start..end].to_vec();
    directory[20..28].fill(0xff);
    directory[42..46].fill(0xff);
    directory[30] = extra.len() as u8;
    directory.extend(extra);
    archive.truncate(start);
    archive.extend(&directory);
    let record = archive.len() as u64;
    archive.extend(b"PK\x06\x06");
    archive.extend([0; 28]);
    for value in [1, directory.len() as u64, start as u64] {
        archive.extend(value.to_le_bytes());
    }
    let mut place = b"PK\x06\x07\0\0\0\0".to_vec();
    place.extend(record.to_le_bytes());
    place.extend([1, 0, 0, 0]);
    locator(&mut place);
    archive.extend(place);
    archive.extend(b"PK\x05\x06\0\0\0\0");
    archive.extend([0xff; 12]);
    archive.extend([0, 0]);
    archive
}

#[test]
fn reads_zip64() {
    let sizes = [4_u64, 4, 0].map(u64::to_le_bytes).concat();
    let field = |tag: u8, data: &[u8]| [&[tag, 0, data.len() as u8, 0], data].concat();
    // Other fields come before it.
    let extra = [field(9, b"other"), field(1, &sizes)].concat();
    assert_eq!(check(&zip64(&extra, |_| {})), Ok(1));
    for extra in [
        vec![],
        field(9, &sizes),
        field(1, &sizes[..20]),
        extra[..12].to_vec(),
    ] {
        assert_eq!(check(&zip64(&extra, |_| {})), Err(INVALID), "{extra:?}");
    }
    let extra = field(1, &sizes);
    for (position, value) in [
        (0, 0),
        (4, 1),
        (8, 0),
        (9, 9),
        (15, 0xff),
        (15, 0x7f),
        (16, 2),
    ] {
        let archive = zip64(&extra, |locator| locator[position] = value);
        assert_eq!(check(&archive), Err(INVALID), "{position}");
    }
    let far = [4_u64, 4, 1 << 40].map(u64::to_le_bytes).concat();
    let unreadable = Err(Some("Không đọc được gói Word."));
    assert_eq!(check(&zip64(&field(1, &far), |_| {})), unreadable);
    let huge = [u64::MAX, 4, 0].map(u64::to_le_bytes).concat();
    let size = Err(Some("Gói Word vượt quá dung lượng giải nén 64 MB."));
    assert_eq!(check(&zip64(&field(1, &huge), |_| {})), size);
}
