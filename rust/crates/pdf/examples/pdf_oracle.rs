//! Answers one question per line, for `compare/pdf.mjs`.

use std::cell::RefCell;
use std::fs;
use std::io::{BufRead, Write, stdin, stdout};
use std::path::Path;
use std::time::Instant;

use serde_json::{Value, json};
use tokio_util::sync::CancellationToken;
use vietlatex_pdf::cache::{Limits, PdfCache};
use vietlatex_pdf::engine::{Engine, Outcome, Settings};
use vietlatex_pdf::window::{Bounds, check, default_size, title};

fn main() {
    let mut cache = PdfCache::new("", Limits::default());
    for line in stdin().lock().lines() {
        let question: Value = serde_json::from_str(&line.unwrap()).unwrap();
        let started = Instant::now();
        let answer = answer(&question, &mut cache);
        let elapsed = started.elapsed().as_secs_f64() * 1000.0;
        let mut out = stdout().lock();
        writeln!(out, "{}", json!({ "answer": answer, "elapsed": elapsed })).unwrap();
        out.flush().unwrap();
    }
}

fn bounds(value: &Value) -> Bounds {
    let side = |name: &str| value[name].as_f64().unwrap_or(f64::NAN);
    Bounds {
        x: side("x"),
        y: side("y"),
        width: side("width"),
        height: side("height"),
    }
}

/// Reads a PDF with a reader that is installed already.
fn read(folder: &Path, temporary: &Path, pages: u32) -> Value {
    let engine = Engine::new(folder, temporary, Settings::default());
    let progress = RefCell::new(Vec::new());
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .unwrap();
    let cancel = CancellationToken::new();
    let say = |text| progress.borrow_mut().push(text);
    let outcome = runtime.block_on(engine.read(b"%PDF-1.7", &cancel, say));
    let pages_read = match outcome.unwrap() {
        Outcome::Pages(pages) => json!(pages),
        _ => json!(null),
    };
    let question = engine.question(pages).map(|question| question.message);
    json!({ "pages": pages_read, "progress": progress, "question": question })
}

fn answer(question: &Value, cache: &mut PdfCache) -> Value {
    let text = |name: &str| question[name].as_str().unwrap_or_default();
    let pdf = || fs::read(text("file")).unwrap();
    match text("ask") {
        "open" => {
            let number = |name: &str| question[name].as_u64().unwrap();
            let limits = Limits {
                entries: number("entries") as usize,
                bytes: number("bytes"),
                file: number("largest") as usize,
            };
            *cache = PdfCache::new(Path::new(text("folder")), limits);
            json!(null)
        }
        "put" => {
            let pdf = text("contents").as_bytes().to_vec();
            json!(cache.put(text("task"), text("key"), &pdf).unwrap())
        }
        "put-file" => json!(cache.put(text("task"), text("key"), &pdf()).unwrap()),
        "get" => json!(cache.get(text("task")).map(|entry| {
            json!({ "key": entry.key, "pdf": String::from_utf8_lossy(&entry.pdf) })
        })),
        "get-size" => json!(cache.get(text("task")).unwrap().pdf.len()),
        "retain" => {
            let tasks = question["tasks"].as_array().unwrap();
            let tasks: Vec<&str> = tasks.iter().filter_map(Value::as_str).collect();
            cache.retain(&tasks).unwrap();
            json!(null)
        }
        "read" => {
            let pages = question["pages"].as_u64().unwrap() as u32;
            let temporary = Path::new(text("temporary"));
            read(Path::new(text("folder")), temporary, pages)
        }
        "title" => json!(title(text("text"))),
        "check" => json!(check(text("text").as_bytes()).err()),
        "visible" => {
            let screens = question["screens"].as_array().unwrap();
            let screens: Vec<Bounds> = screens.iter().map(bounds).collect();
            json!(bounds(&question["place"]).is_visible(&screens))
        }
        "size" => {
            let (width, height) = default_size(&bounds(&question["screen"]));
            json!([width, height])
        }
        other => panic!("unknown question {other}"),
    }
}
