//! Runs the real program and talks to it over real sockets.

use std::io::{BufRead, BufReader, Read, Write};
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::process::{Child, Command, Output, Stdio};
use std::time::{Duration, Instant};

const TOKEN: &str = "0123456789abcdef0123456789abcdef";

struct Backend {
    child: Child,
    address: SocketAddr,
}

impl Drop for Backend {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

fn command() -> Command {
    let mut command = Command::new(env!("CARGO_BIN_EXE_vietlatex-backend"));
    command
        .arg("--listen=127.0.0.1:0")
        .env("VIETLATEX_API_TOKEN", TOKEN)
        .env_remove("VIETLATEX_PARENT_PID")
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    command
}

fn start(command: &mut Command) -> Backend {
    let mut child = command.spawn().unwrap();
    let mut line = String::new();
    BufReader::new(child.stdout.as_mut().unwrap())
        .read_line(&mut line)
        .unwrap();
    let ready: serde_json::Value = serde_json::from_str(&line).unwrap();
    assert_eq!(ready["event"], "ready");
    let address = ready["address"].as_str().unwrap().parse().unwrap();
    Backend { child, address }
}

impl Backend {
    fn connect(&self) -> TcpStream {
        let stream = TcpStream::connect(self.address).unwrap();
        stream
            .set_read_timeout(Some(Duration::from_secs(20)))
            .unwrap();
        stream
    }

    fn ask(&self, head: &str, body: &[u8]) -> String {
        let mut stream = self.connect();
        write!(stream, "{head} HTTP/1.1\r\nHost: x\r\nConnection: close\r\nX-Vietlatex-Token: {TOKEN}\r\nContent-Length: {}\r\n\r\n", body.len()).unwrap();
        stream.write_all(body).unwrap();
        let mut answer = String::new();
        stream.read_to_string(&mut answer).unwrap();
        answer
    }

    /// Waits for the program to end by itself and returns its log.
    fn ended(mut self, within: Duration) -> String {
        let limit = Instant::now() + within;
        let status = loop {
            if let Some(status) = self.child.try_wait().unwrap() {
                break status;
            }
            assert!(Instant::now() < limit, "the backend did not stop");
            std::thread::sleep(Duration::from_millis(10));
        };
        assert!(status.success());
        let mut log = String::new();
        self.child
            .stderr
            .take()
            .unwrap()
            .read_to_string(&mut log)
            .unwrap();
        log
    }
}

fn refused(command: &mut Command) -> Output {
    let output = command.output().unwrap();
    assert_eq!(output.status.code(), Some(1));
    assert!(output.stdout.is_empty());
    output
}

#[test]
fn needs_a_long_token_and_a_loopback_address() {
    refused(command().env_remove("VIETLATEX_API_TOKEN"));
    refused(command().env("VIETLATEX_API_TOKEN", &TOKEN[1..]));
    refused(command().arg("--listen=0.0.0.0:0"));
    let taken = TcpListener::bind("127.0.0.1:0").unwrap();
    refused(command().arg(format!("--listen={}", taken.local_addr().unwrap())));
}

#[test]
fn announces_itself_once_and_stops_when_asked() {
    let mut backend = start(&mut command());
    assert!(
        backend
            .ask("GET /api/health", b"")
            .starts_with("HTTP/1.1 200 OK\r\n")
    );
    let answer = backend.ask("POST /api/shutdown", b"{}");
    assert!(answer.ends_with("{\"stopping\":true}\n"), "{answer}");
    let mut stdout = backend.child.stdout.take().unwrap();
    assert!(
        backend
            .ended(Duration::from_secs(5))
            .contains("shutdown request")
    );
    let mut rest = String::new();
    stdout.read_to_string(&mut rest).unwrap();
    assert_eq!(rest, "");
}

#[test]
fn an_idle_connection_does_not_delay_stopping() {
    let backend = start(&mut command());
    let idle = backend.connect();
    let mut kept = backend.connect();
    write!(
        kept,
        "GET /api/health HTTP/1.1\r\nHost: x\r\nX-Vietlatex-Token: {TOKEN}\r\n\r\n"
    )
    .unwrap();
    assert!(kept.read(&mut [0; 64]).unwrap() > 0);
    backend.ask("POST /api/shutdown", b"{}");
    backend.ended(Duration::from_secs(3));
    drop((idle, kept));
}

#[test]
fn stops_when_the_parent_is_gone() {
    let mut parent = if cfg!(windows) {
        Command::new("ping")
            .args(["-n", "60", "127.0.0.1"])
            .stdout(Stdio::null())
            .spawn()
    } else {
        Command::new("sleep").arg("60").spawn()
    }
    .unwrap();
    let mut backend = start(command().env("VIETLATEX_PARENT_PID", parent.id().to_string()));
    std::thread::sleep(Duration::from_millis(200));
    assert!(backend.child.try_wait().unwrap().is_none());
    parent.kill().unwrap();
    parent.wait().unwrap();
    assert!(
        backend
            .ended(Duration::from_secs(8))
            .contains("parent process exited")
    );
}

#[cfg(unix)]
#[test]
fn stops_on_signals() {
    for signal in ["-INT", "-TERM"] {
        let backend = start(&mut command());
        let id = backend.child.id().to_string();
        assert!(
            Command::new("kill")
                .args([signal, &id])
                .status()
                .unwrap()
                .success()
        );
        backend.ended(Duration::from_secs(5));
    }
}

/// Reads one answer from a connection that stays open.
fn next_answer(stream: &mut TcpStream) -> (String, String) {
    let mut reader = BufReader::new(stream);
    let mut head = String::new();
    while !head.ends_with("\r\n\r\n") {
        assert!(
            reader.read_line(&mut head).unwrap() > 0,
            "closed after {head:?}"
        );
    }
    let length = head
        .lines()
        .find_map(|line| line.strip_prefix("content-length: "))
        .unwrap();
    let mut body = vec![0; length.parse().unwrap()];
    reader.read_exact(&mut body).unwrap();
    (head, String::from_utf8(body).unwrap())
}

#[test]
fn one_connection_carries_bodies_sent_in_pieces() {
    let backend = start(&mut command());
    let mut stream = backend.connect();
    stream.set_nodelay(true).unwrap();
    let head = |line: &str, size: &str| {
        format!("{line} HTTP/1.1\r\nHost: x\r\nX-Vietlatex-Token: {TOKEN}\r\n{size}\r\n\r\n")
    };
    let send = |stream: &mut TcpStream, pieces: &[&[u8]]| {
        for piece in pieces {
            stream.write_all(piece).unwrap();
            std::thread::sleep(Duration::from_millis(5));
        }
    };

    // "ế" is cut in half between two writes.
    let text = "{\"latex\":\"ế\"}".as_bytes();
    let sized = head(
        "POST /api/compile",
        &format!("Content-Length: {}", text.len()),
    );
    send(&mut stream, &[sized.as_bytes(), &text[..11], &text[11..]]);
    assert!(next_answer(&mut stream).0.starts_with("HTTP/1.1 501 "));

    let chunked = head("POST /api/compile", "Transfer-Encoding: chunked");
    send(
        &mut stream,
        &[
            chunked.as_bytes(),
            b"1\r\n{\r\n",
            b"1\r\n}\r\n",
            b"0\r\n\r\n",
        ],
    );
    let (status, body) = next_answer(&mut stream);
    assert!(status.starts_with("HTTP/1.1 400 ") && body.contains("đang trống"));

    let large = vec![b' '; 5 << 20];
    let sized = head(
        "POST /api/word/import",
        &format!("Content-Length: {}", large.len()),
    );
    send(&mut stream, &[sized.as_bytes(), &large]);
    assert!(next_answer(&mut stream).0.starts_with("HTTP/1.1 501 "));

    send(
        &mut stream,
        &[head("GET /api/health", "Accept: */*").as_bytes()],
    );
    assert!(
        next_answer(&mut stream)
            .1
            .contains("\"requestBodyBytesInFlight\":0")
    );
    drop(stream);
    backend.ask("POST /api/shutdown", b"{}");
    backend.ended(Duration::from_secs(5));
}

#[test]
fn a_request_in_progress_is_answered_when_the_backend_stops() {
    let backend = start(&mut command());
    let mut stream = backend.connect();
    write!(stream, "POST /api/compile HTTP/1.1\r\nHost: x\r\nX-Vietlatex-Token: {TOKEN}\r\nContent-Length: 100\r\n\r\n{{").unwrap();
    while !backend
        .ask("GET /api/health", b"")
        .contains("\"admitted\":1")
    {
        std::thread::sleep(Duration::from_millis(10));
    }
    backend.ask("POST /api/shutdown", b"{}");
    let mut answer = String::new();
    stream.read_to_string(&mut answer).unwrap();
    assert!(
        answer.starts_with("HTTP/1.1 503 ") && answer.contains("retry-after: 3"),
        "{answer}"
    );
    backend.ended(Duration::from_secs(5));
}

// The client is still sending when it is refused; it must get the reason and
// not a reset connection.
#[test]
fn a_refused_upload_still_gets_its_answer() {
    let backend = start(&mut command());
    let body = vec![b'x'; 60 << 20];
    for _ in 0..10 {
        let mut stream = backend.connect();
        let mut sending = stream.try_clone().unwrap();
        let answer = std::thread::scope(|scope| {
            scope.spawn(|| {
                let _ = write!(sending, "POST /api/compile HTTP/1.1\r\nHost: x\r\nX-Vietlatex-Token: {TOKEN}\r\nContent-Length: {}\r\n\r\n", body.len());
                let _ = sending.write_all(&body);
            });
            let mut answer = String::new();
            stream.read_to_string(&mut answer).map(|_| answer)
        });
        assert!(answer.unwrap().starts_with("HTTP/1.1 413 "));
    }
}

#[test]
fn clients_that_leave_give_everything_back() {
    let backend = start(&mut command());
    for _ in 0..50 {
        let mut stream = backend.connect();
        write!(stream, "POST /api/compile HTTP/1.1\r\nHost: x\r\nX-Vietlatex-Token: {TOKEN}\r\nContent-Length: 50000000\r\n\r\n{{").unwrap();
    }
    let limit = Instant::now() + Duration::from_secs(5);
    loop {
        let health = backend.ask("GET /api/health", b"");
        if health.contains("\"requestBodyBytesInFlight\":0") && !health.contains("\"admitted\":1") {
            return;
        }
        assert!(Instant::now() < limit, "{health}");
        std::thread::sleep(Duration::from_millis(20));
    }
}

#[test]
fn a_client_that_sends_no_request_is_dropped() {
    let backend = start(&mut command());
    let mut stream = backend.connect();
    write!(stream, "GET /api/health HTTP/1.1\r\n").unwrap();
    let started = Instant::now();
    let mut answer = Vec::new();
    let _ = stream.read_to_end(&mut answer);
    assert!(
        (9..15).contains(&started.elapsed().as_secs()),
        "{:?}",
        started.elapsed()
    );
}
