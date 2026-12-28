//! Answers the questions of `rust/compare/go/main.go` with the Rust code.

use std::collections::HashMap;
use std::ffi::OsString;
use std::io::{BufRead, Write};
use std::path::Path;
use std::time::Duration;

use base64::Engine;
use base64::prelude::BASE64_STANDARD as BASE64;
use hyper::StatusCode;
use serde_json::{Value, json};
use tokio::task::JoinHandle;
use vietlatex_compile::archive;
use vietlatex_compile::assets;
use vietlatex_compile::diagnosis;
use vietlatex_compile::docx;
use vietlatex_compile::doi;
use vietlatex_compile::error::{ServiceError, encode};
use vietlatex_compile::http::allowed_origin;
use vietlatex_compile::json;
use vietlatex_compile::layout;
use vietlatex_compile::pdf_cache::{Compiled, PdfCache};
use vietlatex_compile::positions::{self, Positions};
use vietlatex_compile::queue::{Admission, Durations, Permit, Queue};
use vietlatex_compile::request::{CompileRequest, EncodedFile};
use vietlatex_compile::seeds::{self, Data, FileAsset, Seed, Seeds};
use vietlatex_compile::word;
use vietlatex_compile::workers::Workers;
use vietlatex_platform::date;
use vietlatex_platform::find;
use vietlatex_platform::process::{self, Failure};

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
        "command" => command(&serde_json::from_slice(input).unwrap()).await,
        "candidates" => {
            let environment = environment(input);
            json!([
                find::xelatex_candidates(&environment),
                find::pandoc_candidates(&environment)
            ])
        }
        "look-up" => {
            let environment = environment(input);
            let name = environment("ORACLE_NAME").unwrap();
            json!(find::look_up(&environment, &name))
        }
        "workers" => workers(&serde_json::from_slice::<Vec<[u64; 2]>>(input).unwrap()),
        "worker-setting" => {
            let environment = environment(input);
            let setting = |name: &str| environment(name).map(|value| value.into_string().unwrap());
            let report = Workers::new(setting, 16, Some(8 << 30)).report(0);
            json!([report["initial"], report["adaptive"]])
        }
        "pdf-cache" => pdf_cache(&serde_json::from_slice::<Vec<[usize; 3]>>(input).unwrap()),
        "seed-store" => seed_store(&serde_json::from_slice::<Vec<[usize; 3]>>(input).unwrap()),
        "position-store" => {
            position_store(&serde_json::from_slice::<Vec<[usize; 3]>>(input).unwrap())
        }
        "seed-key" => {
            let question: Value = serde_json::from_slice(input).unwrap();
            let text = |value: &Value| value.as_str().unwrap().to_string();
            let files = question["Files"].as_array().unwrap().iter();
            let files: Vec<_> = files
                .map(|file| FileAsset {
                    filename: text(&file[0]),
                    data: Data::Bytes(text(&file[1]).into()),
                })
                .collect();
            json!(BASE64.encode(seeds::key(&text(&question["Latex"]), &files)))
        }
        "auxiliary" => {
            let folder = std::str::from_utf8(input).unwrap();
            json!(seeds::read_auxiliary(Path::new(folder)).ok().map(|files| {
                let digests = files.into_iter();
                digests
                    .map(|(name, data)| [name, positions::digest(&data)])
                    .collect::<Vec<_>>()
            }))
        }
        "positions" => match positions::to_json(input) {
            Some(json) => json!(String::from_utf8(json.to_vec()).unwrap()),
            None => Value::Null,
        },
        "safe-path" => json!(assets::safe_path(std::str::from_utf8(input).unwrap())),
        "validate" => {
            let request = CompileRequest::parse(input).unwrap();
            match assets::validate(&request) {
                Ok(files) => json!(
                    files
                        .iter()
                        .map(|file| [file.filename.clone(), positions::digest(file.data.head())])
                        .collect::<Vec<_>>()
                ),
                Err(error) => json!([error.status.as_u16(), error.message]),
            }
        }
        "compile-key" => {
            let request = CompileRequest::parse(input).unwrap();
            json!(BASE64.encode(assets::compile_key(&request, &date::today())))
        }
        "word-archive" => match docx::validate(input, || true) {
            Ok(_) => json!(""),
            Err(refused) => json!(refused.unwrap()),
        },
        "word-restore" => {
            let mut question: Value = serde_json::from_slice(input).unwrap();
            let archive = BASE64.decode(question["Docx"].as_str().unwrap()).unwrap();
            let entries = archive::entries(&archive).unwrap_or_default();
            let mut ast = question["AST"].take();
            if let Some(metadata) = docx::metadata(&archive, &entries) {
                docx::restore(&mut ast, &metadata);
            }
            ast
        }
        "word-exported" => match json::read_single(input, json::Reader::value) {
            Ok(ast) => json!(
                word::check_exported(&ast)
                    .err()
                    .map_or(String::new(), |error| error.message)
            ),
            Err(_) => Value::Null,
        },
        "doi" => match doi::normalize(std::str::from_utf8(input).unwrap()) {
            Ok(found) => json!([found, doi::escape(found)]),
            Err(_) => Value::Null,
        },
        "print-year" => json!(doi::use_print_year(
            std::str::from_utf8(input).unwrap(),
            2021
        )),
        "latex-error" => {
            let error = diagnosis::latex_error(input);
            let unresolved = diagnosis::unresolved_citations(input).is_some();
            json!([
                error.status.as_u16(),
                error.message,
                error.log,
                error.line,
                unresolved
            ])
        }
        "layout" => {
            let split = input.iter().position(|byte| *byte == 0).unwrap();
            let source = std::str::from_utf8(&input[..split]).unwrap();
            json!(layout::warnings(&input[split + 1..], source))
        }
        _ => panic!("unknown function {function}"),
    }
}

/// The first numbers are the processors and the memory at the start, each pair
/// after them the active workers and the free memory.
fn workers(samples: &[[u64; 2]]) -> Value {
    let known = |bytes: u64| Some(bytes).filter(|bytes| *bytes > 0);
    let [cpus, free] = samples[0];
    let workers = Workers::new(|_| None, cpus as usize, known(free));
    let mut limit = workers.initial();
    let mut limits = vec![limit];
    for &[active, free] in &samples[1..] {
        let next = workers.observe(limit, active as usize, known(free));
        limit = next.unwrap_or(limit);
        limits.push(limit);
    }
    json!([limits, workers.report(limit)])
}

fn key(index: usize) -> [u8; 32] {
    [index as u8; 32]
}

/// Steps are `[0, key, size]` to put a value and `[1, key, _]` to look it up.
fn pdf_cache(steps: &[[usize; 3]]) -> Value {
    let cache = PdfCache::default();
    let mut report = Vec::new();
    for &[step, index, size] in steps {
        let found = if step == 0 {
            let (pdf, layout) = (vec![0; size].into(), size.to_string());
            cache.put(key(index), Compiled { pdf, layout });
            String::new()
        } else {
            let found = cache.get(&key(index));
            found.map_or("-".into(), |found| {
                assert_eq!(found.pdf.len().to_string(), found.layout);
                cache.hit();
                found.layout
            })
        };
        let stats = cache.stats();
        report.push(json!([found, stats.bytes, stats.entries, stats.hits]));
    }
    json!(report)
}

fn seed_store(steps: &[[usize; 3]]) -> Value {
    let store = Seeds::default();
    let mut report = Vec::new();
    for &[step, index, size] in steps {
        let mut found = String::new();
        match step {
            0 => {
                let files = [("document.aux".to_string(), vec![0; size])].into();
                let bibliography = size.to_string();
                let seed = Seed {
                    files,
                    bibliography,
                };
                store.put(key(index), seed);
            }
            1 => {
                let seed = store.get(&key(index));
                found = seed.map_or("-".into(), |seed| seed.bibliography.clone());
            }
            _ => store.forget(&key(index)),
        }
        let (entries, reused) = store.stats();
        report.push(json!([found, entries, reused]));
    }
    json!(report)
}

fn position_store(steps: &[[usize; 3]]) -> Value {
    let store = Positions::default();
    let mut report = Vec::new();
    for &[step, index, size] in steps {
        if step == 0 {
            store.put(index.to_string(), vec![0; size]);
        } else {
            assert_eq!(store.get(&index.to_string()), None);
        }
        report.push(store.stats());
    }
    json!(report)
}

/// The variables of a JSON object, and nothing else.
fn environment(input: &[u8]) -> impl Fn(&str) -> Option<OsString> {
    let values: HashMap<String, String> = serde_json::from_slice(input).unwrap();
    move |name| values.get(name).map(OsString::from)
}

async fn command(question: &Value) -> Value {
    let text = |name: &str| question[name].as_str().unwrap_or_default();
    let number = |name: &str| question[name].as_u64().unwrap_or_default();
    let arguments: Vec<OsString> = question["Arguments"]
        .as_array()
        .unwrap()
        .iter()
        .map(|argument| argument.as_str().unwrap().into())
        .collect();
    let cancelled = async {
        match number("Cancel") {
            0 => std::future::pending().await,
            // The timer of tokio is up to 16 ms late on Windows, as no real
            // caller that leaves would be.
            delay => {
                let (cancel, cancelled) = tokio::sync::oneshot::channel::<()>();
                std::thread::spawn(move || {
                    std::thread::sleep(Duration::from_millis(delay));
                    drop(cancel);
                });
                drop(cancelled.await);
            }
        }
    };
    let result = process::run(
        cancelled,
        text("Executable").as_ref(),
        &arguments,
        Some(Path::new(text("Directory"))).filter(|folder| !folder.as_os_str().is_empty()),
        &[],
        Duration::from_millis(number("Timeout")),
        number("Limit") as usize,
    )
    .await;
    let output = match result {
        Ok(output) => return json!(["done", BASE64.encode(output)]),
        Err(error) => error,
    };
    let message = output.to_string();
    match output {
        Failure::Cancelled => json!(["cancelled"]),
        Failure::Missing => json!(["missing", message]),
        Failure::Timeout { output } => json!(["timeout", BASE64.encode(output), message]),
        Failure::Failed { output, cause } if cause.starts_with("exit status") => {
            json!(["failed", BASE64.encode(output), message])
        }
        Failure::Failed { output, .. } => json!(["error", BASE64.encode(output)]),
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
