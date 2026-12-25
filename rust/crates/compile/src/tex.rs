//! Finds the TeX programs and runs them so that a document can read and write
//! only its work directory.

use std::ffi::{OsStr, OsString};
use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;

use hyper::StatusCode;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use tokio_util::sync::CancellationToken;
use vietlatex_platform::find;
use vietlatex_platform::process::{self, Failure, OUTPUT_LIMIT};

use crate::diagnosis::latex_error;
use crate::error::ServiceError;

const TIME_LIMIT: Duration = Duration::from_secs(30);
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

type Variables = Box<dyn Fn(&str) -> Option<OsString> + Send + Sync>;

pub struct Tex {
    variables: Variables,
    /// Where XeLaTeX was last; one compile asks several times.
    xelatex: Mutex<Option<PathBuf>>,
}

impl Tex {
    /// `variables` are the settings and folders of this process.
    pub fn new(variables: impl Fn(&str) -> Option<OsString> + Send + Sync + 'static) -> Self {
        Self {
            variables: Box::new(variables),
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

    fn xelatex(&self) -> Result<PathBuf, Failure> {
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
            .chain(find::xelatex_candidates(&self.variables))
            .find(|path| path.is_absolute() && find::is_executable(path))
            .or_else(|| find::look_up(&self.variables, "xelatex".as_ref()))
    }

    /// Runs `program` of the TeX installation that XeLaTeX belongs to.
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
        let xelatex = self.xelatex()?;
        let folder = xelatex.parent().unwrap_or(Path::new(""));
        let variables = [
            // Files outside the work directory cannot be written, also not
            // where a texmf.cnf allows it.
            ("openout_any", "p".into()),
            ("PATH", self.path_with(folder)),
        ];
        process::run(
            cancel.cancelled(),
            folder.join(find::executable_name(program)).as_os_str(),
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
        let folders: Vec<_> = std::env::split_paths(&path).collect();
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
        let docker = find::look_up(&self.variables, "docker".as_ref()).ok_or(Failure::Missing)?;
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

    /// One pass over `document.tex`, up to `document.xdv`. Fonts are embedded
    /// once at the end; and XeTeX's own way of starting the PDF driver breaks
    /// on spaces in the path of an app bundle.
    pub async fn typeset(
        &self,
        cancel: &CancellationToken,
        directory: &Path,
    ) -> Result<(), ServiceError> {
        // The name stays relative: a path may contain ~ or %.
        let arguments: Vec<_> = FLAGS
            .iter()
            .chain(&["document.tex"])
            .map(OsString::from)
            .collect();
        self.run(cancel, "xelatex", &arguments, directory, TIME_LIMIT)
            .await
            .map_err(failure)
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
                "version": String::from_utf8_lossy(&output).trim().lines().next().unwrap_or(""),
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
    if memchr::memmem::find(control, br#"location="remote""#).is_none() {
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
