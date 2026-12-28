//! Converts Word, Markdown and LaTeX documents with Pandoc.

use std::ffi::OsString;
use std::path::Path;
use std::sync::{Arc, Mutex};
use std::time::Instant;

use base64::Engine;
use base64::prelude::BASE64_STANDARD;
use hyper::StatusCode;
use serde_json::{Map, Value};
use tokio::runtime::Handle;
use tokio_util::sync::CancellationToken;
use tokio_util::task::TaskTracker;
use vietlatex_platform::process::{self, Failure, OUTPUT_LIMIT};

use crate::assets;
use crate::docx;
use crate::error::ServiceError;
use crate::json::{Reader, read_single};
use crate::latex::MAX_LATEX_BYTES;
use crate::pandoc::{Pandoc, unavailable};
use crate::queue::{Durations, Queue};
use crate::tex::TIME_LIMIT;
use crate::typeset::WorkDirectory;

pub const MAX_DOCUMENT_BYTES: usize = 25 << 20;
pub const MAX_AST_BYTES: usize = 32 << 20;
const MAX_IMPORTED_IMAGES: u64 = 24 << 20;
const MAX_BIBLIOGRAPHY: usize = 500_000;
const MAX_EXPORT_BYTES: u64 = 75 << 20;
/// Keeps text visible in the editor instead of treating it as raw code,
/// metadata or a figure.
const MARKDOWN: &str = "markdown-smart-raw_html-raw_tex-yaml_metadata_block-pandoc_title_block-implicit_figures-auto_identifiers-header_attributes-raw_attribute";
const NUMERIC: &str = include_str!("csl/numeric.csl");
const APA: &str = include_str!("csl/apa.csl");

type Result<T> = std::result::Result<T, ServiceError>;

#[derive(Clone)]
pub struct Word(Arc<Inner>);

struct Inner {
    pandoc: Pandoc,
    queue: Queue,
    times: Mutex<Durations>,
    running: TaskTracker,
    stopping: CancellationToken,
}

/// One conversion, on a thread of its own.
struct Job<'a> {
    pandoc: &'a Pandoc,
    cancel: &'a CancellationToken,
}

impl Word {
    pub fn new(pandoc: Pandoc) -> Self {
        Self(Arc::new(Inner {
            pandoc,
            queue: Queue::new(1, 2),
            times: Mutex::default(),
            running: TaskTracker::new(),
            stopping: CancellationToken::new(),
        }))
    }

    pub fn pandoc(&self) -> &Pandoc {
        &self.0.pandoc
    }

    pub fn queue(&self) -> &Queue {
        &self.0.queue
    }

    pub fn report(&self) -> Value {
        let mut report = self.0.queue.report();
        report["waitMs"] = self.0.queue.waits();
        report["runMs"] = self.0.times.lock().unwrap().report();
        report
    }

    pub fn stop(&self) {
        self.0.queue.close();
        self.0.stopping.cancel();
        self.0.running.close();
    }

    /// Resolves once stopped conversions have cleaned up after themselves.
    pub async fn stopped(&self) {
        self.0.running.wait().await;
    }

    /// Waits for its turn, then works on a thread that may block. Dropping the
    /// future stops the conversion; the thread still cleans up.
    async fn run<T: Send + 'static>(
        &self,
        work: impl FnOnce(&Job) -> Result<T> + Send + 'static,
    ) -> Result<T> {
        let permit = self.0.queue.acquire().await?;
        let cancel = self.0.stopping.child_token();
        let _guard = cancel.clone().drop_guard();
        let inner = self.0.clone();
        let done = self.0.running.spawn_blocking(move || {
            let _permit = permit;
            let started = Instant::now();
            let result = work(&Job {
                pandoc: &inner.pandoc,
                cancel: &cancel,
            });
            inner.times.lock().unwrap().add(started.elapsed());
            result
        });
        done.await
            .unwrap_or_else(|_| Err(internal("Chuyển đổi tài liệu bị lỗi.")))
    }

    /// A Word document as a Pandoc document in JSON, with its images inside.
    pub async fn import(&self, input: Vec<u8>) -> Result<Vec<u8>> {
        if input.is_empty() || input.len() > MAX_DOCUMENT_BYTES {
            return Err(bad("Tệp Word vượt 25 MB hoặc không hợp lệ."));
        }
        self.run(move |job| job.import(&input)).await
    }

    /// The reverse of `import`, together with the bibliography.
    pub async fn export(&self, input: Vec<u8>) -> Result<Vec<u8>> {
        self.run(move |job| job.export(input)).await
    }

    /// LaTeX source as a Pandoc document in JSON.
    pub async fn parse_latex(&self, input: Vec<u8>) -> Result<Vec<u8>> {
        if !is_text(&input, MAX_LATEX_BYTES) {
            return Err(bad("Mã LaTeX vượt 800 KB hoặc không hợp lệ."));
        }
        self.run(move |job| {
            let output = job.convert("latex", "json", &input, &[])?;
            if output.len() >= MAX_AST_BYTES {
                return Err(too_large(
                    "Cấu trúc LaTeX sau khi chuyển đổi vượt giới hạn 32 MB.",
                ));
            }
            match has_blocks(&output) {
                None => Err(unusable("Pandoc trả về cấu trúc LaTeX không hợp lệ.")),
                Some(false) => Err(unusable("Không đọc được nội dung trong mã LaTeX.")),
                Some(true) => Ok(output),
            }
        })
        .await
    }

    pub async fn import_markdown(&self, input: Vec<u8>) -> Result<Vec<u8>> {
        check_markdown(&input)?;
        self.run(move |job| {
            let output = job.markdown(MARKDOWN, "json", &input)?;
            if read_single(&output, Reader::skip).is_err() {
                return Err(unusable("Không đọc được cấu trúc Markdown."));
            }
            Ok(output)
        })
        .await
    }

    pub async fn export_markdown(&self, input: Vec<u8>) -> Result<Vec<u8>> {
        check_markdown(&input)?;
        self.run(move |job| {
            let ast = object(&input).ok_or_else(|| bad("Cấu trúc xuất Markdown không hợp lệ."))?;
            if !ast["blocks"].is_array() {
                return Err(bad("Thiếu nội dung xuất Markdown."));
            }
            check_exported(&ast)?;
            // What was checked, not what was sent: keys may repeat.
            job.markdown("json", MARKDOWN, ast.to_string().as_bytes())
        })
        .await
    }
}

impl Job<'_> {
    fn import(&self, input: &[u8]) -> Result<Vec<u8>> {
        let proceed = || !self.cancel.is_cancelled();
        let entries = docx::validate(input, proceed)
            .map_err(|refused| refused.map_or_else(ServiceError::stopping, bad))?;
        let directory = work_directory()?;
        write(&directory, "input.docx", input)?;
        let options = ["--extract-media=media".into()];
        let output = self.pandoc(
            &directory,
            &["-f", "docx", "-t", "json", "input.docx"],
            &options,
            MAX_AST_BYTES,
        )?;
        if output.len() >= MAX_AST_BYTES {
            return Err(too_large(
                "Nội dung Word sau khi chuyển đổi vượt giới hạn 32 MB.",
            ));
        }
        let mut ast = read_single(&output, Reader::value)
            .map_err(|_| unusable("Pandoc trả về cấu trúc Word không hợp lệ."))?;
        drop(output);
        attach_images(&mut ast, &directory)?;
        if let Some(metadata) = docx::metadata(input, &entries) {
            docx::restore(&mut ast, &metadata);
        }
        Ok(ast.to_string().into_bytes())
    }

    fn export(&self, input: Vec<u8>) -> Result<Vec<u8>> {
        let invalid = || bad("Dữ liệu xuất Word không hợp lệ.");
        let mut ast = object(&input).ok_or_else(invalid)?;
        drop(input);
        if !ast["blocks"].is_array() {
            return Err(invalid());
        }
        let mut take = |key: &str| match ast.as_object_mut().and_then(|ast| ast.remove(key)) {
            Some(Value::String(text)) => text,
            _ => String::new(),
        };
        let (bibliography, style) = (take("_bibliography"), take("_citationStyle"));
        if bibliography.len() > MAX_BIBLIOGRAPHY {
            return Err(bad("Danh mục BibTeX vượt quá 500 KB."));
        }
        check_exported(&ast)?;
        let serialized = ast.to_string();
        drop(ast);
        if serialized.len() > MAX_AST_BYTES {
            return Err(bad("Tài liệu Word vượt giới hạn."));
        }

        let directory = work_directory()?;
        write(&directory, "input.json", serialized.as_bytes())?;
        let mut options: Vec<OsString> = Vec::new();
        if !bibliography.is_empty() {
            write(&directory, "references.bib", bibliography.as_bytes())?;
            options.extend(
                [
                    "--citeproc",
                    "--bibliography=references.bib",
                    "--metadata=link-citations:true",
                    "--metadata=link-bibliography:true",
                ]
                .map(OsString::from),
            );
            if let Some(style) = citation_style(&style) {
                write(&directory, "style.csl", style.as_bytes())?;
                options.push("--csl=style.csl".into());
            }
        }
        let arguments = [
            "-f",
            "json",
            "-t",
            "docx",
            "input.json",
            "-o",
            "output.docx",
        ];
        self.pandoc(&directory, &arguments, &options, OUTPUT_LIMIT)?;
        let path = directory.join("output.docx");
        let size = path.metadata().map(|metadata| metadata.len());
        match size {
            Err(_) => Err(unusable("Pandoc không tạo được tài liệu Word.")),
            Ok(size) if size > MAX_EXPORT_BYTES => {
                Err(too_large("Tài liệu Word vượt quá giới hạn 75 MB."))
            }
            Ok(_) => {
                std::fs::read(path).map_err(|_| internal("Không đọc được tài liệu Word đã tạo."))
            }
        }
    }

    fn markdown(&self, from: &str, to: &str, input: &[u8]) -> Result<Vec<u8>> {
        let output = self.convert(from, to, input, &["--wrap=none".into()])?;
        if output.len() >= MAX_AST_BYTES {
            return Err(too_large("Nội dung Markdown sau chuyển đổi vượt 32 MB."));
        }
        Ok(output)
    }

    fn convert(&self, from: &str, to: &str, input: &[u8], options: &[OsString]) -> Result<Vec<u8>> {
        let directory = work_directory()?;
        // Pandoc names the file in its error messages.
        let name = if from == "latex" {
            "input.tex"
        } else {
            "document"
        };
        write(&directory, name, input)?;
        let arguments = ["-f", from, "-t", to, name];
        self.pandoc(&directory, &arguments, options, MAX_AST_BYTES)
    }

    fn pandoc(
        &self,
        directory: &Path,
        arguments: &[&str],
        options: &[OsString],
        output_limit: usize,
    ) -> Result<Vec<u8>> {
        let missing = || ServiceError::new(StatusCode::SERVICE_UNAVAILABLE, unavailable());
        let pandoc = self.pandoc.find().ok_or_else(missing)?;
        // Sandboxed, Pandoc reads and writes only the files named here.
        let mut all = vec![OsString::from("--sandbox")];
        all.extend_from_slice(options);
        all.extend(arguments.iter().map(OsString::from));
        let run = process::run(
            self.cancel.cancelled(),
            pandoc.as_os_str(),
            &all,
            Some(directory),
            &[],
            TIME_LIMIT,
            output_limit,
        );
        Handle::current()
            .block_on(run)
            .map_err(|error| match error {
                Failure::Cancelled => ServiceError::stopping(),
                Failure::Missing => missing(),
                error => {
                    let message = error.to_string();
                    let end = message.floor_char_boundary(2000);
                    unusable(&format!("Pandoc: {}", &message[..end]))
                }
            })
    }
}

fn check_markdown(input: &[u8]) -> Result<()> {
    if is_text(input, MAX_AST_BYTES) {
        return Ok(());
    }
    Err(bad(
        "Dữ liệu Markdown trống, không phải UTF-8 hoặc vượt 32 MB.",
    ))
}

fn is_text(input: &[u8], limit: usize) -> bool {
    (1..=limit).contains(&input.len()) && std::str::from_utf8(input).is_ok()
}

/// The JSON object in `input`; null counts as an empty one.
fn object(input: &[u8]) -> Option<Value> {
    match read_single(input, Reader::value).ok()? {
        Value::Null => Some(Value::Object(Map::new())),
        value => value.is_object().then_some(value),
    }
}

/// Whether the object in `json` has a list called `blocks`; None when it is no
/// object.
fn has_blocks(json: &[u8]) -> Option<bool> {
    let mut found = false;
    let read = read_single(json, |reader| {
        reader.exact_object(|reader, key| {
            if key == "blocks" {
                found = reader.is_array()?;
            }
            reader.skip()
        })
    });
    read.ok().map(|()| found)
}

/// Refuses raw code other than a page break, and images that are not inside
/// the document or too large.
pub fn check_exported(ast: &Value) -> Result<()> {
    fn check(value: &Value, count: &mut usize, total: &mut usize) -> Result<()> {
        match value {
            Value::Array(items) => items.iter().try_for_each(|item| check(item, count, total)),
            Value::Object(members) => {
                match members.get("t").and_then(Value::as_str) {
                    Some("RawBlock") if docx::is_page_break(value) => return Ok(()),
                    Some("RawBlock" | "RawInline") => {
                        return Err(bad("Không hỗ trợ mã thực thi trong tài liệu Word."));
                    }
                    Some("Image") => {
                        let source = value["c"][2][0].as_str().unwrap_or_default();
                        let (kind, data) = source
                            .strip_prefix("data:image/")
                            .and_then(|rest| rest.split_once(";base64,"))
                            .filter(|(kind, _)| matches!(*kind, "png" | "jpeg"))
                            .ok_or_else(|| bad("Ảnh Word phải được nhúng trong tài liệu."))?;
                        assets::word_image(data, kind, count, total)?;
                    }
                    _ => {}
                }
                members
                    .values()
                    .try_for_each(|value| check(value, count, total))
            }
            _ => Ok(()),
        }
    }
    check(ast, &mut 0, &mut 0)
}

/// Puts the PNG and JPEG files that Pandoc took out of the document back in.
/// Others, which Word often has, and links to the outside are left empty.
fn attach_images(ast: &mut Value, directory: &Path) -> Result<()> {
    let mut total = 0;
    let mut result = Ok(());
    docx::visit(ast, &mut |node| {
        if result.is_err() || node["t"] != "Image" {
            return;
        }
        if let Some(Value::String(source)) = node.pointer_mut("/c/2/0") {
            match image(source, directory, &mut total) {
                Ok(data) => *source = data,
                Err(error) => result = Err(error),
            }
        }
    });
    result
}

fn image(source: &str, directory: &Path, total: &mut u64) -> Result<String> {
    let name = source.to_ascii_lowercase();
    let kind = if name.ends_with(".png") {
        "png"
    } else if name.ends_with(".jpg") || name.ends_with(".jpeg") {
        "jpeg"
    } else {
        return Ok(String::new());
    };
    // A colon is part of a scheme, a drive or a second stream of a file.
    if name.contains("..") || name.contains(':') {
        return Ok(String::new());
    }
    let path = directory.join(source.trim_start_matches(['/', '\\']));
    let Some(size) = std::fs::symlink_metadata(&path)
        .ok()
        .filter(|metadata| metadata.is_file())
        .map(|metadata| metadata.len())
    else {
        return Ok(String::new());
    };
    *total += size;
    if *total > MAX_IMPORTED_IMAGES {
        return Err(bad("Tổng ảnh Word vượt 24 MB."));
    }
    let data = std::fs::read(path).map_err(|_| bad("Không đọc được ảnh trong tài liệu Word."))?;
    let mut result = format!("data:image/{kind};base64,");
    BASE64_STANDARD.encode_string(data, &mut result);
    Ok(result)
}

/// The citation style of the app as CSL; None for Pandoc's own, author–date.
fn citation_style(style: &str) -> Option<String> {
    let sorted =
        r#"<sort><key macro="author"/><key variable="issued"/><key variable="title"/></sort>"#;
    match style {
        "unsrt" | "ieee" => Some(NUMERIC.replacen("__SORT__", "", 1)),
        "plain" => Some(NUMERIC.replacen("__SORT__", sorted, 1)),
        "apa" => Some(APA.into()),
        _ => None,
    }
}

fn work_directory() -> Result<WorkDirectory> {
    WorkDirectory::new().map_err(|_| internal("Không tạo được thư mục chuyển đổi tạm."))
}

fn write(directory: &Path, name: &str, data: &[u8]) -> Result<()> {
    std::fs::write(directory.join(name), data)
        .map_err(|_| internal("Không ghi được dữ liệu chuyển đổi tạm."))
}

fn bad(message: impl Into<String>) -> ServiceError {
    ServiceError::new(StatusCode::BAD_REQUEST, message)
}

fn too_large(message: &str) -> ServiceError {
    ServiceError::new(StatusCode::PAYLOAD_TOO_LARGE, message)
}

fn unusable(message: &str) -> ServiceError {
    ServiceError::new(StatusCode::UNPROCESSABLE_ENTITY, message)
}

fn internal(message: &str) -> ServiceError {
    ServiceError::new(StatusCode::INTERNAL_SERVER_ERROR, message)
}
