use std::convert::Infallible;
use std::pin::Pin;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::task::{Context, Poll};

use hyper::body::{Frame, SizeHint};

use super::*;

const TOKEN: &str = "0123456789abcdef0123456789abcdef";

/// A body that counts what the handler reads and may hide its size or stall.
#[derive(Clone, Default)]
struct Source {
    chunks: Vec<Bytes>,
    declared: Option<u64>,
    stalls: bool,
    read: Arc<AtomicUsize>,
}

impl Source {
    fn sized(body: impl Into<Bytes>) -> Self {
        let body = body.into();
        Self {
            declared: Some(body.len() as u64),
            chunks: vec![body],
            ..Self::default()
        }
    }

    fn chunked(chunks: Vec<Bytes>) -> Self {
        Self {
            chunks: chunks.into_iter().rev().collect(),
            ..Self::default()
        }
    }
}

impl Body for Source {
    type Data = Bytes;
    type Error = Infallible;

    fn poll_frame(
        mut self: Pin<&mut Self>,
        _: &mut Context<'_>,
    ) -> Poll<Option<Result<Frame<Bytes>, Infallible>>> {
        match self.chunks.pop() {
            Some(chunk) => {
                self.read.fetch_add(chunk.len(), Ordering::Relaxed);
                Poll::Ready(Some(Ok(Frame::data(chunk))))
            }
            None if self.stalls => Poll::Pending,
            None => Poll::Ready(None),
        }
    }

    fn size_hint(&self) -> SizeHint {
        self.declared
            .map_or_else(SizeHint::new, SizeHint::with_exact)
    }
}

fn request(method: Method, path: &str, body: Source) -> Request<Source> {
    Request::builder()
        .method(method)
        .uri(path)
        .header("x-vietlatex-token", TOKEN)
        .body(body)
        .unwrap()
}

fn service() -> Service {
    let workers = Workers::new(|_| None, 16, Some(8 << 30));
    // No TeX is found here; `tests/compile.rs` has one.
    let variables = Arc::new(|name: &str| (name == "SystemDrive").then(|| "none".into()));
    Service::new(TOKEN.to_string(), workers, variables)
}

async fn answer(service: &Service, request: Request<Source>) -> (StatusCode, String) {
    let reply = service.handle(request).await;
    let status = reply.status();
    let retry = reply
        .headers()
        .get(RETRY_AFTER)
        .is_some_and(|value| value == "3");
    assert_eq!(retry, status == StatusCode::SERVICE_UNAVAILABLE);
    let body = reply.into_body().collect().await.unwrap().to_bytes();
    (status, String::from_utf8(body.to_vec()).unwrap())
}

async fn post(service: &Service, path: &str, body: Source) -> (StatusCode, String) {
    answer(service, request(Method::POST, path, body)).await
}

fn assert_idle(service: &Service) {
    let inner = &service.0;
    assert_eq!(inner.bodies.used(), 0);
    for queue in [
        inner.latex.queue(),
        inner.word.queue(),
        &inner.doi_queue,
        &inner.diagnostics_queue,
    ] {
        let stats = queue.stats();
        assert_eq!((stats.admitted, stats.active, stats.queued), (0, 0, 0));
    }
}

const POSTS: [(&str, u64); 7] = [
    ("/api/compile", MAX_JSON_BYTES),
    ("/api/word/import", word::MAX_DOCUMENT_BYTES as u64),
    ("/api/word/export", MAX_JSON_BYTES),
    ("/api/markdown/import", word::MAX_AST_BYTES as u64),
    ("/api/markdown/export", word::MAX_AST_BYTES as u64),
    ("/api/latex/parse", MAX_LATEX_BYTES as u64),
    ("/api/doi", MAX_DOI_BODY_BYTES),
];

fn queue_of<'a>(service: &'a Service, path: &str) -> &'a Queue {
    match path {
        "/api/compile" => service.0.latex.queue(),
        "/api/doi" => &service.0.doi_queue,
        "/api/environment" => &service.0.diagnostics_queue,
        _ => service.0.word.queue(),
    }
}

#[test]
fn only_origins_of_this_machine_are_allowed() {
    for origin in [
        "",
        "http://127.0.0.1",
        "http://127.0.0.1:5173",
        "https://LOCALHOST",
        "HTTP://localhost:3000",
        "http://[::1]:8080",
        "http://localhost:",
    ] {
        assert!(allowed_origin(origin.as_bytes()), "{origin}");
    }
    for origin in [
        "null",
        "file://localhost",
        "http://evil.com",
        "http://localhost.evil.com",
        "http://localhosts",
        "http://user@localhost",
        "http://@localhost",
        "http://localhost/",
        "http://localhost?",
        "http://localhost#",
        "http://127.0.0.1:5173/api",
        "http://localhost:80:90",
        "http://localhost:8a",
        "http://::1",
        "http://[::1]x",
        "http:localhost",
        "//localhost",
        "http://",
        " http://localhost",
        "http://127.0.0.2",
        "http://127.1",
        "http://localhost\0",
        "http://loc%61lhost",
    ] {
        assert!(!allowed_origin(origin.as_bytes()), "{origin}");
    }
    assert!(!allowed_origin(b"http://localhost\xff"));
}

#[tokio::test]
async fn checks_the_origin_before_the_token_before_the_lifecycle() {
    let service = service();
    let ask = |origin: Option<&'static str>, token: Option<String>| {
        let mut request = Request::get("/api/health");
        if let Some(origin) = origin {
            request = request.header(ORIGIN, origin);
        }
        if let Some(token) = token {
            request = request.header("X-Vietlatex-Token", token);
        }
        let service = service.clone();
        async move {
            answer(&service, request.body(Source::default()).unwrap())
                .await
                .0
        }
    };
    let wrong = [
        None,
        Some(String::new()),
        Some(TOKEN[1..].to_string()),
        Some(format!("{TOKEN}0")),
        Some(TOKEN.to_uppercase()),
        Some(format!("{}e", &TOKEN[..31])),
    ];
    assert_eq!(
        ask(Some("http://evil.com"), None).await,
        StatusCode::FORBIDDEN
    );
    for token in wrong.clone() {
        assert_eq!(ask(None, token).await, StatusCode::UNAUTHORIZED);
    }
    assert_eq!(
        ask(Some("http://localhost:1"), Some(TOKEN.into())).await,
        StatusCode::OK
    );
    service.stop();
    assert_eq!(
        ask(Some("http://evil.com"), Some(TOKEN.into())).await,
        StatusCode::FORBIDDEN
    );
    for token in wrong {
        assert_eq!(ask(None, token).await, StatusCode::UNAUTHORIZED);
    }
    assert_eq!(
        ask(None, Some(TOKEN.into())).await,
        StatusCode::SERVICE_UNAVAILABLE
    );
}

#[tokio::test]
async fn unknown_paths_and_methods_are_refused_unread() {
    let service = service();
    for path in [
        "/",
        "/api",
        "/api/",
        "/api/health/",
        "/API/health",
        "/api/positions/",
        "/api/positions/a/b",
        "/api/compile2",
    ] {
        let body = Source::sized("x");
        let read = body.read.clone();
        assert_eq!(
            post(&service, path, body).await.0,
            StatusCode::NOT_FOUND,
            "{path}"
        );
        assert_eq!(read.load(Ordering::Relaxed), 0);
    }
    for (path, _) in POSTS {
        assert_eq!(
            answer(&service, request(Method::GET, path, Source::default()))
                .await
                .0,
            StatusCode::METHOD_NOT_ALLOWED
        );
    }
    for path in ["/api/health", "/api/environment", "/api/positions/abc"] {
        for method in [Method::POST, Method::DELETE, Method::OPTIONS] {
            assert_eq!(
                answer(&service, request(method, path, Source::default()))
                    .await
                    .0,
                StatusCode::METHOD_NOT_ALLOWED
            );
        }
    }
    assert_eq!(
        answer(
            &service,
            request(Method::GET, "/api/positions/abc", Source::default())
        )
        .await
        .0,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        answer(
            &service,
            request(Method::HEAD, "/api/health", Source::default())
        )
        .await
        .0,
        StatusCode::OK
    );
}

#[tokio::test]
async fn a_full_queue_refuses_before_reading() {
    let service = service();
    for (path, method) in POSTS
        .map(|(path, _)| (path, Method::POST))
        .into_iter()
        .chain([("/api/environment", Method::GET)])
    {
        let queue = queue_of(&service, path);
        let stats = queue.stats();
        let held: Vec<_> = (0..stats.concurrency + stats.max_queue)
            .map(|_| queue.admit().unwrap())
            .collect();
        let body = Source::sized("{}");
        let read = body.read.clone();
        let (status, text) = answer(&service, request(method, path, body)).await;
        assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE, "{path}");
        assert!(text.contains("đủ số yêu cầu nặng"));
        assert_eq!(read.load(Ordering::Relaxed), 0);
        drop(held);
    }
    assert_idle(&service);
}

#[tokio::test]
async fn declared_sizes_are_checked_before_reading() {
    let service = service();
    for (path, limit) in POSTS {
        let mut body = Source::sized("{}");
        body.declared = Some(limit + 1);
        let read = body.read.clone();
        assert_eq!(
            post(&service, path, body).await.0,
            StatusCode::PAYLOAD_TOO_LARGE,
            "{path}"
        );
        assert_eq!(read.load(Ordering::Relaxed), 0);
    }
    assert_idle(&service);
}

#[tokio::test]
async fn every_limit_is_exact_for_bodies_of_unknown_size() {
    let service = service();
    for (path, limit) in POSTS {
        // Valid JSON for the routes that parse it: "{" spaces "}".
        let filled = |length: u64| {
            let mut bytes = vec![b' '; length as usize];
            bytes[0] = b'{';
            bytes[length as usize - 1] = b'}';
            let bytes = Bytes::from(bytes);
            let half = bytes.len() / 2;
            Source::chunked(vec![bytes.slice(..half), bytes.slice(half..)])
        };
        for length in [limit - 1, limit] {
            let status = post(&service, path, filled(length)).await.0;
            assert_ne!(status, StatusCode::PAYLOAD_TOO_LARGE, "{path} {length}");
        }
        assert_eq!(
            post(&service, path, filled(limit + 1)).await.0,
            StatusCode::PAYLOAD_TOO_LARGE,
            "{path}"
        );
    }
    assert_idle(&service);
}

#[tokio::test]
async fn an_oversized_body_that_is_already_wrong_is_malformed() {
    let service = service();
    let body =
        |start: &'static str| Source::chunked(vec![start.into(), Bytes::from(vec![b' '; 5000])]);
    assert_eq!(
        post(&service, "/api/doi", body("{x")).await.0,
        StatusCode::BAD_REQUEST
    );
    assert_eq!(
        post(&service, "/api/doi", body("{} x")).await.0,
        StatusCode::BAD_REQUEST
    );
    assert_eq!(
        post(&service, "/api/doi", body("{}")).await.0,
        StatusCode::PAYLOAD_TOO_LARGE
    );
    assert_eq!(
        post(&service, "/api/doi", body("{")).await.0,
        StatusCode::PAYLOAD_TOO_LARGE
    );
}

#[tokio::test]
async fn bodies_in_flight_share_one_budget() {
    let service = service();
    let waiting = |declared: Option<u64>| {
        let mut body = Source::sized("");
        body.declared = declared;
        body.stalls = true;
        let service = service.clone();
        tokio::spawn(async move { post(&service, "/api/compile", body).await.0 })
    };
    let first = waiting(Some(MAX_JSON_BYTES));
    let second = waiting(None);
    while service.0.bodies.used() < MAX_BYTES_IN_FLIGHT {
        tokio::task::yield_now().await;
    }
    let body = Source::sized("{}");
    let read = body.read.clone();
    let (status, text) = post(&service, "/api/doi", body).await;
    assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
    assert!(text.contains("nhiều dữ liệu"));
    assert_eq!(read.load(Ordering::Relaxed), 0);
    // The clients leave: their futures are dropped with everything they hold.
    first.abort();
    second.abort();
    assert!(first.await.is_err() && second.await.is_err());
    assert_idle(&service);
}

#[tokio::test(start_paused = true)]
async fn a_body_that_never_ends_is_given_up_after_a_minute() {
    let service = service();
    let started = tokio::time::Instant::now();
    let mut body = Source::chunked(vec!["{".into()]);
    body.stalls = true;
    assert_eq!(
        post(&service, "/api/compile", body).await.0,
        StatusCode::BAD_REQUEST
    );
    assert_eq!(started.elapsed().as_secs(), 60);
    assert_idle(&service);
}

#[tokio::test]
async fn compile_checks_its_source() {
    let service = service();
    let source = |length: usize| Source::sized(format!("{{\"latex\":\"{}\"}}", "x".repeat(length)));
    let limit = MAX_LATEX_BYTES;
    for body in ["null", "{}", r#"{"latex":" \t\u00a0\u2003\n"}"#] {
        let (status, text) = post(&service, "/api/compile", Source::sized(body)).await;
        assert_eq!(
            (status, text.contains("đang trống")),
            (StatusCode::BAD_REQUEST, true),
            "{body}"
        );
    }
    for body in ["", "x", "[]", r#"{"latex":"a"} {}"#, r#"{"latex":"a""#] {
        let (status, text) = post(&service, "/api/compile", Source::sized(body)).await;
        assert_eq!(
            (status, text.contains("không hợp lệ")),
            (StatusCode::BAD_REQUEST, true),
            "{body}"
        );
    }
    assert_eq!(
        post(&service, "/api/compile", source(limit)).await.0,
        StatusCode::SERVICE_UNAVAILABLE
    );
    let (status, text) = post(&service, "/api/compile", source(limit + 1)).await;
    assert_eq!(
        (status, text.contains("800 KB")),
        (StatusCode::PAYLOAD_TOO_LARGE, true)
    );
    assert_idle(&service);
}

#[tokio::test]
async fn stopping_answers_requests_that_wait() {
    let service = service();
    let _running = service.0.diagnostics_queue.acquire().await.unwrap();
    let queued = {
        let service = service.clone();
        tokio::spawn(async move {
            answer(
                &service,
                request(Method::GET, "/api/environment", Source::default()),
            )
            .await
        })
    };
    let mut body = Source::sized("");
    body.stalls = true;
    let reading = {
        let service = service.clone();
        tokio::spawn(async move { post(&service, "/api/compile", body).await })
    };
    while service.0.diagnostics_queue.stats().queued == 0
        || service.0.latex.queue().stats().admitted == 0
    {
        tokio::task::yield_now().await;
    }
    service.stop();
    service.stop();
    for waiting in [queued, reading] {
        let (status, text) = waiting.await.unwrap();
        assert_eq!(
            (status, text.contains("đang dừng")),
            (StatusCode::SERVICE_UNAVAILABLE, true)
        );
    }
}

#[tokio::test]
async fn shutdown_can_be_asked_for_twice() {
    let service = service();
    for _ in 0..2 {
        let (status, text) = post(&service, "/api/shutdown", Source::sized("{}")).await;
        assert_eq!(
            (status, text.as_str()),
            (StatusCode::OK, "{\"stopping\":true}\n")
        );
    }
    service.shutdown_requested().await;
}

#[tokio::test]
async fn health_reports_queues_and_the_budget() {
    let service = service();
    let _permit = service.0.word.queue().acquire().await.unwrap();
    let _body = service.0.bodies.reserve(5).unwrap();
    let (status, text) = answer(
        &service,
        request(Method::GET, "/api/health", Source::default()),
    )
    .await;
    let health: Value = serde_json::from_str(&text).unwrap();
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        (&health["status"], &health["backend"]),
        (&json!("ok"), &json!("rust"))
    );
    assert_eq!(health["word"]["active"], 1);
    assert_eq!(health["word"]["waitMs"]["count"], 1);
    assert_eq!(health["system"]["requestBodyBytesInFlight"], 5);
    assert_eq!(health["system"]["requestBodyBudgetBytes"], 112 << 20);
    assert_eq!(
        (&health["doi"]["concurrency"], &health["doi"]["maxQueue"]),
        (&json!(4), &json!(8))
    );
}

#[tokio::test]
async fn positions_of_a_known_pdf_are_answered() {
    let service = service();
    let compressed = {
        use std::io::Write;
        let level = flate2::Compression::fast();
        let mut encoder = flate2::write::GzEncoder::new(Vec::new(), level);
        encoder
            .write_all(b"Input:1:document.tex\n{1\nx1,7:0,0\n}\n")
            .unwrap();
        encoder.finish().unwrap()
    };
    service.0.latex.positions().put("abc".into(), compressed);
    service.0.latex.positions().put("damaged".into(), vec![1]);
    let get = |path: &str| request(Method::GET, path, Source::default());
    let reply = service.handle(get("/api/positions/abc")).await;
    assert_eq!(reply.headers()[CONTENT_TYPE], "application/json");
    assert_eq!(reply.headers()[CACHE_CONTROL], "no-store");
    let body = reply.into_body().collect().await.unwrap().to_bytes();
    assert_eq!(body, r#"{"lines":[[7,1,72]]}"#);
    for path in ["/api/positions/abd", "/api/positions/damaged"] {
        let (status, _) = answer(&service, get(path)).await;
        assert_eq!(status, StatusCode::NOT_FOUND);
    }
}

#[tokio::test(start_paused = true)]
async fn maintenance_follows_memory_and_rests_while_idle() {
    let service = service();
    let looks = Arc::new(AtomicUsize::new(0));
    let free = Arc::new(AtomicUsize::new(0));
    let running = tokio::spawn({
        let (service, looks, free) = (service.clone(), looks.clone(), free.clone());
        async move {
            let available = || {
                looks.fetch_add(1, Ordering::Relaxed);
                std::future::ready(Some(free.load(Ordering::Relaxed) as u64))
            };
            service.maintain(available).await;
        }
    });
    let limit = || service.0.latex.queue().stats().concurrency;
    let wait = |seconds: u64| tokio::time::sleep(Duration::from_millis(seconds * 1000 + 1));
    wait(0).await;
    assert_eq!(limit(), 8);
    wait(59).await;
    assert_eq!(looks.load(Ordering::Relaxed), 0);
    wait(1).await;
    assert_eq!(looks.load(Ordering::Relaxed), 1);
    let permit = service.0.latex.queue().acquire().await.unwrap();
    wait(5).await;
    assert_eq!((looks.load(Ordering::Relaxed), limit()), (2, 1));
    free.store(8 << 30, Ordering::Relaxed);
    wait(30).await;
    assert_eq!(limit(), 3);
    let report = service.health();
    assert_eq!(report["compiler"]["workers"]["limit"], 3);
    assert_eq!(report["compiler"]["workers"]["changes"], 3);
    drop(permit);
    service.stop();
    running.await.unwrap();
}
