//! Turns what TeX printed into an answer for the user.

use std::path::Path;
use std::sync::LazyLock;

use bytes::Bytes;
use hyper::StatusCode;
use regex::Regex;
use regex::bytes::Regex as BytesRegex;

use crate::error::ServiceError;

const MAX_LOG_BYTES: usize = 32_000;
const MAX_DETAILS: usize = 8;
const MAX_PDF_BYTES: u64 = 75 << 20;
const PDF_START: &[u8] = b"%PDF-";

static LINE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?:document\.tex:|(?-u:\b)l\.)([0-9]+)").unwrap());
static DETAIL: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)not found|cannot find|Fatal error|\.tex:[0-9]+|^l\.[0-9]+|found no \\citation commands|couldn't open (?:database|style) file").unwrap()
});
static UNRESOLVED: LazyLock<BytesRegex> = LazyLock::new(|| {
    BytesRegex::new(r"(?is-u)(?:warning:\s*[^\r\n]*citation\s+[^\r\n]*(?:\r?\n[^\r\n]*)?undefined|there were undefined citations)").unwrap()
});

/// The error of a document that TeX refused, from its output.
pub fn latex_error(output: &[u8]) -> ServiceError {
    let text = lossy(output);
    let line = LINE
        .captures(&text)
        .and_then(|found| found[1].parse().ok())
        .unwrap_or(0);
    let details: Vec<_> = text
        .split('\n')
        .map(|part| part.trim_end_matches('\r'))
        .filter(|part| part.starts_with('!') || DETAIL.is_match(part))
        .take(MAX_DETAILS)
        .collect();
    let details = match details.join(" ") {
        empty if empty.is_empty() => "Hãy xem nhật ký biên dịch.".into(),
        details => details,
    };
    let place = match line {
        0 => String::new(),
        line => format!("Dòng {line}: "),
    };
    ServiceError {
        status: StatusCode::UNPROCESSABLE_ENTITY,
        message: format!("{place}XeLaTeX chưa biên dịch được tài liệu. {details}"),
        log: log_tail(output),
        line,
        missing: Vec::new(),
    }
}

/// A PDF with `[?]` in it is worse than none.
pub fn unresolved_citations(log: &[u8]) -> Option<ServiceError> {
    UNRESOLVED.is_match(log).then(|| ServiceError {
        log: log_tail(log),
        ..ServiceError::new(
            StatusCode::UNPROCESSABLE_ENTITY,
            "Trích dẫn chưa được giải quyết trong PDF. Kiểm tra khóa REF và danh mục BibTeX; không thể xuất bản có trích dẫn [?].",
        )
    })
}

/// The end of a log, where TeX reports the failure, from a whole character on.
fn log_tail(log: &[u8]) -> String {
    let tail = &log[log.len().saturating_sub(MAX_LOG_BYTES)..];
    if tail.len() == log.len() {
        return lossy(log);
    }
    let inside = |byte: &u8| byte & 0b1100_0000 == 0b1000_0000;
    let start = tail.iter().position(|byte| !inside(byte));
    lossy(&tail[start.unwrap_or(tail.len())..])
}

/// Each damaged byte becomes one replacement character.
fn lossy(bytes: &[u8]) -> String {
    let mut text = String::with_capacity(bytes.len());
    for chunk in bytes.utf8_chunks() {
        text.push_str(chunk.valid());
        text.extend(chunk.invalid().iter().map(|_| char::REPLACEMENT_CHARACTER));
    }
    text
}

pub fn read_pdf(path: &Path) -> Result<Bytes, ServiceError> {
    let internal = |message| ServiceError::new(StatusCode::INTERNAL_SERVER_ERROR, message);
    let invalid = || internal("XeLaTeX không tạo được tệp PDF hợp lệ.");
    let size = std::fs::metadata(path)
        .map_err(|error| latex_error(error.to_string().as_bytes()))?
        .len();
    if size > MAX_PDF_BYTES {
        return Err(ServiceError::new(
            StatusCode::PAYLOAD_TOO_LARGE,
            "PDF vượt quá giới hạn 75 MB.",
        ));
    }
    if size < PDF_START.len() as u64 {
        return Err(invalid());
    }
    let pdf = std::fs::read(path).map_err(|_| internal("Không đọc được PDF đã biên dịch."))?;
    if !pdf.starts_with(PDF_START) {
        return Err(invalid());
    }
    Ok(pdf.into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_the_line_and_the_cause() {
        let log = "This is XeTeX\r\n./document.tex:12: Undefined control sequence.\r\nl.12 \\khongco\r\n! Emergency stop.\r\n";
        let error = latex_error(log.as_bytes());
        assert_eq!((error.status.as_u16(), error.line), (422, 12));
        assert_eq!(
            error.message,
            "Dòng 12: XeLaTeX chưa biên dịch được tài liệu. ./document.tex:12: Undefined control sequence. l.12 \\khongco ! Emergency stop."
        );
        assert_eq!(error.log, log);
        for log in ["", "nothing here", "html.5", "document.tex:x"] {
            let error = latex_error(log.as_bytes());
            assert_eq!(error.line, 0, "{log}");
            assert!(error.message.starts_with("XeLaTeX chưa"));
            assert!(
                error.message.ends_with("Hãy xem nhật ký biên dịch."),
                "{log}"
            );
        }
        assert_eq!(latex_error(b"./chapter.tex:3: x\nl.4 y").line, 4);
        assert_eq!(latex_error(b"l.99999999999999999999 x").line, 0);
        let many = latex_error("! x\n".repeat(9).as_bytes());
        assert_eq!(many.message.matches('!').count(), MAX_DETAILS);
        assert!(
            latex_error(b"! LaTeX Error: File `a.sty' NOT FOUND")
                .message
                .contains("a.sty")
        );
    }

    #[test]
    fn keeps_the_end_of_a_long_log() {
        for (log, characters) in [
            ("x".repeat(MAX_LOG_BYTES), MAX_LOG_BYTES),
            ("x".repeat(MAX_LOG_BYTES + 1), MAX_LOG_BYTES),
            ("ế".repeat(11_000), 10_666),
            (format!("{}x", "ế".repeat(11_000)), 10_667),
        ] {
            let tail = latex_error(log.as_bytes()).log;
            assert!(log.ends_with(&tail));
            assert_eq!(tail.chars().count(), characters);
        }
        assert_eq!(log_tail(&[0x80; MAX_LOG_BYTES + 1]), "");
        assert_eq!(
            latex_error(b"a\xe1\xbbb\xff").log,
            "a\u{fffd}\u{fffd}b\u{fffd}"
        );
    }

    #[test]
    fn finds_citations_without_an_entry() {
        for log in [
            "LaTeX Warning: Citation `x' on page 1 undefined on input line 3.",
            "Package natblah WARNING: citation x on\r\npage 1 undefined",
            "LaTeX Warning: There were undefined citations.",
        ] {
            let error = unresolved_citations(log.as_bytes()).unwrap();
            assert_eq!((error.status.as_u16(), error.log.as_str()), (422, log));
        }
        for log in [
            "",
            "LaTeX Warning: Reference `x' on page 1 undefined",
            "Warning: Citation x\n\nundefined",
            "There were undefined references",
        ] {
            assert_eq!(unresolved_citations(log.as_bytes()), None, "{log}");
        }
    }

    #[test]
    fn reads_only_whole_pdfs() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("document.pdf");
        let status = || read_pdf(&path).map_or_else(|error| error.status.as_u16(), |_| 200);
        assert_eq!(status(), 422);
        for (content, expected) in [("", 500), ("%PDF", 500), ("%PDF-", 200), ("<html>", 500)] {
            std::fs::write(&path, content).unwrap();
            assert_eq!(status(), expected, "{content}");
        }
        std::fs::write(&path, "%PDF-1.5").unwrap();
        assert_eq!(read_pdf(&path).unwrap(), "%PDF-1.5");
        let file = std::fs::OpenOptions::new().write(true).open(&path).unwrap();
        file.set_len(MAX_PDF_BYTES).unwrap();
        assert_eq!(status(), 200);
        file.set_len(MAX_PDF_BYTES + 1).unwrap();
        assert_eq!(status(), 413);
        drop(file);
        std::fs::remove_file(&path).unwrap();
        std::fs::create_dir(&path).unwrap();
        assert_ne!(status(), 200);
    }
}
