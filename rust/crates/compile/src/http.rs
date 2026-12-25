//! The loopback API: who may call it, how much it reads, and what it answers.

use std::sync::Arc;
use std::time::{Duration, Instant};

use bytes::Bytes;
use http_body_util::{BodyExt, Full};
use hyper::body::Body;
use hyper::header::{
    ALLOW, CACHE_CONTROL, CONTENT_TYPE, HeaderValue, ORIGIN, RETRY_AFTER, X_CONTENT_TYPE_OPTIONS,
};
use hyper::{Method, Request, Response, StatusCode};
use serde_json::{Value, json};
use subtle::ConstantTimeEq;
use tokio_util::sync::CancellationToken;

use crate::budget::{BodyBudget, Reservation};
use crate::error::{ServiceError, encode};
use crate::json::Error as JsonError;
use crate::latex::{Latex, MAX_LATEX_BYTES};
use crate::pandoc::Pandoc;
use crate::pdf_cache::Compiled;
use crate::queue::{Admission, Queue};
use crate::request::{CompileRequest, parse_doi};
use crate::tex::{Tex, Variables};
use crate::workers::Workers;

/// 12 MiB of images and 24 MiB of assets as base64, plus source and framing.
pub const MAX_JSON_BYTES: u64 = 56 << 20;
/// One largest compile body and one smaller request at the same time.
pub const MAX_BYTES_IN_FLIGHT: u64 = 2 * MAX_JSON_BYTES;
const MAX_WORD_DOCUMENT_BYTES: u64 = 25 << 20;
const MAX_WORD_AST_BYTES: u64 = 32 << 20;
const MAX_DOI_BODY_BYTES: u64 = 4096;
const READ_TIMEOUT: Duration = Duration::from_secs(60);
const MAINTENANCE: Duration = Duration::from_secs(5);
/// While nothing compiles, memory is only looked at once a minute: on macOS
/// each look starts a program.
const IDLE_TICKS: u32 = 12;

type Reply = Response<Full<Bytes>>;

#[derive(Clone)]
pub struct Service(Arc<Inner>);

struct Inner {
    token: String,
    started: Instant,
    latex: Latex,
    pandoc: Pandoc,
    word_queue: Queue,
    doi_queue: Queue,
    diagnostics_queue: Queue,
    workers: Workers,
    bodies: BodyBudget,
    stopping: CancellationToken,
    shutdown_requested: CancellationToken,
}

/// A request body, with the places it holds until the handler ends.
struct Heavy {
    body: Vec<u8>,
    /// The body went on past the limit; `body` is its beginning.
    cut_off: bool,
    _reservation: Reservation,
    _admission: Admission,
}

impl Service {
    pub fn new(token: String, workers: Workers, variables: Variables) -> Self {
        Self(Arc::new(Inner {
            token,
            started: Instant::now(),
            latex: Latex::new(Tex::new(variables.clone()), workers.initial()),
            pandoc: Pandoc::new(variables),
            word_queue: Queue::new(1, 2),
            doi_queue: Queue::new(4, 8),
            diagnostics_queue: Queue::new(1, 2),
            workers,
            bodies: BodyBudget::new(MAX_BYTES_IN_FLIGHT),
            stopping: CancellationToken::new(),
            shutdown_requested: CancellationToken::new(),
        }))
    }

    /// Resolves once a client has asked the backend to stop.
    pub async fn shutdown_requested(&self) {
        self.0.shutdown_requested.cancelled().await;
    }

    /// Fits the number of compilers, and of those started ahead of time, to the
    /// free memory until the backend stops.
    pub async fn maintain<F>(self, available: impl Fn() -> F)
    where
        F: Future<Output = Option<u64>>,
    {
        let latex = &self.0.latex;
        let queue = latex.queue();
        latex.warm().refill();
        let mut ticks = tokio::time::interval(MAINTENANCE);
        // A computer that slept needs one look, not all those it missed.
        ticks.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        ticks.tick().await;
        for tick in 1_u32.. {
            tokio::select! {
                () = self.0.stopping.cancelled() => return,
                _ = ticks.tick() => {}
            }
            let stats = queue.stats();
            let busy = stats.active + stats.queued > 0 || latex.warm().is_active();
            if !busy && !tick.is_multiple_of(IDLE_TICKS) {
                continue;
            }
            let available = available().await;
            let stats = queue.stats();
            let workers = &self.0.workers;
            if let Some(limit) = workers.observe(stats.concurrency, stats.active, available) {
                latex.set_workers(limit);
            }
            latex.warm().maintain(Instant::now(), available);
        }
    }

    /// Refuses new work and answers waiting requests with 503.
    pub fn stop(&self) {
        self.0.stopping.cancel();
        self.0.latex.stop();
        for queue in [
            &self.0.word_queue,
            &self.0.doi_queue,
            &self.0.diagnostics_queue,
        ] {
            queue.close();
        }
    }

    /// Resolves once stopped compiles have cleaned up after themselves.
    pub async fn stopped(&self) {
        self.0.latex.stopped().await;
    }

    pub async fn handle<B>(&self, request: Request<B>) -> Reply
    where
        B: Body<Data = Bytes> + Unpin,
    {
        let origin = request.headers().get(ORIGIN);
        if !origin.is_none_or(|origin| allowed_origin(origin.as_bytes())) {
            let error = ServiceError::new(StatusCode::FORBIDDEN, "Nguồn yêu cầu không được phép.");
            return failure(&error);
        }
        let token = request.headers().get("x-vietlatex-token");
        let token = token.map_or(&b""[..], HeaderValue::as_bytes);
        if !bool::from(token.ct_eq(self.0.token.as_bytes())) {
            let error = ServiceError::new(StatusCode::UNAUTHORIZED, "Phiên backend không hợp lệ.");
            return failure(&error);
        }
        if self.0.stopping.is_cancelled() {
            return failure(&ServiceError::stopping());
        }
        tokio::select! {
            biased;
            reply = self.route(request) => reply,
            () = self.0.stopping.cancelled() => failure(&ServiceError::stopping()),
        }
    }

    async fn route<B>(&self, request: Request<B>) -> Reply
    where
        B: Body<Data = Bytes> + Unpin,
    {
        let path = request.uri().path().to_owned();
        let digest = path
            .strip_prefix("/api/positions/")
            .filter(|digest| !digest.is_empty() && !digest.contains('/'));
        let reads = matches!(path.as_str(), "/api/health" | "/api/environment");
        let writes = matches!(
            path.as_str(),
            "/api/compile"
                | "/api/word/import"
                | "/api/word/export"
                | "/api/markdown/import"
                | "/api/markdown/export"
                | "/api/latex/parse"
                | "/api/doi"
                | "/api/shutdown"
        );
        let allow = match request.method() {
            _ if !reads && !writes && digest.is_none() => {
                return plain(StatusCode::NOT_FOUND, "404 page not found\n");
            }
            &Method::GET | &Method::HEAD if !writes => None,
            &Method::POST if writes => None,
            _ if writes => Some("POST"),
            _ => Some("GET, HEAD"),
        };
        if let Some(allow) = allow {
            let mut reply = plain(StatusCode::METHOD_NOT_ALLOWED, "Method Not Allowed\n");
            reply
                .headers_mut()
                .insert(ALLOW, HeaderValue::from_static(allow));
            return reply;
        }
        let word = &self.0.word_queue;
        let result = match path.as_str() {
            "/api/health" => Ok(self.health()),
            "/api/environment" => self.environment().await,
            "/api/shutdown" => {
                self.0.shutdown_requested.cancel();
                Ok(json!({"stopping": true}))
            }
            "/api/compile" => {
                return self
                    .compile(request)
                    .await
                    .map_or_else(|error| failure(&error), pdf);
            }
            "/api/doi" => self.doi(request).await,
            "/api/word/export" => self.word_export(request).await,
            "/api/word/import" => self.other(request, word, MAX_WORD_DOCUMENT_BYTES).await,
            "/api/latex/parse" => self.other(request, word, MAX_LATEX_BYTES as u64).await,
            "/api/markdown/import" | "/api/markdown/export" => {
                self.other(request, word, MAX_WORD_AST_BYTES).await
            }
            _ => return self.positions(digest.unwrap_or_default()).await,
        };
        match result {
            Ok(body) => reply(StatusCode::OK, &body),
            Err(error) => failure(&error),
        }
    }

    async fn positions(&self, digest: &str) -> Reply {
        let (positions, digest) = (self.0.latex.positions().clone(), digest.to_owned());
        let found = tokio::task::spawn_blocking(move || positions.get(&digest)).await;
        let Some(positions) = found.ok().flatten() else {
            return failure(&ServiceError::new(
                StatusCode::NOT_FOUND,
                "Không có vị trí dòng cho PDF này.",
            ));
        };
        let mut reply = Response::new(Full::from(positions));
        let headers = reply.headers_mut();
        headers.insert(CONTENT_TYPE, HeaderValue::from_static("application/json"));
        headers.insert(CACHE_CONTROL, HeaderValue::from_static("no-store"));
        reply
    }

    fn health(&self) -> Value {
        let inner = &self.0;
        let with_waits = |queue: &Queue| {
            let mut report = queue.report();
            report["waitMs"] = queue.waits();
            report
        };
        let mut compiler = inner.latex.report();
        compiler["workers"] = inner
            .workers
            .report(inner.latex.queue().stats().concurrency);
        json!({
            "status": "ok",
            "backend": "rust",
            "compiler": compiler,
            "word": with_waits(&inner.word_queue),
            "doi": inner.doi_queue.report(),
            "diagnostics": inner.diagnostics_queue.report(),
            "system": {
                "cpus": std::thread::available_parallelism().map_or(1, usize::from),
                "uptimeSec": inner.started.elapsed().as_secs(),
                "requestBodyBytesInFlight": inner.bodies.used(),
                "requestBodyBudgetBytes": inner.bodies.limit(),
            },
        })
    }

    async fn environment(&self) -> Result<Value, ServiceError> {
        let _admission = admit(&self.0.diagnostics_queue)?;
        let _permit = self.0.diagnostics_queue.acquire().await?;
        let (compiler, word) = tokio::join!(self.0.latex.tex().report(), self.0.pandoc.report());
        Ok(json!({"compiler": compiler, "word": word}))
    }

    async fn compile<B>(&self, request: Request<B>) -> Result<Compiled, ServiceError>
    where
        B: Body<Data = Bytes> + Unpin,
    {
        let mut heavy = self
            .receive(request, self.0.latex.queue(), MAX_JSON_BYTES)
            .await?;
        let input = heavy.parse(CompileRequest::parse)?;
        // The request keeps its places, but not a second copy of its data.
        heavy.body = Vec::new();
        self.0.latex.compile(input).await
    }

    async fn doi<B>(&self, request: Request<B>) -> Result<Value, ServiceError>
    where
        B: Body<Data = Bytes> + Unpin,
    {
        let heavy = self
            .receive(request, &self.0.doi_queue, MAX_DOI_BODY_BYTES)
            .await?;
        heavy.parse(parse_doi)?;
        Err(not_ported())
    }

    async fn word_export<B>(&self, request: Request<B>) -> Result<Value, ServiceError>
    where
        B: Body<Data = Bytes> + Unpin,
    {
        let heavy = self
            .receive(request, &self.0.word_queue, MAX_JSON_BYTES)
            .await?;
        heavy.parse(|body| crate::json::read_single(body, |reader| reader.skip()))?;
        Err(not_ported())
    }

    async fn other<B>(
        &self,
        request: Request<B>,
        queue: &Queue,
        limit: u64,
    ) -> Result<Value, ServiceError>
    where
        B: Body<Data = Bytes> + Unpin,
    {
        if self.receive(request, queue, limit).await?.cut_off {
            return Err(too_large());
        }
        Err(not_ported())
    }

    /// Admits the request, reserves room for its body, then reads it.
    async fn receive<B>(
        &self,
        request: Request<B>,
        queue: &Queue,
        limit: u64,
    ) -> Result<Heavy, ServiceError>
    where
        B: Body<Data = Bytes> + Unpin,
    {
        let deadline = tokio::time::Instant::now() + READ_TIMEOUT;
        let admission = admit(queue)?;
        let mut incoming = request.into_body();
        let declared = incoming.size_hint().exact();
        if declared.is_some_and(|size| size > limit) {
            return Err(too_large());
        }
        // Without a declared size the body holds the endpoint's maximum.
        let size = declared.unwrap_or(limit);
        let reservation = self.0.bodies.reserve(size).ok_or_else(|| {
            ServiceError::new(
                StatusCode::SERVICE_UNAVAILABLE,
                "Máy chủ đang xử lý nhiều dữ liệu. Vui lòng thử lại sau vài giây.",
            )
        })?;
        let mut body = Vec::with_capacity(declared.unwrap_or(0) as usize);
        let mut cut_off = false;
        while let Some(frame) = tokio::time::timeout_at(deadline, incoming.frame())
            .await
            .map_err(|_| malformed())?
        {
            let Ok(data) = frame.map_err(|_| malformed())?.into_data() else {
                continue;
            };
            let room = limit as usize - body.len();
            body.extend_from_slice(&data[..data.len().min(room)]);
            if data.len() > room {
                cut_off = true;
                break;
            }
        }
        Ok(Heavy {
            body,
            cut_off,
            _reservation: reservation,
            _admission: admission,
        })
    }
}

impl Heavy {
    /// A body past the limit is still "wrong" when its beginning already is.
    fn parse<T>(
        &self,
        parse: impl FnOnce(&[u8]) -> Result<T, JsonError>,
    ) -> Result<T, ServiceError> {
        match parse(&self.body) {
            Err(JsonError::Invalid) => Err(malformed()),
            _ if self.cut_off => Err(too_large()),
            Err(JsonError::Incomplete) => Err(malformed()),
            Ok(value) => Ok(value),
        }
    }
}

fn admit(queue: &Queue) -> Result<Admission, ServiceError> {
    queue.admit().ok_or_else(|| {
        ServiceError::new(
            StatusCode::SERVICE_UNAVAILABLE,
            "Máy chủ đang xử lý đủ số yêu cầu nặng. Vui lòng thử lại sau vài giây.",
        )
    })
}

fn too_large() -> ServiceError {
    ServiceError::new(
        StatusCode::PAYLOAD_TOO_LARGE,
        "Dữ liệu gửi lên vượt quá giới hạn cho phép.",
    )
}

fn malformed() -> ServiceError {
    ServiceError::new(StatusCode::BAD_REQUEST, "Dữ liệu yêu cầu không hợp lệ.")
}

fn not_ported() -> ServiceError {
    ServiceError::new(
        StatusCode::NOT_IMPLEMENTED,
        "Phần này chưa có trong bản Rust.",
    )
}

/// Only http(s) origins of this machine, with an optional port, may call.
pub fn allowed_origin(origin: &[u8]) -> bool {
    if origin.is_empty() {
        return true;
    }
    let origin = origin.to_ascii_lowercase();
    let Some(address) = origin
        .strip_prefix(b"http://")
        .or_else(|| origin.strip_prefix(b"https://"))
    else {
        return false;
    };
    [&b"127.0.0.1"[..], b"localhost", b"[::1]"]
        .iter()
        .filter_map(|host| address.strip_prefix(*host))
        .any(|rest| match rest {
            [] => true,
            [b':', port @ ..] => port.iter().all(u8::is_ascii_digit),
            _ => false,
        })
}

fn reply(status: StatusCode, body: &Value) -> Reply {
    json_reply(status, encode(body))
}

fn json_reply(status: StatusCode, body: Vec<u8>) -> Reply {
    let mut reply = Response::new(Full::from(body));
    *reply.status_mut() = status;
    let headers = reply.headers_mut();
    headers.insert(
        CONTENT_TYPE,
        HeaderValue::from_static("application/json; charset=utf-8"),
    );
    headers.insert(CACHE_CONTROL, HeaderValue::from_static("no-store"));
    reply
}

fn failure(error: &ServiceError) -> Reply {
    let mut reply = json_reply(error.status, error.body());
    if error.status == StatusCode::SERVICE_UNAVAILABLE {
        reply
            .headers_mut()
            .insert(RETRY_AFTER, HeaderValue::from_static("3"));
    }
    reply
}

fn pdf(compiled: Compiled) -> Reply {
    let mut reply = Response::new(Full::from(compiled.pdf));
    let headers = reply.headers_mut();
    headers.insert(CONTENT_TYPE, HeaderValue::from_static("application/pdf"));
    headers.insert(CACHE_CONTROL, HeaderValue::from_static("no-store"));
    if let Ok(layout) = HeaderValue::from_str(&compiled.layout)
        && !layout.is_empty()
    {
        headers.insert("x-vietlatex-layout", layout);
    }
    reply
}

fn plain(status: StatusCode, text: &'static str) -> Reply {
    let mut reply = Response::new(Full::from(text));
    *reply.status_mut() = status;
    let headers = reply.headers_mut();
    headers.insert(
        CONTENT_TYPE,
        HeaderValue::from_static("text/plain; charset=utf-8"),
    );
    headers.insert(X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff"));
    reply
}

#[cfg(test)]
#[path = "http_tests.rs"]
mod tests;
