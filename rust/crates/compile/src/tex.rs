//! Finds the TeX programs and runs them so that a document can read and write
//! only its work directory.

use std::ffi::{OsStr, OsString};
use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{Arc, LazyLock, Mutex};
use std::time::Duration;

use hyper::StatusCode;
use regex::bytes::Regex;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use tokio_util::sync::CancellationToken;
use vietlatex_platform::find;
use vietlatex_platform::process::{self, Failure, OUTPUT_LIMIT, Running};

use crate::diagnosis::latex_error;
use crate::error::ServiceError;
use crate::warm::Mode;

pub const TIME_LIMIT: Duration = Duration::from_secs(30);
/// MiKTeX's Biber unpacks thousands of files when it first starts. Stopped
/// midway, the next start would have to do it all again.
const BIBER_TIME_LIMIT: Duration = Duration::from_secs(if cfg!(windows) { 120 } else { 30 });
const SHORT: Duration = Duration::from_secs(5);
const FLAGS: [&str; 6] = [
    "-interaction=nonstopmode",
    "-halt-on-error",
    "-file-line-error",
    "-no-shell-escape",
    "-synctex=1",
    "-no-pdf",
];
const DOCUMENT_LINE: &[u8] = b"document.tex\n";
const DISTRIBUTION: &str = if cfg!(windows) {
    "MiKTeX hoặc TeX Live"
} else {
    "MacTeX hoặc TeX Live"
};
const BIBER_CONFIG: &str = "vietlatex-biber.conf";
/// Read in place of a `biber.conf` of the user, which could run programs.
const BIBER_CONFIG_TEXT: &str = r#"<?xml version="1.0" encoding="UTF-8"?>
<config>
  <mincrossrefs>2</mincrossrefs>
</config>
"#;

/// A bibliography from the network. biblatex passes on only its address, not
/// that the document called it remote.
static REMOTE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"(?i-u)location="remote"|<[^<>]*datasource[^<>]*>[^<]*(?:://|&#)"#).unwrap()
});

/// The settings and folders of this process; tests pass their own.
pub type Variables = Arc<dyn Fn(&str) -> Option<OsString> + Send + Sync>;

/// What is set for a command only.
type Changes = [(&'static str, OsString); 6];

pub struct Tex {
    variables: Variables,
    /// Where XeLaTeX was last; one compile asks several times.
    xelatex: Mutex<Option<PathBuf>>,
}

impl Tex {
    pub fn new(variables: Variables) -> Self {
        Self {
            variables,
            xelatex: Mutex::default(),
        }
    }

    /// The setting `name`, unless it is empty.
    fn setting(&self, name: &str) -> Option<OsString> {
        (self.variables)(name).filter(|value| !value.is_empty())
    }

    /// The container image to run TeX in, when the user chose Docker.
    fn image(&self) -> Option<OsString> {
        let image = || self.setting("VIETLATEX_TEX_IMAGE");
        (self.setting("VIETLATEX_SANDBOX")? == "docker")
            .then(|| image().unwrap_or("vietlatex-tex:local".into()))
    }

    pub fn xelatex(&self) -> Result<PathBuf, Failure> {
        let mut known = self.xelatex.lock().unwrap();
        if !known.as_deref().is_some_and(find::is_executable) {
            *known = self.search();
        }
        known.clone().ok_or(Failure::Missing)
    }

    fn search(&self) -> Option<PathBuf> {
        let bundled = |root: PathBuf| root.join("tex/bin/universal-darwin/xelatex");
        let path = |name| self.setting(name).map(PathBuf::from);
        let named = [
            path("XELATEX_PATH"),
            path("VIETLATEX_RESOURCES_PATH").map(bundled),
            path("VIETLATEX_APP_PATH").map(|root| bundled(root.join("tools"))),
        ];
        named
            .into_iter()
            .flatten()
            .chain(find::xelatex_candidates(&*self.variables))
            .find(|path| path.is_absolute() && find::is_executable(path))
            .or_else(|| find::look_up(&*self.variables, "xelatex".as_ref()))
    }

    /// Where `program` of the same installation as XeLaTeX is, and what to set
    /// for it.
    fn command(&self, program: &str) -> Result<(PathBuf, Changes), Failure> {
        let xelatex = self.xelatex()?;
        let folder = xelatex.parent().unwrap_or(Path::new(""));
        // Nothing listens there, so Biber cannot fetch a source in some way that
        // `refuse_remote` does not know.
        let nowhere = || "http://127.0.0.1:9".into();
        let variables = [
            ("http_proxy", nowhere()),
            ("https_proxy", nowhere()),
            ("ftp_proxy", nowhere()),
            ("no_proxy", "".into()),
            // Files outside the work directory cannot be written, also not
            // where a texmf.cnf allows it.
            ("openout_any", "p".into()),
            ("PATH", self.path_with(folder)),
        ];
        Ok((folder.join(find::executable_name(program)), variables))
    }

    /// Runs `program` to its end.
    async fn run(
        &self,
        cancel: &CancellationToken,
        program: &str,
        arguments: &[OsString],
        directory: &Path,
        time_limit: Duration,
    ) -> Result<(), Failure> {
        if let Some(image) = self.image() {
            return self
                .run_in_docker(cancel, &image, program, arguments, directory)
                .await;
        }
        let (program, variables) = self.command(program)?;
        process::run(
            cancel.cancelled(),
            program.as_os_str(),
            arguments,
            Some(directory),
            &variables,
            time_limit,
            OUTPUT_LIMIT,
        )
        .await
        .map(drop)
    }

    /// PATH with `folder` in it: TeX programs start each other by name, and an
    /// app opened from the Finder or right after an installation lacks it.
    fn path_with(&self, folder: &Path) -> OsString {
        let path = self.setting("PATH").unwrap_or_default();
        // An empty entry would mean the work directory.
        let folders: Vec<_> = std::env::split_paths(&path)
            .filter(|folder| !folder.as_os_str().is_empty())
            .collect();
        if folders.iter().any(|other| same_folder(other, folder)) {
            return path;
        }
        let folders = std::iter::once(folder.to_owned()).chain(folders);
        std::env::join_paths(folders).unwrap_or(path)
    }

    /// Without network, and with nothing but the work directory to write to.
    async fn run_in_docker(
        &self,
        cancel: &CancellationToken,
        image: &OsStr,
        program: &str,
        arguments: &[OsString],
        directory: &Path,
    ) -> Result<(), Failure> {
        let container = container_name(directory);
        let mut mount = OsString::from("type=bind,source=");
        mount.push(directory);
        mount.push(",target=/work");
        let mut all: Vec<OsString> = [
            "run",
            "--name",
            &container,
            "--rm",
            "--pull=never",
            "--network=none",
            "--read-only",
            "--cap-drop=ALL",
            "--security-opt=no-new-privileges",
            "--pids-limit=64",
            "--memory=768m",
            "--cpus=2",
            "--tmpfs",
            "/tmp:rw,size=128m",
            "--mount",
        ]
        .map(OsString::from)
        .into();
        all.extend([mount, "--workdir".into(), "/work".into()]);
        all.extend([image.to_owned(), program.into()]);
        all.extend_from_slice(arguments);
        let result = self.docker(cancel.cancelled(), &all, TIME_LIMIT).await;
        // Stopping the client does not stop its container.
        let remove = ["rm", "--force", &container].map(OsString::from);
        let _ = self.docker(std::future::pending(), &remove, SHORT).await;
        result.map(drop)
    }

    async fn docker(
        &self,
        cancelled: impl Future<Output = ()>,
        arguments: &[OsString],
        time_limit: Duration,
    ) -> Result<Vec<u8>, Failure> {
        let docker = find::look_up(&*self.variables, "docker".as_ref()).ok_or(Failure::Missing)?;
        process::run(
            cancelled,
            docker.as_os_str(),
            arguments,
            None,
            &[],
            time_limit,
            OUTPUT_LIMIT,
        )
        .await
    }

    pub fn warm_mode(&self) -> Mode {
        if self.image().is_some() {
            return Mode::Off;
        }
        let setting = self.setting("VIETLATEX_WARM_TEX").unwrap_or_default();
        Mode::parse(&setting.to_string_lossy())
    }

    /// Starts an XeLaTeX that waits in `directory` for the name of its file.
    pub fn start(&self, directory: &Path) -> Result<Running, Failure> {
        let (program, variables) = self.command("xelatex")?;
        Running::start(
            program.as_os_str(),
            &FLAGS.map(OsString::from),
            Some(directory),
            &variables,
            Stdio::piped(),
        )
    }

    /// One pass over `document.tex`, up to `document.xdv`. Fonts are embedded
    /// once at the end; and XeTeX's own way of starting the PDF driver breaks
    /// on spaces in the path of an app bundle.
    ///
    /// Uses the process in `ready` if there is one. With `another` it leaves
    /// one there, which starts up for the next pass while this one runs.
    pub async fn typeset(
        &self,
        cancel: &CancellationToken,
        directory: &Path,
        ready: &mut Option<Running>,
        another: bool,
    ) -> Result<(), ServiceError> {
        let mut pass = ready.take().filter(|process| !process.has_exited());
        if let Some(process) = &mut pass
            && process.write(DOCUMENT_LINE).await.is_err()
        {
            pass = None;
        }
        if another {
            *ready = self.start(directory).ok();
        }
        let result = match pass {
            Some(process) => process
                .finish(cancel.cancelled(), TIME_LIMIT, OUTPUT_LIMIT)
                .await
                .map(drop),
            None => {
                // The name stays relative: a path may contain ~ or %.
                let name = std::iter::once(&"document.tex");
                let arguments: Vec<_> = FLAGS.iter().chain(name).map(OsString::from).collect();
                self.run(cancel, "xelatex", &arguments, directory, TIME_LIMIT)
                    .await
            }
        };
        result.map_err(failure)
    }

    /// Makes `document.pdf` from `document.xdv`.
    pub async fn convert(
        &self,
        cancel: &CancellationToken,
        directory: &Path,
    ) -> Result<(), ServiceError> {
        let arguments = ["-q", "-E", "-o", "document.pdf", "document.xdv"].map(OsString::from);
        self.run(cancel, "xdvipdfmx", &arguments, directory, TIME_LIMIT)
            .await
            .map_err(failure)
    }

    /// Makes `document.bbl`, with Biber when the pass left a control file.
    pub async fn bibliography(
        &self,
        cancel: &CancellationToken,
        directory: &Path,
    ) -> Result<(), ServiceError> {
        let mut arguments = vec!["document".into()];
        let (program, time_limit) = match std::fs::read(directory.join("document.bcf")) {
            Ok(control) => {
                refuse_remote(&control)?;
                std::fs::write(directory.join(BIBER_CONFIG), BIBER_CONFIG_TEXT).map_err(|_| {
                    ServiceError::new(
                        StatusCode::INTERNAL_SERVER_ERROR,
                        "Không tạo được cấu hình Biber an toàn.",
                    )
                })?;
                // Relative, as Biber misreads folders with accents.
                arguments.insert(0, format!("--configfile={BIBER_CONFIG}").into());
                ("biber", BIBER_TIME_LIMIT)
            }
            Err(error) if error.kind() == ErrorKind::NotFound => ("bibtex", TIME_LIMIT),
            Err(_) => {
                return Err(ServiceError::new(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "Không đọc được dữ liệu tài liệu tham khảo tạm.",
                ));
            }
        };
        self.run(cancel, program, &arguments, directory, time_limit)
            .await
            .map_err(|error| match error {
                Failure::Timeout { .. } => ServiceError::new(
                    StatusCode::GATEWAY_TIMEOUT,
                    format!(
                        "{program} chưa xử lý xong tài liệu tham khảo sau {} giây.",
                        time_limit.as_secs()
                    ),
                ),
                Failure::Missing => ServiceError::new(
                    StatusCode::SERVICE_UNAVAILABLE,
                    format!("Không tìm thấy {program} để xử lý tài liệu tham khảo. APA 7th cần Biber, biblatex-apa và csquotes trong {DISTRIBUTION}."),
                ),
                other => failure(other),
            })
    }

    /// Whether TeX can be used, and which one it is.
    pub async fn report(&self) -> Value {
        if let Some(image) = self.image() {
            let inspect = ["image".into(), "inspect".into(), image.clone()];
            let image = image.to_string_lossy();
            return match self.docker(std::future::pending(), &inspect, SHORT).await {
                Ok(_) => json!({
                    "available": true,
                    "executable": "docker",
                    "version": format!("XeLaTeX — {image}"),
                    "sandbox": "docker",
                }),
                Err(error) => json!({
                    "available": false,
                    "sandbox": "docker",
                    "error": format!("Docker hoặc image {image} chưa sẵn sàng. {error}"),
                }),
            };
        }
        let Ok(xelatex) = self.xelatex() else {
            return json!({
                "available": false,
                "error": format!("Không tìm thấy XeLaTeX. Cài {DISTRIBUTION} rồi khởi động lại ứng dụng."),
            });
        };
        let version = process::run(
            std::future::pending(),
            xelatex.as_os_str(),
            &["--version".into()],
            None,
            &[],
            SHORT,
            OUTPUT_LIMIT,
        )
        .await;
        let executable = xelatex.to_string_lossy();
        match version {
            Ok(output) => json!({
                "available": true,
                "executable": executable,
                "version": first_line(&output),
                "sandbox": "local",
            }),
            Err(error) => json!({
                "available": false,
                "executable": executable,
                "error": error.to_string(),
            }),
        }
    }
}

pub fn first_line(output: &[u8]) -> String {
    let text = String::from_utf8_lossy(output);
    text.trim().lines().next().unwrap_or_default().to_owned()
}

/// Work directories have names of their own, so their containers do too.
fn container_name(directory: &Path) -> String {
    let digest = Sha256::digest(directory.as_os_str().as_encoded_bytes());
    let name: String = digest[..16].iter().map(|b| format!("{b:02x}")).collect();
    format!("vietlatex-{name}")
}

fn same_folder(a: &Path, b: &Path) -> bool {
    // Comparing parts ignores a separator at the end.
    if cfg!(windows) {
        let lower = |path: &Path| PathBuf::from(path.to_string_lossy().to_lowercase());
        lower(a) == lower(b)
    } else {
        a == b
    }
}

/// Biber would download such a source, and documents must not reach out.
fn refuse_remote(control: &[u8]) -> Result<(), ServiceError> {
    if !REMOTE.is_match(control) {
        return Ok(());
    }
    Err(ServiceError::new(
        StatusCode::UNPROCESSABLE_ENTITY,
        "Tài liệu tham khảo tải từ mạng (location=remote) không được hỗ trợ. Hãy thêm tệp .bib vào dự án.",
    ))
}

fn failure(failure: Failure) -> ServiceError {
    match failure {
        // Nobody waits any more, or the backend stops.
        Failure::Cancelled => ServiceError::stopping(),
        Failure::Missing => ServiceError::new(
            StatusCode::SERVICE_UNAVAILABLE,
            format!("Không tìm thấy XeLaTeX. Cài {DISTRIBUTION}, rồi mở lại ứng dụng."),
        ),
        Failure::Timeout { .. } => ServiceError::new(
            StatusCode::GATEWAY_TIMEOUT,
            "Biên dịch vượt quá thời gian 30 giây.",
        ),
        Failure::Failed { output, cause } if output.is_empty() => latex_error(cause.as_bytes()),
        Failure::Failed { output, .. } => latex_error(&output),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recognises_sources_in_the_network() {
        let source = |attributes: &str, name: &str| {
            format!("<bcf:x/>\n<bcf:datasource {attributes}>{name}</bcf:datasource>")
        };
        let file = r#"type="file" datatype="bibtex" glob="false""#;
        for name in [
            "http://a/b.bib",
            "HTTPS://a/b.bib",
            "\n ftp://a",
            "http&#58;//a",
        ] {
            let refused = refuse_remote(source(file, name).as_bytes()).unwrap_err();
            assert_eq!(refused.status.as_u16(), 422, "{name}");
        }
        let remote = r#"type="file" location="remote""#;
        assert!(refuse_remote(source(remote, "a.bib").as_bytes()).is_err());
        for name in ["refs.bib", "nguồn/a &amp; b.bib", "*.bib", ""] {
            assert_eq!(refuse_remote(source(file, name).as_bytes()), Ok(()));
        }
        // An address elsewhere in the control file is no source.
        assert_eq!(refuse_remote(b"<bcf:value>http://a</bcf:value>"), Ok(()));
        assert_eq!(refuse_remote(b""), Ok(()));
    }

    #[test]
    fn path_gets_the_tex_folder_once() {
        let folder = std::env::temp_dir().join("TeX ế");
        let other = std::env::temp_dir().join("other");
        let with = |folders: &[&Path]| {
            let path = std::env::join_paths(folders).unwrap();
            let tex = Tex::new(Arc::new(move |name: &str| {
                (name == "PATH").then(|| path.clone())
            }));
            let path = tex.path_with(&folder);
            std::env::split_paths(&path).collect::<Vec<_>>()
        };
        assert_eq!(with(&[&other]), [folder.as_path(), &other]);
        assert_eq!(with(&[&other, &folder]), [other.as_path(), &folder]);
        assert_eq!(with(&[&folder.join("")]), [folder.join("")]);
        let none = Tex::new(Arc::new(|_: &str| None));
        assert_eq!(none.path_with(&folder), folder.as_os_str());
        let upper = PathBuf::from(folder.to_string_lossy().to_uppercase());
        assert_eq!(same_folder(&folder, &upper), cfg!(windows));
    }
}
