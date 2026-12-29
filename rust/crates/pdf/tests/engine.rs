//! Installs and runs the PDF reader with a stand-in for its programs.

use std::fs;
use std::path::PathBuf;
use std::process::Command;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde_json::json;
use sha2::{Digest, Sha256};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;
use tokio_util::sync::CancellationToken;
use vietlatex_pdf::engine::{Engine, Outcome, Settings, Source};

const HELPER: &str = env!("CARGO_BIN_EXE_fake-engine");
const PDF: &[u8] = b"%PDF-1.7\n%%EOF";
const RESULT: &str = r#"{"pages": [
    {"page_idx": 4, "blocks": [{"content": "x", "image_base64": "AAAA", "inside": [{"image_base64": 1}]}]},
    {"blocks": null, "other": 1}, 5, {"page_idx": 1.5}
]}"#;

struct Setup {
    folder: tempfile::TempDir,
    root: PathBuf,
    engine: Engine,
    progress: Mutex<Vec<String>>,
}

impl Setup {
    /// `behave` is what the stand-in does, or the result it gives.
    fn new(behave: &str, change: impl FnOnce(&mut Settings)) -> Self {
        let folder = tempfile::tempdir().unwrap();
        let temporary = folder.path().join("tạm");
        fs::create_dir(&temporary).unwrap();
        let mut settings = Settings {
            source: None,
            needed: 1,
            // A busy computer needs a while before the stand-in says its first word.
            install_silence: Duration::from_secs(3),
            read_silence: Duration::from_secs(3),
        };
        change(&mut settings);
        let engine = Engine::new(&folder.path().join("bộ đọc"), &temporary, settings);
        let root = folder.path().join("bộ đọc/mineru-4.4.6");
        fs::create_dir_all(&root).unwrap();
        fs::write(root.join("behave"), behave).unwrap();
        Self {
            folder,
            root,
            engine,
            progress: Mutex::default(),
        }
    }

    fn installed(behave: &str, change: impl FnOnce(&mut Settings)) -> Self {
        let setup = Self::new(behave, change);
        let scripts = setup.root.join(if cfg!(windows) {
            "venv/Scripts"
        } else {
            "venv/bin"
        });
        fs::create_dir_all(&scripts).unwrap();
        let kit = format!("mineru-kit{}", std::env::consts::EXE_SUFFIX);
        fs::copy(HELPER, scripts.join(kit)).unwrap();
        fs::write(setup.root.join("ready.json"), "{}").unwrap();
        setup
    }

    async fn read(&self) -> Outcome {
        let cancel = CancellationToken::new();
        let say = |text| self.progress.lock().unwrap().push(text);
        self.engine.read(PDF, &cancel, say).await.unwrap()
    }

    async fn failure(&self) -> (String, String) {
        match self.read().await {
            Outcome::Failed { reason, log } => (reason, log),
            other => panic!("{other:?}"),
        }
    }

    fn calls(&self) -> Vec<String> {
        let calls = fs::read_to_string(self.root.join("calls")).unwrap_or_default();
        calls.lines().map(Into::into).collect()
    }

    fn is_clean(&self) -> bool {
        let mut temporary = fs::read_dir(self.folder.path().join("tạm")).unwrap();
        temporary.next().is_none() && !self.root.join("tmp").exists()
    }
}

async fn serve(status: &'static str, archive: Vec<u8>) -> String {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = format!("http://{}/uv", listener.local_addr().unwrap());
    tokio::spawn(async move {
        loop {
            let (mut stream, _) = listener.accept().await.unwrap();
            let mut head = Vec::new();
            while !head.ends_with(b"\r\n\r\n") {
                head.push(stream.read_u8().await.unwrap());
            }
            let length = archive.len();
            let head = format!(
                "HTTP/1.1 {status}\r\nConnection: close\r\nContent-Length: {length}\r\n\r\n"
            );
            let _ = stream.write_all(head.as_bytes()).await;
            let _ = stream.write_all(&archive).await;
        }
    });
    address
}

/// The stand-in, packed as uv is.
fn archive() -> Vec<u8> {
    let folder = tempfile::tempdir().unwrap();
    fs::copy(HELPER, folder.path().join("uv-fake.exe")).unwrap();
    let tar = if cfg!(windows) {
        r"C:\Windows\System32\tar.exe"
    } else {
        "/usr/bin/tar"
    };
    let mut command = Command::new(tar);
    command.args(["-cf", "uv.tar", "uv-fake.exe"]);
    let status = command.current_dir(folder.path()).status().unwrap();
    assert!(status.success());
    fs::read(folder.path().join("uv.tar")).unwrap()
}

fn offer(url: String, archive: &[u8]) -> Option<Source> {
    let hash = Sha256::digest(archive);
    Some(Source {
        url,
        sha256: hash.iter().map(|byte| format!("{byte:02x}")).collect(),
        member: "uv-fake.exe".into(),
        packages: "mineru==4.4.6 --hash=sha256:0",
    })
}

#[tokio::test]
async fn reads_a_pdf_and_cleans_up() {
    let setup = Setup::installed(RESULT, |_| {});
    let expected = vec![
        json!({"page_idx": 4, "blocks": [{"content": "x", "inside": [{}]}]}),
        json!({"page_idx": 1, "blocks": null}),
        json!({"page_idx": 2, "blocks": null}),
        json!({"page_idx": 3, "blocks": null}),
    ];
    assert_eq!(setup.read().await, Outcome::Pages(expected));
    let progress = setup.progress.lock().unwrap();
    assert_eq!(
        *progress,
        [
            "Đang đọc PDF: chuẩn bị…",
            "Đang đọc PDF: nhận dạng công thức 4/8…"
        ]
    );
    assert!(setup.is_clean());
}

#[tokio::test]
async fn a_failing_or_silent_reader_is_reported() {
    let setup = Setup::installed("fail parse", |_| {});
    let (reason, log) = setup.failure().await;
    assert!(
        reason.contains("mineru-kit") && reason.contains("exit status 3"),
        "{reason}"
    );
    assert!(log.contains("something went wrong in parse"), "{log}");
    assert!(setup.is_clean());

    let setup = Setup::installed("wait parse", |_| {});
    let started = Instant::now();
    let silent = "Bộ đọc PDF không phản hồi nên đã được dừng.";
    assert_eq!(setup.failure().await.0, silent);
    assert!(started.elapsed() < Duration::from_secs(10));
    assert!(setup.is_clean());

    for result in ["{", "[]", "{}", r#"{"pages": 5}"#, ""] {
        let setup = Setup::installed(result, |_| {});
        let malformed = "Kết quả đọc PDF không đúng định dạng.";
        assert_eq!(setup.failure().await.0, malformed, "{result}");
        assert!(setup.is_clean());
    }
}

#[tokio::test]
async fn cancelling_stops_it_and_allows_another_read() {
    let setup = Setup::installed("wait parse", |settings| {
        settings.read_silence = Duration::from_secs(60);
    });
    let cancel = CancellationToken::new();
    let started = Instant::now();
    let (outcome, second) = tokio::join!(setup.engine.read(PDF, &cancel, |_| {}), async {
        while setup.calls().is_empty() {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        let second = setup.engine.read(PDF, &cancel, |_| {}).await;
        cancel.cancel();
        second
    });
    assert_eq!(outcome, Ok(Outcome::Cancelled));
    assert!(second.unwrap_err().starts_with("Đang đọc một PDF khác"));
    assert!(started.elapsed() < Duration::from_secs(10));
    assert!(setup.is_clean());
    fs::write(setup.root.join("behave"), r#"{"pages": []}"#).unwrap();
    assert_eq!(setup.read().await, Outcome::Pages(Vec::new()));
}

#[tokio::test]
async fn refuses_what_is_not_a_pdf() {
    let setup = Setup::installed(RESULT, |_| {});
    let cancel = CancellationToken::new();
    let mut late = vec![b' '; 1020];
    late.extend(PDF);
    let mut large = PDF.to_vec();
    large.resize((50 << 20) + 1, 0);
    for pdf in [&b""[..], b"<html>", &late, &large] {
        let result = setup.engine.read(pdf, &cancel, |_| {}).await;
        assert_eq!(result, Err("Tệp PDF vượt 50 MB hoặc không hợp lệ."));
    }
    assert!(setup.calls().is_empty());
}

#[tokio::test]
async fn installs_once_and_goes_on_after_a_failure() {
    let archive = archive();
    let source = offer(serve("200 OK", archive.clone()).await, &archive);
    let setup = Setup::new("fail models", |settings| settings.source = source);
    let question = setup.engine.question(1).unwrap();
    assert!(question.message.starts_with("Cài bộ đọc PDF"));
    let (reason, _) = setup.failure().await;
    assert!(reason.contains("mineru-kit"), "{reason}");
    assert!(!setup.engine.is_ready() && setup.is_clean());
    let steps = ["venv --clear", "pip install", "models download"];
    assert_eq!(setup.calls(), steps);

    // The packages are there, so only the models are fetched again.
    fs::write(setup.root.join("behave"), RESULT).unwrap();
    assert!(matches!(setup.read().await, Outcome::Pages(_)));
    let calls = setup.calls();
    assert_eq!((calls.len(), calls[3].as_str()), (5, steps[2]));
    assert!(calls[4].starts_with("parse "));
    assert!(setup.engine.is_ready() && setup.is_clean());
    let progress = setup.progress.lock().unwrap().join("\n");
    for text in [
        "bước 1/3: tải Python riêng…",
        "bước 2/3: tải thư viện nhận dạng…",
        "bước 3/3: tải mô hình nhận dạng, 0%…",
    ] {
        assert!(progress.contains(text), "{text}");
    }

    assert_eq!(setup.engine.question(30), None);
    let question = setup.engine.question(31).unwrap();
    let long = "PDF có 31 trang, đọc đầy đủ mất khoảng 6 phút hoặc hơn.";
    assert_eq!(question.message, long);
}

#[tokio::test]
async fn a_failed_install_leaves_nothing_ready() {
    for (status, body, needed, message) in [
        ("503 x", &b""[..], 1, "HTTP 503"),
        ("200 OK", b"not the published file", 1, "mã kiểm tra"),
        ("200 OK", b"", u64::MAX, "2,5 GB"),
    ] {
        let source = offer(serve(status, body.to_vec()).await, b"the published file");
        let setup = Setup::new("", |settings| {
            settings.source = source;
            settings.needed = needed;
        });
        let (reason, _) = setup.failure().await;
        assert!(reason.contains(message), "{reason}");
        assert!(!setup.engine.is_ready() && setup.is_clean() && setup.calls().is_empty());
    }
    let nowhere = offer("http://127.0.0.1:1/uv".into(), b"");
    let setup = Setup::new("", |settings| settings.source = nowhere);
    assert!(setup.failure().await.0.contains("Kiểm tra mạng"));
    let setup = Setup::new("", |_| {});
    assert!(!setup.engine.is_available());
    assert!(setup.failure().await.0.contains("chưa có bộ đọc PDF"));
}
