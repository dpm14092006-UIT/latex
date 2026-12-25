//! The optional PDF reader that keeps formulas and tables. It is MinerU
//! (github.com/opendatalab/MinerU), installed on request into a folder of its
//! own and run as a separate program without the network. The app ships none
//! of it.

use std::ffi::OsString;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::LazyLock;
use std::time::Duration;

use regex::{Regex, RegexBuilder};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use tokio::sync::Mutex;
use tokio::task::spawn_blocking;
use tokio::time::{MissedTickBehavior, interval, timeout};
use tokio_util::sync::CancellationToken;
use vietlatex_platform::process::{Failure, Running};
use vietlatex_platform::{directory, disk};

const ENGINE: &str = "mineru-4.4.6";
const PYTHON: &str = "3.12";
const MAX_PDF: usize = 50 << 20;
const MAX_RESULT: u64 = 200 << 20;
const MAX_INSTALLER: usize = 200 << 20;
const NEEDED: u64 = 2_684_354_560;
const MODELS: f64 = 859_000_000.0;
/// Measured at about 10 seconds a page on a processor with 16 threads.
const SECONDS_PER_PAGE: u32 = 10;
const LONG_PDF: u32 = 30;

static PROGRESS: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(Layout Predict|MFR Predict|OCR-det|OCR-rec):[^\r\n]*?([0-9]+)/([0-9]+) \[")
        .unwrap()
});
/// Settings the user has for their own Python, uv or MinerU.
static FOREIGN: LazyLock<Regex> = LazyLock::new(|| {
    RegexBuilder::new("^(?:PYTHON|UV_|PIP_|MINERU_|HF_|HUGGINGFACE_|VIRTUAL_ENV|CONDA_)")
        .case_insensitive(true)
        .build()
        .unwrap()
});

/// Where uv, which installs the rest, comes from.
#[derive(Clone)]
pub struct Source {
    pub url: String,
    pub sha256: String,
    /// Its place in the archive.
    pub member: String,
    /// The exact packages, each with its hash.
    pub packages: &'static str,
}

/// What the tests change.
pub struct Settings {
    /// None where there is no reader for this computer.
    pub source: Option<Source>,
    /// The free bytes an install needs.
    pub needed: u64,
    /// How long the programs may stay silent.
    pub install_silence: Duration,
    pub read_silence: Duration,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            source: source(),
            needed: NEEDED,
            install_silence: Duration::from_secs(30 * 60),
            read_silence: Duration::from_secs(15 * 60),
        }
    }
}

fn source() -> Option<Source> {
    let source = |archive: &str, sha256: &str, member: &str, packages| {
        Some(Source {
            url: format!("https://github.com/astral-sh/uv/releases/download/0.14.0/{archive}"),
            sha256: sha256.into(),
            member: member.into(),
            packages,
        })
    };
    if cfg!(all(windows, target_arch = "x86_64")) {
        source(
            "uv-x86_64-pc-windows-msvc.zip",
            "4599e5fcab7f4eb1c1524c2ead0a95f825971b5d32015cdc22477193b4b7e27f",
            "uv.exe",
            include_str!("../../../../electron/documents/pdf-engine/win32-x64.txt"),
        )
    } else if cfg!(all(target_os = "macos", target_arch = "aarch64")) {
        // Its libraries are published for Apple silicon only.
        source(
            "uv-aarch64-apple-darwin.tar.gz",
            "9f29a3f22aff771cb5695eb5e3f77e359177e6d09ea0278b0aa3928ec6b63fb1",
            "uv-aarch64-apple-darwin/uv",
            include_str!("../../../../electron/documents/pdf-engine/darwin-arm64.txt"),
        )
    } else {
        None
    }
}

#[derive(Debug, PartialEq, Eq)]
pub struct Question {
    pub message: String,
    pub detail: &'static str,
    /// To read everything, to read only the text, and to do nothing.
    pub buttons: [&'static str; 3],
}

#[derive(Debug, PartialEq)]
pub enum Outcome {
    /// `page_idx` and `blocks` of each page.
    Pages(Vec<Value>),
    /// The reader failed; the text of the PDF can still be read without it.
    Failed {
        reason: String,
        log: String,
    },
    Cancelled,
}

enum Stop {
    Cancelled,
    Failed { reason: String, log: String },
}

impl<T: Into<String>> From<T> for Stop {
    fn from(reason: T) -> Self {
        Self::Failed {
            reason: reason.into(),
            log: String::new(),
        }
    }
}

type Step<T> = Result<T, Stop>;

pub struct Engine {
    root: PathBuf,
    temporary: PathBuf,
    settings: Settings,
    busy: Mutex<()>,
}

impl Engine {
    /// The reader lives in `directory`, and works in `temporary`.
    pub fn new(directory: &Path, temporary: &Path, settings: Settings) -> Self {
        Self {
            root: directory.join(ENGINE),
            temporary: temporary.into(),
            settings,
            busy: Mutex::default(),
        }
    }

    /// Whether there is a reader for this computer.
    pub fn is_available(&self) -> bool {
        self.settings.source.is_some()
    }

    pub fn is_ready(&self) -> bool {
        self.root.join("ready.json").exists() && self.kit().exists()
    }

    /// What to ask the user before `read`, if anything.
    pub fn question(&self, pages: u32) -> Option<Question> {
        if !self.is_ready() {
            return Some(Question {
                message: "Cài bộ đọc PDF để giữ công thức và bảng?".into(),
                detail: "Ứng dụng sẽ tải khoảng 1 GB (MinerU, phần mềm mã nguồn mở có giấy phép riêng) và dùng khoảng 1,3 GB ổ đĩa. Chỉ cần cài một lần. Sau đó PDF được đọc ngay trên máy này, không gửi đi đâu.\n\nNếu chỉ lấy chữ, công thức và bảng sẽ thành chữ thường.",
                buttons: ["Cài và đọc đầy đủ", "Chỉ lấy chữ", "Hủy"],
            });
        }
        let minutes = pages.saturating_mul(SECONDS_PER_PAGE).div_ceil(60);
        (pages > LONG_PDF).then(|| Question {
            message: format!(
                "PDF có {pages} trang, đọc đầy đủ mất khoảng {minutes} phút hoặc hơn."
            ),
            detail: "Bạn vẫn soạn thảo được trong lúc chờ và có thể hủy trong menu Tệp → Nhập.",
            buttons: ["Đọc đầy đủ", "Chỉ lấy chữ", "Hủy"],
        })
    }

    /// Reads a PDF, after installing the reader if needed. An error is about
    /// the request; a failure of the reader is an outcome.
    pub async fn read(
        &self,
        pdf: &[u8],
        cancel: &CancellationToken,
        progress: impl Fn(String),
    ) -> Result<Outcome, &'static str> {
        let Ok(_busy) = self.busy.try_lock() else {
            return Err("Đang đọc một PDF khác. Hãy chờ xong hoặc hủy trong menu Tệp → Nhập.");
        };
        let start = &pdf[..pdf.len().min(1024)];
        let is_pdf = start.windows(5).any(|bytes| bytes == crate::MAGIC);
        if pdf.len() > MAX_PDF || !is_pdf {
            return Err("Tệp PDF vượt 50 MB hoặc không hợp lệ.");
        }
        let work = async {
            if !self.is_ready() {
                self.install(cancel, &progress).await?;
            }
            self.convert(pdf, cancel, &progress).await
        };
        Ok(match work.await {
            _ if cancel.is_cancelled() => Outcome::Cancelled,
            Ok(pages) => Outcome::Pages(pages),
            Err(Stop::Cancelled) => Outcome::Cancelled,
            Err(Stop::Failed { reason, log }) => Outcome::Failed { reason, log },
        })
    }

    /// Every step can be repeated, so an install that was stopped goes on
    /// from there.
    async fn install(&self, cancel: &CancellationToken, progress: &impl Fn(String)) -> Step<()> {
        let source = self
            .settings
            .source
            .as_ref()
            .ok_or("Máy này chưa có bộ đọc PDF phù hợp.")?;
        let say = |step, text: &str| {
            progress(format!("Đang cài bộ đọc PDF, bước {step}/3: {text}"));
        };
        let work = Folder(self.root.join("tmp"));
        fs::create_dir_all(&work.0).map_err(unwritable)?;
        if disk::free(&self.root).map_err(unwritable)? < self.settings.needed {
            return Err("Ổ đĩa cần còn trống ít nhất 2,5 GB để cài bộ đọc PDF.".into());
        }
        let temporary = temporary_variables(&work.0);
        let mut variables: Vec<(&str, OsString)> = [
            ("UV_NO_CONFIG", "1"),
            ("UV_NO_CACHE", "1"),
            ("UV_HTTP_TIMEOUT", "120"),
            ("UV_PYTHON_PREFERENCE", "only-managed"),
            ("UV_PYTHON_INSTALL_REGISTRY", "0"),
            ("UV_PYTHON_INSTALL_BIN", "0"),
        ]
        .map(|(name, value)| (name, value.into()))
        .into();
        variables.push(("UV_PYTHON_INSTALL_DIR", self.root.join("python").into()));
        variables.extend(temporary);
        let run = |program: PathBuf, arguments: Vec<OsString>| {
            let command = self.command(&program, &arguments, &self.root, &variables);
            follow(command, cancel, self.settings.install_silence, |_| {})
        };

        let marker = self.root.join("packages.json");
        if !marker.exists() || !self.kit().exists() {
            say(1, "tải Python riêng…");
            let uv = self.install_uv(source, &work.0, cancel).await?;
            let venv = self.root.join("venv");
            let mut arguments = words(&["venv", "--clear", "--python", PYTHON]);
            arguments.push(venv.into());
            run(uv.clone(), arguments).await?;
            say(2, "tải thư viện nhận dạng…");
            let packages = work.0.join("requirements.txt");
            fs::write(&packages, source.packages).map_err(unwritable)?;
            let mut arguments = words(&["pip", "install", "--python"]);
            arguments.push(self.script("python").into());
            arguments.extend(words(&[
                "--no-deps",
                "--require-hashes",
                "--only-binary",
                ":all:",
                "--no-binary",
                "jieba",
                "-r",
            ]));
            arguments.push(packages.into());
            run(uv, arguments).await?;
            self.mark(&marker)?;
        }

        let download = run(
            self.kit(),
            words(&[
                "models",
                "download",
                "--tier",
                "basic",
                "--small-backend",
                "onnx",
                "--source",
                "huggingface",
            ]),
        );
        tokio::pin!(download);
        let mut ticks = interval(Duration::from_secs(3));
        ticks.set_missed_tick_behavior(MissedTickBehavior::Delay);
        loop {
            tokio::select! {
                result = &mut download => {
                    result?;
                    break;
                }
                _ = ticks.tick() => {
                    let home = self.root.join("home");
                    let size = spawn_blocking(move || size(&home)).await.unwrap_or(0);
                    let part = (size as f64 / MODELS * 100.0).round().min(99.0);
                    say(3, &format!("tải mô hình nhận dạng, {part}%…"));
                }
            }
        }
        self.mark(&self.root.join("ready.json"))
    }

    /// Gives the path of uv.
    async fn install_uv(
        &self,
        source: &Source,
        work: &Path,
        cancel: &CancellationToken,
    ) -> Step<PathBuf> {
        let name = Path::new(&source.member).file_name().unwrap_or_default();
        let uv = self.root.join(name);
        if uv.exists() {
            return Ok(uv);
        }
        let archive = tokio::select! {
            () = cancel.cancelled() => return Err(Stop::Cancelled),
            archive = timeout(self.settings.install_silence, download(&source.url)) => archive,
        };
        let archive = archive
            .unwrap_or_else(|_| Err(unreachable()))
            .map_err(Stop::from)?;
        let hash: String = Sha256::digest(&archive)
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect();
        if hash != source.sha256 {
            return Err("Công cụ cài đặt tải về không đúng mã kiểm tra.".into());
        }
        let folder = work.join("uv");
        fs::create_dir_all(&folder).map_err(unwritable)?;
        fs::write(folder.join("archive"), archive).map_err(unwritable)?;
        let command = self.command(
            &tar(),
            &words(&["-xf", "archive", &source.member]),
            &folder,
            &[],
        );
        follow(command, cancel, self.settings.install_silence, |_| {}).await?;
        fs::rename(folder.join(&source.member), &uv).map_err(unwritable)?;
        Ok(uv)
    }

    async fn convert(
        &self,
        pdf: &[u8],
        cancel: &CancellationToken,
        progress: &impl Fn(String),
    ) -> Step<Vec<Value>> {
        let folder = tempfile::Builder::new()
            .prefix("vietlatex-pdf-engine-")
            .tempdir_in(&self.temporary)
            .map_err(unwritable)?;
        let folder = Folder(folder.keep());
        let (input, output) = (folder.0.join("input.pdf"), folder.0.join("result.json"));
        crate::file::replace(&input, pdf).map_err(unwritable)?;
        progress("Đang đọc PDF: chuẩn bị…".into());
        let mut variables = vec![
            ("MINERU_MODEL_SOURCE", "local".into()),
            ("HF_HUB_OFFLINE", "1".into()),
        ];
        variables.extend(temporary_variables(&folder.0));
        let mut arguments = vec![
            "parse".into(),
            input.into(),
            "-o".into(),
            output.clone().into(),
        ];
        arguments.extend(words(&["-f", "middle_json", "--tier", "basic"]));
        let command = self.command(&self.kit(), &arguments, &folder.0, &variables);
        follow(command, cancel, self.settings.read_silence, |piece| {
            if let Some(text) = describe(&String::from_utf8_lossy(piece)) {
                progress(text);
            }
        })
        .await?;
        // Up to 200 MB of JSON.
        let pages = spawn_blocking(move || pages(&output)).await;
        // `folder` is needed until here.
        drop(folder);
        pages
            .unwrap_or_else(|error| Err(error.to_string()))
            .map_err(Stop::from)
    }

    fn command(
        &self,
        program: &Path,
        arguments: &[OsString],
        folder: &Path,
        variables: &[(&str, OsString)],
    ) -> Command {
        let mut command = Command::new(program);
        for (name, _) in std::env::vars_os() {
            if FOREIGN.is_match(&name.to_string_lossy()) {
                command.env_remove(name);
            }
        }
        command
            .args(arguments)
            .current_dir(folder)
            .stdin(Stdio::null())
            .env("PYTHONUTF8", "1")
            .env("PYTHONNOUSERSITE", "1")
            .env("MINERU_HOME", self.root.join("home"))
            .env("MINERU_TELEMETRY_DISABLED", "1")
            .env("MINERU_UPDATE_CHECK_ENABLED", "false")
            .env("MINERU_DEVICE_MODE", "cpu")
            .env("MINERU_MODEL_ONNX_DEVICE", "cpu")
            .env("MINERU_MODEL_SMALL_BACKEND", "onnx")
            .env("HF_HOME", self.root.join("hf"))
            .env("HF_HUB_DISABLE_TELEMETRY", "1")
            .envs(variables.iter().map(|(name, value)| (name, value)));
        command
    }

    fn mark(&self, path: &Path) -> Step<()> {
        fs::write(path, json!({ "engine": ENGINE }).to_string()).map_err(unwritable)
    }

    fn kit(&self) -> PathBuf {
        self.script("mineru-kit")
    }

    fn script(&self, name: &str) -> PathBuf {
        let folder = if cfg!(windows) {
            "venv/Scripts"
        } else {
            "venv/bin"
        };
        let name = format!("{name}{}", std::env::consts::EXE_SUFFIX);
        self.root.join(folder).join(name)
    }
}

/// A folder that goes away with its last user, also when that one is stopped.
struct Folder(PathBuf);

impl Drop for Folder {
    fn drop(&mut self) {
        let _ = directory::remove(&self.0);
    }
}

async fn follow(
    command: Command,
    cancel: &CancellationToken,
    silence: Duration,
    heard: impl FnMut(&[u8]),
) -> Step<()> {
    let name = Path::new(command.get_program()).file_name();
    let name = name.unwrap_or_default().to_string_lossy().into_owned();
    let result = match Running::start_command(command) {
        Ok(running) => running.follow(cancel.cancelled(), silence, heard).await,
        Err(error) => Err(error),
    };
    let (reason, output) = match result {
        Ok(()) => return Ok(()),
        Err(Failure::Cancelled) => return Err(Stop::Cancelled),
        Err(Failure::Missing) => (format!("Không tìm thấy {name}."), Vec::new()),
        Err(Failure::Timeout { output }) => {
            ("Bộ đọc PDF không phản hồi nên đã được dừng.".into(), output)
        }
        Err(Failure::Failed { output, cause }) => (format!("{name} gặp lỗi ({cause})."), output),
    };
    Err(Stop::Failed {
        reason,
        log: String::from_utf8_lossy(&output).into_owned(),
    })
}

fn unreachable() -> String {
    "Không tải được công cụ cài đặt. Kiểm tra mạng rồi thử lại.".into()
}

async fn download(url: &str) -> Result<Vec<u8>, String> {
    let mut response = reqwest::get(url).await.map_err(|_| unreachable())?;
    if !response.status().is_success() {
        let status = response.status().as_u16();
        return Err(format!("Không tải được công cụ cài đặt (HTTP {status})."));
    }
    let mut archive = Vec::new();
    while let Some(piece) = response.chunk().await.map_err(|_| unreachable())? {
        if archive.len() + piece.len() > MAX_INSTALLER {
            return Err("Công cụ cài đặt tải về không đúng mã kiểm tra.".into());
        }
        archive.extend_from_slice(&piece);
    }
    Ok(archive)
}

/// What the reader is doing, from the bars it draws.
fn describe(output: &str) -> Option<String> {
    let found = PROGRESS.captures_iter(output).last()?;
    let step = match &found[1] {
        "Layout Predict" => "bố cục",
        "MFR Predict" => "công thức",
        _ => "chữ",
    };
    let (done, total) = (&found[2], &found[3]);
    Some(format!("Đang đọc PDF: nhận dạng {step} {done}/{total}…"))
}

fn pages(result: &Path) -> Result<Vec<Value>, String> {
    let malformed = "Kết quả đọc PDF không đúng định dạng.";
    let size = fs::metadata(result).map_err(|_| malformed)?.len();
    if size > MAX_RESULT {
        return Err("Kết quả đọc PDF quá lớn.".into());
    }
    let result = fs::read(result).map_err(|_| malformed)?;
    let mut result: Value = serde_json::from_slice(&result).map_err(|_| malformed)?;
    let Some(Value::Array(pages)) = result.get_mut("pages").map(Value::take) else {
        return Err(malformed.into());
    };
    let page = |(index, mut page): (usize, Value)| {
        let number = page["page_idx"].as_i64().unwrap_or(index as i64);
        let mut blocks = page["blocks"].take();
        drop_images(&mut blocks);
        json!({ "page_idx": number, "blocks": blocks })
    };
    // A page that is not an object has no blocks.
    let pages = pages
        .into_iter()
        .map(|page| if page.is_object() { page } else { json!({}) });
    Ok(pages.enumerate().map(page).collect())
}

/// The app takes pictures from the PDF itself.
fn drop_images(value: &mut Value) {
    match value {
        Value::Array(items) => items.iter_mut().for_each(drop_images),
        Value::Object(fields) => {
            fields.remove("image_base64");
            fields.values_mut().for_each(drop_images);
        }
        _ => {}
    }
}

fn size(folder: &Path) -> u64 {
    let entries = fs::read_dir(folder).into_iter().flatten().flatten();
    entries
        .map(|entry| match entry.metadata() {
            Ok(about) if about.is_dir() => size(&entry.path()),
            Ok(about) if about.is_file() => about.len(),
            _ => 0,
        })
        .sum()
}

fn temporary_variables(folder: &Path) -> [(&'static str, OsString); 3] {
    ["TMP", "TEMP", "TMPDIR"].map(|name| (name, folder.into()))
}

fn words(words: &[&str]) -> Vec<OsString> {
    words.iter().map(Into::into).collect()
}

/// Windows 10 and later ship bsdtar, which also reads zip files.
fn tar() -> PathBuf {
    if cfg!(windows) {
        let system = std::env::var_os("SystemRoot").unwrap_or_else(|| r"C:\Windows".into());
        Path::new(&system).join("System32").join("tar.exe")
    } else {
        "/usr/bin/tar".into()
    }
}

fn unwritable(error: std::io::Error) -> Stop {
    format!("Không ghi được tệp của bộ đọc PDF: {error}").into()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_last_bar() {
        let bar = |name: &str| format!("{name}:  50%|##  | 4/8 [00:02<00:02]\r");
        let both = bar("Layout Predict") + &bar("OCR-det").replace("4/8", "7/9");
        assert_eq!(describe(&both).unwrap(), "Đang đọc PDF: nhận dạng chữ 7/9…");
        for text in ["", "OCR-det: 4/8", "OCR-det:\n4/8 [", "Other: 4/8 ["] {
            assert_eq!(describe(text), None);
        }
    }

    #[test]
    fn every_package_is_pinned_by_hash() {
        let hash = Regex::new(r"(?s)^\S+==\S+.*--hash=sha256:[0-9a-f]{64}").unwrap();
        for list in [
            include_str!("../../../../electron/documents/pdf-engine/win32-x64.txt"),
            include_str!("../../../../electron/documents/pdf-engine/darwin-arm64.txt"),
        ] {
            let list = list.replace("\r\n", "\n").replace("\n ", " ");
            let packages: Vec<&str> = list
                .lines()
                .filter(|line| !line.trim().is_empty())
                .collect();
            assert!(
                packages
                    .iter()
                    .any(|line| line.starts_with("mineru==4.4.6"))
            );
            assert!(packages.iter().all(|line| hash.is_match(line)));
        }
        if let Some(source) = source() {
            assert_eq!(source.sha256.len(), 64);
            assert!(
                source
                    .url
                    .starts_with("https://github.com/astral-sh/uv/releases/download/")
            );
        }
    }
}
