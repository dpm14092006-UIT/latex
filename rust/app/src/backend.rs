//! Compiles documents and converts files inside the app. It asks the same
//! service a separate backend would run, without a connection between them.

use std::sync::Arc;
use std::time::SystemTime;

use http::header::CONTENT_TYPE;
use http::{HeaderMap, Method, Request};
use http_body_util::{BodyExt, Full};
use serde_json::{Value, json};
use tauri::async_runtime::spawn;
use tokio::sync::OnceCell;
use tokio_util::bytes::Bytes;
use vietlatex_compile::workers::Workers;
use vietlatex_compile::{Service, latex};
use vietlatex_platform::{find, memory};

use crate::workspace::Workspace;

const JSON: &str = "application/json";
const WORD: &str = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const MAX_WORD: usize = 25 << 20;
const MAX_SOURCE: usize = 800 << 10;

/// Nothing outside this process can reach the service.
const TOKEN: &str = "in-process";

#[derive(Default)]
pub struct Backend(OnceCell<Service>);

#[derive(Debug)]
pub struct Failure {
    status: u16,
    /// What the service said: `error`, and maybe `log`, `line` and `missing`.
    said: Value,
}

impl From<Failure> for String {
    fn from(failure: Failure) -> Self {
        let message = failure.said["error"].as_str();
        message.map_or_else(
            || format!("Backend trả về lỗi {}.", failure.status),
            Into::into,
        )
    }
}

impl From<&str> for Failure {
    fn from(message: &str) -> Self {
        Self {
            status: 500,
            said: json!({"error": message}),
        }
    }
}

type Answer = std::result::Result<(HeaderMap, Bytes), Failure>;

impl Backend {
    pub async fn service(&self) -> &Service {
        let start = || async {
            let cpus = std::thread::available_parallelism().map_or(1, usize::from);
            let setting = |name: &str| std::env::var(name).ok();
            let workers = Workers::new(setting, cpus, memory::available().await);
            let service = Service::new(TOKEN.into(), workers, Arc::new(find::environment));
            tauri::async_runtime::spawn_blocking(|| {
                latex::sweep(&std::env::temp_dir(), SystemTime::now());
            });
            spawn(service.clone().maintain(memory::available));
            service
        };
        self.0.get_or_init(start).await
    }

    async fn send(&self, method: Method, path: &str, kind: &str, body: Bytes) -> Answer {
        let request = Request::builder()
            .method(method)
            .uri(path)
            .header("x-vietlatex-token", TOKEN)
            .header(CONTENT_TYPE, kind)
            .body(Full::new(body))
            .map_err(|_| "Yêu cầu không hợp lệ.")?;
        let reply = self.service().await.handle(request).await;
        let (head, body) = reply.into_parts();
        let Ok(body) = body.collect().await;
        let body = body.to_bytes();
        if head.status.is_success() {
            return Ok((head.headers, body));
        }
        Err(Failure {
            status: head.status.as_u16(),
            said: serde_json::from_slice(&body).unwrap_or_default(),
        })
    }

    async fn post(&self, path: &str, kind: &str, body: Bytes) -> crate::Result<Bytes> {
        let (_, body) = self.send(Method::POST, path, kind, body).await?;
        Ok(body)
    }

    /// The compiler and the converter this computer has.
    pub async fn environment(&self) -> crate::Result<Value> {
        let (_, body) = self
            .send(Method::GET, "/api/environment", JSON, Bytes::new())
            .await?;
        serde_json::from_slice(&body).map_err(|error| error.to_string())
    }

    /// Compiles `request`, the JSON the page sends. Pictures and files in it
    /// may be named by their hash; the service says which of them it lacks.
    pub async fn compile(&self, request: Bytes, files: &Workspace) -> (Value, Bytes) {
        match self.compile_with_files(request, files).await {
            Ok((headers, pdf)) => {
                let layout = headers.get("x-vietlatex-layout");
                let layout = layout.and_then(|layout| layout.to_str().ok());
                (json!({"ok": true, "layout": layout}), pdf)
            }
            Err(failure) => {
                let mut said = json!({"ok": false, "status": failure.status});
                for part in ["log", "line"] {
                    if !failure.said[part].is_null() {
                        said[part] = failure.said[part].clone();
                    }
                }
                said["error"] = String::from(failure).into();
                (said, Bytes::new())
            }
        }
    }

    async fn compile_with_files(&self, request: Bytes, files: &Workspace) -> Answer {
        for attempt in 0.. {
            let compiled = self
                .send(Method::POST, "/api/compile", JSON, request.clone())
                .await;
            let missing = match &compiled {
                Err(failure) if attempt < 2 => failure.said["missing"].as_array(),
                _ => None,
            };
            let Some(missing) = missing else {
                return compiled;
            };
            for hash in missing.iter().filter_map(Value::as_str) {
                let Some((_, bytes)) = files.read_file(hash).await else {
                    let name = name_of(&request, hash);
                    let message = format!(
                        "Không đọc được tệp {name} đã lưu trên máy. Hãy thêm lại ảnh hoặc tệp này."
                    );
                    return Err(message.as_str().into());
                };
                let path = format!("/api/files/{hash}");
                self.send(Method::PUT, &path, "application/octet-stream", bytes.into())
                    .await?;
            }
        }
        unreachable!("the last attempt returns")
    }

    /// Where each source line is in a PDF compiled before, as JSON.
    pub async fn positions(&self, digest: &str) -> crate::Result<Bytes> {
        let is_digest = digest.len() == 64 && digest.bytes().all(|byte| byte.is_ascii_hexdigit());
        if !is_digest {
            return Ok(Bytes::new());
        }
        let path = format!("/api/positions/{digest}");
        match self.send(Method::GET, &path, JSON, Bytes::new()).await {
            Ok((_, body)) => Ok(body),
            Err(failure) if failure.status == 404 => Ok(Bytes::new()),
            Err(failure) => Err(failure.into()),
        }
    }

    pub async fn convert(&self, direction: &str, input: Bytes) -> crate::Result<Bytes> {
        let (path, kind) = match direction {
            "import" => ("/api/word/import", WORD),
            "export" => ("/api/word/export", JSON),
            "markdown-import" => ("/api/markdown/import", "text/markdown; charset=utf-8"),
            "markdown-export" => ("/api/markdown/export", JSON),
            _ => return Err("Dữ liệu xuất Word không hợp lệ.".into()),
        };
        if direction == "import" && input.len() > MAX_WORD {
            return Err("Tệp Word vượt 25 MB hoặc không hợp lệ.".into());
        }
        self.post(path, kind, input).await
    }

    pub async fn parse_latex(&self, source: Bytes) -> crate::Result<Bytes> {
        if source.trim_ascii().is_empty() || source.len() > MAX_SOURCE {
            return Err("Mã LaTeX vượt 800 KB hoặc không hợp lệ.".into());
        }
        self.post("/api/latex/parse", "text/plain; charset=utf-8", source)
            .await
    }

    pub async fn look_up_doi(&self, doi: &str) -> crate::Result<Value> {
        if doi.trim().is_empty() || doi.encode_utf16().count() > 400 {
            return Err("DOI không hợp lệ.".into());
        }
        let body = json!({"doi": doi}).to_string().into();
        let found = self.post("/api/doi", JSON, body).await?;
        serde_json::from_slice(&found).map_err(|error| error.to_string())
    }

    /// Ends what runs, and waits until its files are gone.
    pub async fn stop(&self) {
        if let Some(service) = self.0.get() {
            service.stop();
            service.stopped().await;
        }
    }
}

/// The name the document gives the file with this hash.
fn name_of(request: &[u8], hash: &str) -> String {
    let request: Value = serde_json::from_slice(request).unwrap_or_default();
    let wanted = format!("file:{hash}");
    let files = ["images", "assets"].map(|list| request[list].as_array());
    let mut files = files.into_iter().flatten().flatten();
    let file = files.find(|file| file["data"] == wanted.as_str());
    file.and_then(|file| file["filename"].as_str())
        .unwrap_or_default()
        .into()
}
