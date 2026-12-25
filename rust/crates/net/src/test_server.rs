//! Answers on this computer in place of the real servers.

use std::sync::{Arc, Mutex};

use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

pub struct Server {
    pub address: String,
    /// The head and the body of each request.
    pub requests: Arc<Mutex<Vec<(String, String)>>>,
}

pub fn answer(status: &str, headers: &str, body: &[u8]) -> Vec<u8> {
    let length = body.len();
    let head = format!(
        "HTTP/1.1 {status}\r\nConnection: close\r\nContent-Length: {length}\r\n{headers}\r\n"
    );
    [head.as_bytes(), body].concat()
}

pub fn ok(body: impl ToString) -> Vec<u8> {
    answer("200 OK", "", body.to_string().as_bytes())
}

/// Sent as it is, then the connection stays silent.
pub fn stuck(start: &str) -> Vec<u8> {
    [start.as_bytes(), STUCK].concat()
}

const STUCK: &[u8] = b"<stuck>";

impl Server {
    /// `reply` gets the path with its query.
    pub async fn start(reply: impl Fn(&str) -> Vec<u8> + Send + Sync + 'static) -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = format!("http://{}", listener.local_addr().unwrap());
        let requests: Arc<Mutex<Vec<_>>> = Arc::default();
        let (seen, reply) = (requests.clone(), Arc::new(reply));
        tokio::spawn(async move {
            loop {
                let (mut stream, _) = listener.accept().await.unwrap();
                let (seen, reply) = (seen.clone(), reply.clone());
                tokio::spawn(async move {
                    let mut head = Vec::new();
                    while !head.ends_with(b"\r\n\r\n") {
                        head.push(stream.read_u8().await.unwrap());
                    }
                    let head = String::from_utf8(head).unwrap();
                    let length = head
                        .lines()
                        .find_map(|line| line.strip_prefix("content-length: "))
                        .map_or(0, |length| length.parse().unwrap());
                    let mut body = vec![0; length];
                    stream.read_exact(&mut body).await.unwrap();
                    let path = head.split(' ').nth(1).unwrap().to_owned();
                    let body = String::from_utf8(body).unwrap();
                    seen.lock().unwrap().push((head, body));
                    let reply = reply(&path);
                    let start = reply.strip_suffix(STUCK);
                    let _ = stream.write_all(start.unwrap_or(&reply)).await;
                    if start.is_some() {
                        // Until the client gives up.
                        let _ = stream.read_u8().await;
                    }
                });
            }
        });
        Self { address, requests }
    }

    pub fn paths(&self) -> Vec<String> {
        let requests = self.requests.lock().unwrap();
        let path = |(head, _): &(String, String)| head.split(' ').nth(1).unwrap().to_owned();
        requests.iter().map(path).collect()
    }
}
