//! Answers the questions of `rust/compare/go/main.go` with the Rust code.

use std::io::{BufRead, Write};
use std::time::Duration;

use base64::Engine;
use base64::prelude::BASE64_STANDARD as BASE64;
use hyper::StatusCode;
use serde_json::{Value, json};
use tokio::task::JoinHandle;
use vietlatex_compile::error::{ServiceError, encode};
use vietlatex_compile::http::allowed_origin;
use vietlatex_compile::json;
use vietlatex_compile::queue::{Admission, Durations, Permit, Queue};
use vietlatex_compile::request::{CompileRequest, EncodedFile};

#[tokio::main(flavor = "current_thread")]
async fn main() {
    let mut output = std::io::BufWriter::new(std::io::stdout());
    for line in std::io::stdin().lock().lines() {
        let [function, input]: [String; 2] = serde_json::from_str(&line.unwrap()).unwrap();
        let answer = answer(&function, &BASE64.decode(input).unwrap()).await;
        output.write_all(&encode(&answer)).unwrap();
    }
}

async fn answer(function: &str, input: &[u8]) -> Value {
    match function {
        "compile-request" => CompileRequest::parse(input).map_or(Value::Null, |request| {
            json!([
                BASE64.encode(request.latex),
                files(&request.images),
                files(&request.assets),
                request.fresh
            ])
        }),
        "limited-request" => {
            let cut_off = input.len() > 64;
            match CompileRequest::parse(&input[..input.len().min(64)]) {
                Err(json::Error::Invalid) => json!(400),
                _ if cut_off => json!(413),
                Err(json::Error::Incomplete) => json!(400),
                Ok(_) => json!(200),
            }
        }
        "origin" => json!(allowed_origin(input)),
        "error-body" => {
            let text = String::from_utf8(input.to_vec()).unwrap();
            let mut error = ServiceError::new(StatusCode::UNPROCESSABLE_ENTITY, text.clone());
            error.log = text;
            error.line = 7;
            json!(BASE64.encode(error.body()))
        }
        "durations" => {
            let samples: Vec<u64> = serde_json::from_slice(input).unwrap();
            let mut durations = Durations::default();
            for sample in samples {
                durations.add(Duration::from_nanos(sample));
            }
            durations.report()
        }
        "queue" => json!(queue(&serde_json::from_slice::<Vec<[usize; 2]>>(input).unwrap()).await),
        _ => panic!("unknown function {function}"),
    }
}

fn files(files: &[EncodedFile]) -> Vec<[String; 2]> {
    files
        .iter()
        .map(|file| [BASE64.encode(&file.filename), BASE64.encode(&file.data)])
        .collect()
}

enum Client {
    Waiting(JoinHandle<Result<Permit, ServiceError>>),
    Running(#[allow(dead_code, reason = "held until released")] Permit),
    Done(&'static str),
}

async fn queue(steps: &[[usize; 2]]) -> Vec<String> {
    let queue = Queue::new(steps[0][0], steps[0][1]);
    let mut clients: Vec<Client> = Vec::new();
    let mut admitted: Vec<Admission> = Vec::new();
    let mut report = Vec::new();
    for &[step, value] in &steps[1..] {
        match step {
            0 => {
                let queue = queue.clone();
                clients.push(Client::Waiting(tokio::spawn(async move {
                    queue.acquire().await
                })));
            }
            1 if matches!(clients.get(value), Some(Client::Running(_))) => {
                clients[value] = Client::Done("finished");
            }
            2 => {
                if let Some(Client::Waiting(task)) = clients.get(value) {
                    task.abort();
                    clients[value] = Client::Done("cancelled");
                }
            }
            3 => queue.set_limit(value),
            4 => admitted.extend(queue.admit()),
            5 => drop(admitted.pop()),
            6 => queue.close(),
            _ => {}
        }
        // One thread runs everything, so a few turns let every task answer.
        for _ in 0..4 {
            tokio::task::yield_now().await;
        }
        for client in &mut clients {
            if let Client::Waiting(task) = client
                && task.is_finished()
            {
                *client = match task.await.unwrap() {
                    Ok(permit) => Client::Running(permit),
                    Err(_) => Client::Done("refused"),
                };
            }
        }
        let stats = queue.stats();
        let mut line = format!(
            "{} {} {} {} {} {} {}",
            stats.active,
            stats.queued,
            stats.concurrency,
            stats.admitted,
            stats.completed,
            stats.rejected_queue,
            stats.rejected_admission
        );
        for client in &clients {
            line.push(' ');
            line.push_str(match client {
                Client::Waiting(_) => "waiting",
                Client::Running(_) => "running",
                Client::Done(state) => state,
            });
        }
        report.push(line);
    }
    report
}
