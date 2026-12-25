//! What Pandoc leaves out of a Word document: the names of bookmarks and
//! forced page breaks. Also checks the archive before Pandoc sees it.

use std::collections::HashSet;
use std::sync::LazyLock;

use quick_xml::events::attributes::Attributes;
use quick_xml::events::{BytesStart, Event};
use quick_xml::{Error as XmlError, Reader, XmlVersion};
use regex::Regex;
use serde_json::Value;

use crate::archive::{self, Entry, Error};

const MAX_UNPACKED: u64 = 64 << 20;
const MAX_FILES: usize = 300;
/// The only raw content that may be exported.
pub const PAGE_BREAK: &str = r#"<w:p><w:r><w:br w:type="page"/></w:r></w:p>"#;

static LABEL: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^[A-Za-z0-9:._-]{1,100}$").unwrap());

/// Why a document is refused; None when told to stop.
pub type Refused = Option<&'static str>;

/// Unpacks everything once, so that Pandoc gets no archive that is damaged or
/// grows without limit.
pub fn validate(archive: &[u8], proceed: impl Fn() -> bool) -> Result<Vec<Entry>, Refused> {
    let entries = archive::entries(archive).ok_or(Some("Gói Word không hợp lệ."))?;
    if entries.is_empty() || entries.len() > MAX_FILES {
        return Err(Some("Gói Word có quá nhiều tệp hoặc không hợp lệ."));
    }
    let mut seen = HashSet::new();
    let mut total = 0;
    for entry in &entries {
        if entry.is_encrypted() || entry.is_link() {
            return Err(Some(
                "Gói Word chứa tệp mã hóa hoặc liên kết không được hỗ trợ.",
            ));
        }
        if unsafe_name(&entry.name) {
            return Err(Some("Gói Word có đường dẫn tệp không an toàn."));
        }
        if !seen.insert(String::from_utf8_lossy(&entry.name).to_lowercase()) {
            return Err(Some("Gói Word có tên tệp trùng."));
        }
        if entry.size > MAX_UNPACKED - total {
            return Err(Some("Gói Word vượt quá dung lượng giải nén 64 MB."));
        }
        total += entry.size;
    }
    for entry in entries.iter().filter(|entry| !entry.is_directory()) {
        if !proceed() {
            return Err(None);
        }
        match entry.read(archive, &proceed, |_| {}) {
            Ok(()) => {}
            Err(Error::Stopped) => return Err(None),
            Err(Error::Unreadable) => return Err(Some("Không đọc được gói Word.")),
            Err(Error::Damaged) => {
                return Err(Some("Kích thước hoặc dữ liệu gói Word không hợp lệ."));
            }
        }
    }
    Ok(entries)
}

fn unsafe_name(name: &[u8]) -> bool {
    let name_only = name.strip_suffix(b"/").unwrap_or(name);
    name.iter().any(|byte| b"\\:\0\r\n\t".contains(byte))
        || name_only
            .split(|&byte| byte == b'/')
            .any(|part| matches!(part, b"" | b"." | b".."))
}

#[derive(Debug, PartialEq, Eq)]
struct Bookmark {
    name: String,
    style: String,
    /// How many headings and tables began before it.
    headings: usize,
    tables: usize,
}

#[derive(Debug, Default, PartialEq, Eq)]
pub struct Metadata {
    bookmarks: Vec<Bookmark>,
    page_breaks: usize,
}

/// Reads them from `word/document.xml`; None when there is no such file or it
/// is not well-formed.
pub fn metadata(archive: &[u8], entries: &[Entry]) -> Option<Metadata> {
    let document = entries
        .iter()
        .find(|entry| entry.name == b"word/document.xml")?;
    let mut xml = Vec::with_capacity(document.size as usize);
    let read = document.read(archive, || true, |piece| xml.extend_from_slice(piece));
    read.ok()?;
    scan(std::str::from_utf8(&xml).ok()?).ok().flatten()
}

fn scan(xml: &str) -> Result<Option<Metadata>, XmlError> {
    let xml = xml.strip_prefix('\u{feff}').unwrap_or(xml);
    let mut reader = Reader::from_str(xml);
    reader.config_mut().expand_empty_elements = true;
    let mut found = Metadata::default();
    let (mut waiting, mut current) = (Vec::new(), Vec::new());
    let mut style = String::new();
    let (mut headings, mut tables, mut depth, mut open) = (0, 0, 0, 0);
    loop {
        match reader.read_event()? {
            Event::Start(element) => {
                open += 1;
                match element.local_name().as_ref() {
                    "tbl" => tables += 1,
                    "p" => {
                        depth += 1;
                        if depth == 1 {
                            current = std::mem::take(&mut waiting);
                            style.clear();
                        }
                    }
                    "pStyle" if depth == 1 => {
                        for value in values(&element, "val")? {
                            style = value;
                        }
                    }
                    "bookmarkStart" => {
                        for name in values(&element, "name")? {
                            if name.is_empty() {
                                continue;
                            }
                            let list = if depth > 0 {
                                &mut current
                            } else {
                                &mut waiting
                            };
                            list.push(Bookmark {
                                name,
                                style: String::new(),
                                headings,
                                tables,
                            });
                        }
                    }
                    "br" => {
                        let kinds = values(&element, "type")?;
                        found.page_breaks += kinds.iter().filter(|kind| *kind == "page").count();
                    }
                    _ => {}
                }
            }
            Event::End(element) => {
                open -= 1;
                if element.local_name().as_ref() == "p" && depth > 0 {
                    depth -= 1;
                    if depth == 0 {
                        headings += usize::from(style.starts_with("Heading"));
                        for mut bookmark in current.drain(..) {
                            bookmark.style.clone_from(&style);
                            found.bookmarks.push(bookmark);
                        }
                        style.clear();
                    }
                }
            }
            Event::Eof => return Ok((open == 0).then_some(found)),
            _ => {}
        }
    }
}

/// The values of all attributes called `name`, whatever their prefix.
fn values(element: &BytesStart, name: &str) -> Result<Vec<String>, XmlError> {
    let mut found = Vec::new();
    let mut attributes: Attributes = element.attributes();
    for attribute in attributes.with_checks(false) {
        let attribute = attribute?;
        if attribute.key.local_name().as_ref() == name {
            found.push(
                attribute
                    .normalized_value(XmlVersion::Implicit1_0)?
                    .into_owned(),
            );
        }
    }
    Ok(found)
}

/// Gives headings and tables their labels back, and says how many page breaks
/// are missing.
pub fn restore(ast: &mut Value, metadata: &Metadata) {
    let (mut headings, mut tables) = (Vec::new(), Vec::new());
    for bookmark in &metadata.bookmarks {
        if !LABEL.is_match(&bookmark.name) {
            continue;
        }
        let (list, index) = if bookmark.style.starts_with("Heading") {
            (&mut headings, bookmark.headings)
        } else if bookmark.style.contains("TableCaption") {
            (&mut tables, bookmark.tables)
        } else {
            continue;
        };
        if list.len() <= index {
            list.resize(index + 1, None);
        }
        // The last one of a heading counts.
        list[index] = Some(bookmark.name.as_str());
    }
    let mut breaks = 0;
    let (mut heading, mut table) = (0, 0);
    visit(ast, &mut |node| {
        let kind = node["t"].as_str().unwrap_or_default();
        let label = match kind {
            "Header" => {
                heading += 1;
                headings.get(heading - 1).copied().flatten()
            }
            "Table" => {
                table += 1;
                tables.get(table - 1).copied().flatten()
            }
            "RawBlock" => {
                breaks += usize::from(is_page_break(node));
                None
            }
            _ => None,
        };
        let attributes = usize::from(kind == "Header");
        if let Some(label) = label
            && let Some(slot) = node.pointer_mut(&format!("/c/{attributes}/0"))
        {
            *slot = label.into();
        }
    });
    let missing = metadata.page_breaks.saturating_sub(breaks);
    if missing > 0
        && let Some(root) = ast.as_object_mut()
    {
        let warning = format!(
            "{missing} ngắt trang Word chưa được giữ khi nhập; hãy kiểm tra lại bố cục trang."
        );
        root.insert("_vietlatexWarnings".into(), vec![warning].into());
    }
}

pub fn is_page_break(node: &Value) -> bool {
    node["c"]
        .as_array()
        .is_some_and(|content| *content == ["openxml", PAGE_BREAK])
}

/// Calls `node` for every object, the outer ones first.
pub fn visit(value: &mut Value, node: &mut impl FnMut(&mut Value)) {
    if value.is_object() {
        node(value);
    }
    match value {
        Value::Object(members) => members.values_mut().for_each(|value| visit(value, node)),
        Value::Array(items) => items.iter_mut().for_each(|value| visit(value, node)),
        _ => {}
    }
}

#[cfg(test)]
#[path = "docx_tests.rs"]
mod tests;
