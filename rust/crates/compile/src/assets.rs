//! The images and files sent along with a document: which are accepted, and
//! the digest that tells whether anything changed.

use std::collections::HashSet;

use base64::Engine;
use base64::prelude::BASE64_STANDARD;
use hyper::StatusCode;
use sha2::{Digest, Sha256};

use crate::error::ServiceError;
use crate::request::{CompileRequest, EncodedFile};
use crate::seeds::{Data, FileAsset, extension, hash_field};

const MAX_IMAGES: usize = 30;
const MAX_IMAGE: usize = 450 << 10;
const MAX_ALL_IMAGES: usize = 12 << 20;
const MAX_ASSETS: usize = 100;
pub const MAX_ASSET: usize = 10 << 20;
const MAX_ALL_ASSETS: usize = 24 << 20;
const ALLOWED: [&str; 12] = [
    "tex", "bib", "bst", "sty", "cls", "png", "jpg", "jpeg", "pdf", "eps", "csv", "txt",
];

/// Whether the sizes alone may already break a limit. Such a request is
/// validated first, instead of hashing data that cannot be compiled.
pub fn may_exceed_limits(request: &CompileRequest) -> bool {
    let exceeds = |files: &[EncodedFile], count: usize, one: usize, all: usize| {
        files.len() > count
            || files.iter().any(|file| file.data.len() > encoded(one))
            || files.iter().map(|file| file.data.len()).sum::<usize>() > encoded(all) + 4 * count
    };
    exceeds(&request.images, MAX_IMAGES, MAX_IMAGE, MAX_ALL_IMAGES)
        || exceeds(&request.assets, MAX_ASSETS, MAX_ASSET, MAX_ALL_ASSETS)
}

/// Every file of the request, decoded.
pub fn validate(request: &CompileRequest) -> Result<Vec<FileAsset>, ServiceError> {
    let mut files = validate_images(&request.images)?;
    let names: HashSet<_> = files.iter().map(|file| lower(&file.filename)).collect();
    let assets = validate_assets(&request.assets)?;
    if let Some(asset) = assets
        .iter()
        .find(|asset| names.contains(&lower(&asset.filename)))
    {
        return Err(bad(format!("Tài nguyên trùng tên ảnh: {}", asset.filename)));
    }
    files.extend(assets);
    Ok(files)
}

/// Decodes one image of a Word document, given how much the images before it
/// take up. `png` or `jpeg` is what it claims to be.
pub fn word_image(
    data: &str,
    kind: &str,
    count: &mut usize,
    total: &mut usize,
) -> Result<(), ServiceError> {
    if *count >= MAX_IMAGES || data.len() > encoded(MAX_IMAGE.min(MAX_ALL_IMAGES - *total)) {
        return Err(bad(image_limit_message("Ảnh Word")));
    }
    let data = decode(data)
        .filter(|data| (1..=MAX_IMAGE).contains(&data.len()))
        .ok_or_else(|| bad("Ảnh Word vượt giới hạn 450 KB hoặc không hợp lệ."))?;
    if !data.starts_with(magic(kind == "png")) {
        return Err(bad("Định dạng ảnh Word không khớp với dữ liệu."));
    }
    *count += 1;
    *total += data.len();
    if *total > MAX_ALL_IMAGES {
        return Err(bad(image_limit_message("Ảnh Word")));
    }
    Ok(())
}

fn magic(png: bool) -> &'static [u8] {
    if png {
        b"\x89PNG\r\n\x1a\n"
    } else {
        b"\xff\xd8\xff"
    }
}

pub fn validate_images(images: &[EncodedFile]) -> Result<Vec<FileAsset>, ServiceError> {
    if images.len() > MAX_IMAGES {
        return Err(bad(format!(
            "Danh sách hình ảnh không hợp lệ hoặc vượt quá {MAX_IMAGES} ảnh."
        )));
    }
    let mut seen = HashSet::new();
    let mut total = 0;
    let mut result = Vec::with_capacity(images.len());
    for file @ EncodedFile { filename, data, .. } in images {
        if !image_name(filename) || data.is_empty() || !seen.insert(filename) {
            return Err(bad("Tệp hình ảnh đính kèm không hợp lệ."));
        }
        if data.len() > encoded(MAX_IMAGE.min(MAX_ALL_IMAGES - total)) {
            return Err(large(image_limit_message("Ảnh")));
        }
        let data = open(file)
            .filter(|data| (1..=MAX_IMAGE).contains(&data.len()))
            .ok_or_else(|| large("Tệp hình ảnh rỗng hoặc vượt quá giới hạn 450 KB."))?;
        total += data.len();
        if total > MAX_ALL_IMAGES {
            return Err(large(format!(
                "Tổng dung lượng hình ảnh vượt quá {} MB.",
                MAX_ALL_IMAGES >> 20
            )));
        }
        if !data.head().starts_with(magic(filename.ends_with(".png"))) {
            return Err(bad(format!(
                "Định dạng của {filename} không khớp với dữ liệu ảnh."
            )));
        }
        let filename = filename.clone();
        result.push(FileAsset { filename, data });
    }
    Ok(result)
}

/// Names the image limits, for compiling and for importing Word documents.
pub fn image_limit_message(subject: &str) -> String {
    format!(
        "{subject} vượt giới hạn {MAX_IMAGES} ảnh, {} KB/tệp hoặc {} MB/tài liệu.",
        MAX_IMAGE >> 10,
        MAX_ALL_IMAGES >> 20
    )
}

pub fn validate_assets(assets: &[EncodedFile]) -> Result<Vec<FileAsset>, ServiceError> {
    if assets.len() > MAX_ASSETS {
        return Err(bad("Tối đa 100 tệp tài nguyên trong mỗi tài liệu."));
    }
    let too_large = || large("Tài nguyên vượt giới hạn 10 MB/tệp hoặc 24 MB/tài liệu.");
    let mut seen = HashSet::new();
    let mut total = 0;
    let mut result = Vec::with_capacity(assets.len());
    for file @ EncodedFile { filename, data, .. } in assets {
        if !safe_path(filename) || !seen.insert(lower(filename)) {
            return Err(bad(format!(
                "Đường dẫn tài nguyên không hợp lệ hoặc trùng: {filename}"
            )));
        }
        if data.len() > encoded(MAX_ASSET.min(MAX_ALL_ASSETS - total)) {
            return Err(too_large());
        }
        let data = open(file).ok_or_else(|| bad("Dữ liệu tài nguyên không hợp lệ."))?;
        total += data.len();
        if data.len() > MAX_ASSET || total > MAX_ALL_ASSETS {
            return Err(too_large());
        }
        let filename = filename.clone();
        result.push(FileAsset { filename, data });
    }
    Ok(result)
}

/// The digest of what a PDF is made from. It covers the encoded files, so a
/// cached PDF is found without decoding them; strict decoding makes sure that
/// the same data is always encoded the same way.
pub fn compile_key(request: &CompileRequest, today: &str) -> [u8; 32] {
    let mut hash = Sha256::new();
    let mut add = |value: &str| hash_field(&mut hash, value.as_bytes());
    add("vietlatex-compile-cache-v3");
    // \today is part of the PDF.
    add(today);
    add(&request.latex);
    for files in [&request.images, &request.assets] {
        add(&files.len().to_string());
        for file in files {
            add(&file.filename);
            add(&file.data);
        }
    }
    hash.finalize().into()
}

fn bad(message: impl Into<String>) -> ServiceError {
    ServiceError::new(StatusCode::BAD_REQUEST, message)
}

fn large(message: impl Into<String>) -> ServiceError {
    ServiceError::new(StatusCode::PAYLOAD_TOO_LARGE, message)
}

/// How long `size` bytes are in base64.
fn encoded(size: usize) -> usize {
    size.div_ceil(3) * 4
}

/// Accepts exactly one spelling of the data: padded, on one line, and without
/// stray bits at the end.
fn decode(data: &str) -> Option<Vec<u8>> {
    BASE64_STANDARD.decode(data).ok()
}

fn open(file: &EncodedFile) -> Option<Data> {
    match &file.stored {
        Some(stored) => Some(Data::Stored(stored.clone())),
        None => decode(&file.data).map(Data::Bytes),
    }
}

/// `image-<number>.png` or `.jpg`
fn image_name(name: &str) -> bool {
    name.strip_prefix("image-")
        .and_then(|name| {
            name.strip_suffix(".png")
                .or_else(|| name.strip_suffix(".jpg"))
        })
        .is_some_and(|number| !number.is_empty() && number.bytes().all(|b| b.is_ascii_digit()))
}

/// Paths that stay within the work directory on Windows and macOS, and name
/// neither a device nor a file the compile itself writes.
pub fn safe_path(path: &str) -> bool {
    let forbidden = |character: char| character < ' ' || r#"\:<>"|?*"#.contains(character);
    if path.len() > 200 || path.contains(forbidden) {
        return false;
    }
    let safe = |part: &str| {
        // "DOCUME~1.TEX" is a short name on Windows, which can stand for
        // another file such as document.tex.
        let short = part
            .as_bytes()
            .windows(2)
            .any(|pair| pair[0] == b'~' && pair[1].is_ascii_digit());
        !part.is_empty() && !part.ends_with(['.', ' ']) && !short && !reserved(part)
    };
    let name = path.rsplit('/').next().unwrap_or(path);
    path.split('/').all(safe)
        && ALLOWED.contains(&lower(extension(name)).as_str())
        && !name.eq_ignore_ascii_case("document.tex")
        && !name.eq_ignore_ascii_case("document.pdf")
}

/// Device names of Windows, which also ignores what follows the first dot and
/// spaces before it.
fn reserved(part: &str) -> bool {
    let name = part.split('.').next().unwrap_or(part);
    let name: String = name.trim_end_matches(' ').chars().map(upper).collect();
    if ["CON", "PRN", "AUX", "NUL", "CONIN$", "CONOUT$"].contains(&name.as_str()) {
        return true;
    }
    name.strip_prefix("COM")
        .or_else(|| name.strip_prefix("LPT"))
        .is_some_and(|port| {
            let mut port = port.chars();
            matches!(
                (port.next(), port.next()),
                (Some('1'..='9' | '¹' | '²' | '³'), None)
            )
        })
}

/// File systems compare names one character at a time, so a letter never
/// becomes two here.
fn lower(name: &str) -> String {
    name.chars()
        .map(|character| character.to_lowercase().next().unwrap_or(character))
        .collect()
}

fn upper(character: char) -> char {
    let mut upper = character.to_uppercase();
    match (upper.next(), upper.next()) {
        (Some(single), None) => single,
        _ => character,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const PNG: &[u8] = b"\x89PNG\r\n\x1a\n";
    const JPEG: &[u8] = b"\xff\xd8\xff";

    fn file(filename: &str, data: &[u8]) -> EncodedFile {
        EncodedFile {
            filename: filename.into(),
            data: BASE64_STANDARD.encode(data),
            ..EncodedFile::default()
        }
    }

    fn sized(magic: &[u8], size: usize) -> Vec<u8> {
        let mut data = magic.to_vec();
        data.resize(size, 0);
        data
    }

    fn status<T>(result: Result<T, ServiceError>) -> u16 {
        result.map_or_else(|error| error.status.as_u16(), |_| 200)
    }

    #[test]
    fn accepts_numbered_images_of_the_right_kind() {
        let images = [file("image-1.png", PNG), file("image-02.jpg", JPEG)];
        let decoded = validate_images(&images).unwrap();
        assert_eq!((decoded[0].data.head(), decoded.len()), (PNG, 2));
        for name in [
            "image-.png",
            "image-1.jpeg",
            "image-1.PNG",
            "Image-1.png",
            "image-1.png\n",
            "image-x.png",
            "a/image-1.png",
            "image-１.png",
            "image--1.png",
            "",
        ] {
            assert_eq!(status(validate_images(&[file(name, PNG)])), 400, "{name:?}");
        }
        for (name, data) in [
            ("image-1.png", JPEG),
            ("image-1.jpg", PNG),
            ("image-1.png", &PNG[..7]),
        ] {
            assert_eq!(status(validate_images(&[file(name, data)])), 400);
        }
        assert_eq!(status(validate_images(&[file("image-1.png", b"")])), 400);
        let twice = [file("image-1.png", PNG), file("image-1.png", PNG)];
        assert_eq!(status(validate_images(&twice)), 400);
    }

    #[test]
    fn images_stay_within_their_limits() {
        let images = |count: usize, size: usize| -> Vec<_> {
            let data = sized(PNG, size);
            (0..count)
                .map(|index| file(&format!("image-{index}.png"), &data))
                .collect()
        };
        assert_eq!(status(validate_images(&images(30, 8))), 200);
        assert_eq!(status(validate_images(&images(31, 8))), 400);
        assert_eq!(status(validate_images(&images(1, MAX_IMAGE))), 200);
        assert_eq!(status(validate_images(&images(1, MAX_IMAGE + 1))), 413);
        // 27 full images leave 138 KiB of the 12 MiB.
        let rest = MAX_ALL_IMAGES - 27 * MAX_IMAGE;
        for (extra, expected) in [(0, 200), (1, 413), (2, 413), (900, 413)] {
            let mut all = images(27, MAX_IMAGE);
            all.push(file("image-99.png", &sized(PNG, rest + extra)));
            assert_eq!(status(validate_images(&all)), expected, "{extra}");
        }
        assert_eq!(
            image_limit_message("Ảnh"),
            "Ảnh vượt giới hạn 30 ảnh, 450 KB/tệp hoặc 12 MB/tài liệu."
        );
    }

    #[test]
    fn assets_stay_within_their_limits() {
        let assets = |count: usize, size: usize| -> Vec<_> {
            let data = vec![0; size];
            (0..count)
                .map(|index| file(&format!("a/{index}.csv"), &data))
                .collect()
        };
        assert_eq!(status(validate_assets(&assets(100, 0))), 200);
        assert_eq!(status(validate_assets(&assets(101, 0))), 400);
        assert_eq!(status(validate_assets(&assets(1, MAX_ASSET))), 200);
        assert_eq!(status(validate_assets(&assets(1, MAX_ASSET + 1))), 413);
        assert_eq!(status(validate_assets(&assets(1, MAX_ASSET + 9))), 413);
        assert_eq!(status(validate_assets(&assets(3, 8 << 20))), 200);
        for extra in [1, 2, 3, 4] {
            let mut all = assets(3, 8 << 20);
            all.push(file("b.txt", &vec![0; extra]));
            assert_eq!(status(validate_assets(&all)), 413);
        }
        for names in [["a.png", "A.PNG"], ["Ế.tex", "ế.tex"]] {
            let twice = names.map(|name| file(name, b"x"));
            assert_eq!(status(validate_assets(&twice)), 400, "{names:?}");
        }
        let request = |images, assets| CompileRequest {
            images,
            assets,
            ..CompileRequest::default()
        };
        assert!(!may_exceed_limits(&request(Vec::new(), assets(100, 1))));
        assert!(may_exceed_limits(&request(Vec::new(), assets(101, 1))));
        assert!(may_exceed_limits(&request(
            Vec::new(),
            assets(1, MAX_ASSET + 9)
        )));
        let same = request(
            vec![file("image-1.png", PNG)],
            vec![file("IMAGE-1.png", b"x")],
        );
        assert_eq!(status(validate(&same)), 400);
        let other = request(
            vec![file("image-1.png", PNG)],
            vec![file("a/image-1.png", b"x")],
        );
        assert_eq!(validate(&other).unwrap().len(), 2);
    }

    #[test]
    fn base64_has_one_spelling() {
        assert_eq!(decode("").unwrap(), b"");
        assert_eq!(decode("QUI=").unwrap(), b"AB");
        for text in [
            "QUI", "QUJ=", "QUI=\n", "QU\nI=", "QUI==", "Q===", "QU-_", "QUI=QUI=", " QUI", "ế",
        ] {
            assert_eq!(decode(text), None, "{text:?}");
        }
        for size in 0..9 {
            assert_eq!(encoded(size), BASE64_STANDARD.encode(vec![0; size]).len());
        }
    }

    #[test]
    fn paths_stay_in_the_folder() {
        for path in [
            "a.tex",
            "chương 1/hình ế.PNG",
            "a.b/c.jpeg",
            ".bib",
            "a/document.tex.txt",
            "com.tex",
            "com0.tex",
            "com10.tex",
            "console.tex",
            "x~a.tex",
            "a/b/c/d.csv",
        ] {
            assert!(safe_path(path), "{path:?}");
        }
        for path in [
            "",
            "/a.tex",
            "a//b.tex",
            "a/",
            "./a.tex",
            "../a.tex",
            "a/../b.tex",
            "C:/a.tex",
            r"a\b.tex",
            r"\\server\a.tex",
            "a.tex ",
            "a./b.tex",
            "a /b.tex",
            "a\n.tex",
            "a\0.tex",
            "a?.tex",
            "a",
            "a.exe",
            "a.",
            "document.tex",
            "a/Document.PDF",
            "con.tex",
            "Con .png",
            "aux/a.tex",
            "nul.a.tex",
            "COM1.tex",
            "lpt9.txt",
            "com¹.tex",
            "conin$.tex",
            "conın$.tex",
            "DOCUME~1.TEX",
            "a~9/b.tex",
        ] {
            assert!(!safe_path(path), "{path:?}");
        }
        assert!(safe_path(&format!("{}.tex", "a".repeat(196))));
        assert!(!safe_path(&format!("{}.tex", "a".repeat(197))));
    }

    #[test]
    fn any_change_gives_another_key() {
        let make = |latex: &str, images: &[(&str, &str)], assets: &[(&str, &str)]| {
            let files = |list: &[(&str, &str)]| {
                let encoded = |(name, data): &(&str, &str)| EncodedFile {
                    filename: name.to_string(),
                    data: data.to_string(),
                    ..EncodedFile::default()
                };
                list.iter().map(encoded).collect()
            };
            CompileRequest {
                latex: latex.into(),
                images: files(images),
                assets: files(assets),
                fresh: false,
            }
        };
        let (a, b) = (("a", "1"), ("b", "2"));
        let keys = [
            make("x", &[a, b], &[]),
            make("x", &[b, a], &[]),
            make("x", &[a], &[b]),
            make("x", &[], &[a, b]),
            make("x", &[("a1", ""), b], &[]),
            make("x", &[("", "a1"), b], &[]),
            make("y", &[a, b], &[]),
        ]
        .map(|request| compile_key(&request, "2026-12-26"));
        let unique: HashSet<_> = keys.iter().collect();
        assert_eq!(unique.len(), keys.len());
        let mut fresh = make("x", &[a, b], &[]);
        fresh.fresh = true;
        assert_eq!(compile_key(&fresh, "2026-12-26"), keys[0]);
        assert_ne!(compile_key(&fresh, "2026-12-27"), keys[0]);
    }
}
