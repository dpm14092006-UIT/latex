//! Turns compile requests into PDFs. Requests for the same document share one
//! run, and a run ends as soon as nobody waits for it any more.

use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime};

use hyper::StatusCode;
use serde_json::{Value, json};
use tokio::sync::watch;
use tokio_util::sync::CancellationToken;
use tokio_util::task::TaskTracker;
use vietlatex_platform::{date, directory};

use crate::assets;
use crate::error::ServiceError;
use crate::files::Files;
use crate::pdf_cache::{Compiled, Key, PdfCache};
use crate::positions::{self, Positions};
use crate::queue::{Durations, Queue};
use crate::request::CompileRequest;
use crate::seeds::{FileAsset, Seeds};
use crate::tex::Tex;
use crate::typeset;
use crate::warm::Warm;

pub const MAX_LATEX_BYTES: usize = 800 << 10;
const MAX_QUEUE: usize = 8;
/// Work directories that a crash left behind, also those of the Go backend.
const LEFT_BEHIND: [&str; 5] = [
    typeset::PREFIX,
    "vietlatex-word-",
    "vietlatex-source-",
    "vietlatex-markdown-",
    "vietlatex-biber-",
];
const DAY: Duration = Duration::from_secs(24 * 60 * 60);

type Answer = Result<Compiled, ServiceError>;

#[derive(Clone)]
pub struct Latex(Arc<Inner>);

struct Inner {
    tex: Arc<Tex>,
    warm: Warm,
    queue: Queue,
    cache: PdfCache,
    positions: Positions,
    files: Files,
    seeds: Seeds,
    flights: Mutex<HashMap<Key, Flight>>,
    running: TaskTracker,
    stopping: CancellationToken,
    coalesced: AtomicU64,
    failed: AtomicU64,
    passes: AtomicU64,
    times: Mutex<Durations>,
}

/// One run of TeX and those who wait for it.
struct Flight {
    waiters: usize,
    cancel: CancellationToken,
    answer: watch::Receiver<Option<Answer>>,
}

/// A place among the waiters; the last one to go stops the run.
struct Waiter<'a> {
    latex: &'a Inner,
    key: Key,
    answer: watch::Receiver<Option<Answer>>,
}

impl Drop for Waiter<'_> {
    fn drop(&mut self) {
        let mut flights = self.latex.flights.lock().unwrap();
        let Some(flight) = flights.get_mut(&self.key) else {
            return;
        };
        // Another run may have taken the place of the one that answered.
        if !flight.answer.same_channel(&self.answer) {
            return;
        }
        flight.waiters -= 1;
        if flight.waiters == 0 {
            flight.cancel.cancel();
            flights.remove(&self.key);
        }
    }
}

impl Latex {
    pub fn new(tex: Tex, workers: usize) -> Self {
        let tex = Arc::new(tex);
        Self(Arc::new(Inner {
            warm: Warm::new(tex.clone(), workers),
            tex,
            queue: Queue::new(workers, MAX_QUEUE),
            cache: PdfCache::default(),
            positions: Positions::default(),
            files: Files::default(),
            seeds: Seeds::default(),
            flights: Mutex::default(),
            running: TaskTracker::new(),
            stopping: CancellationToken::new(),
            coalesced: AtomicU64::new(0),
            failed: AtomicU64::new(0),
            passes: AtomicU64::new(0),
            times: Mutex::default(),
        }))
    }

    pub fn tex(&self) -> &Tex {
        &self.0.tex
    }

    pub fn queue(&self) -> &Queue {
        &self.0.queue
    }

    pub fn warm(&self) -> &Warm {
        &self.0.warm
    }

    pub fn set_workers(&self, workers: usize) {
        self.0.queue.set_limit(workers);
        self.0.warm.set_workers(workers);
    }

    pub fn positions(&self) -> &Positions {
        &self.0.positions
    }

    pub fn files(&self) -> &Files {
        &self.0.files
    }

    pub fn report(&self) -> Value {
        let inner = &self.0;
        let cache = inner.cache.stats();
        let (seeds, reused) = inner.seeds.stats();
        let mut report = inner.queue.report();
        report["waitMs"] = inner.queue.waits();
        report["cacheBytes"] = cache.bytes.into();
        report["cacheEntries"] = cache.entries.into();
        report["cacheHits"] = cache.hits.into();
        let (bytes, files) = inner.files.stats();
        report["fileBytes"] = bytes.into();
        report["files"] = files.into();
        report["auxSeeds"] = json!({"entries": seeds, "reused": reused});
        report["texPasses"] = inner.passes.load(Ordering::Relaxed).into();
        report["coalesced"] = inner.coalesced.load(Ordering::Relaxed).into();
        report["compileFailed"] = inner.failed.load(Ordering::Relaxed).into();
        report["compileMs"] = inner.times.lock().unwrap().report();
        inner.warm.report(&mut report);
        report
    }

    /// Stops every run and refuses new ones.
    pub fn stop(&self) {
        self.0.stopping.cancel();
        self.0.queue.close();
        self.0.running.close();
        self.0.warm.stop();
    }

    /// Resolves once the stopped runs have removed their work directories.
    pub async fn stopped(&self) {
        self.0.running.wait().await;
        self.0.warm.stopped().await;
        let latex = self.clone();
        let _ = tokio::task::spawn_blocking(move || latex.0.files.close()).await;
    }

    pub async fn compile(&self, request: CompileRequest) -> Answer {
        if request.latex.trim().is_empty() {
            return Err(ServiceError::new(
                StatusCode::BAD_REQUEST,
                "Tài liệu LaTeX đang trống.",
            ));
        }
        if request.latex.len() > MAX_LATEX_BYTES {
            return Err(ServiceError::new(
                StatusCode::PAYLOAD_TOO_LARGE,
                "Tài liệu vượt quá 800 KB.",
            ));
        }
        let latex = self.clone();
        // Hashing and decoding tens of megabytes would hold up other requests.
        let prepared = tokio::task::spawn_blocking(move || latex.prepare(request)).await;
        let job = match prepared.map_err(|_| broken())?? {
            Prepared::Known(compiled) => return Ok(compiled),
            Prepared::Job(job) => job,
        };
        let mut waiter = self.join(job)?;
        let answer = waiter.answer.wait_for(Option::is_some).await;
        answer
            .ok()
            .and_then(|answer| answer.clone())
            .unwrap_or_else(|| Err(broken()))
    }

    fn known(&self, key: &Key, fresh: bool) -> Option<Compiled> {
        let compiled = self.0.cache.get(key).filter(|_| !fresh)?;
        self.0.cache.hit();
        Some(compiled)
    }

    fn prepare(&self, mut request: CompileRequest) -> Result<Prepared, ServiceError> {
        if assets::may_exceed_limits(&request) {
            assets::validate(&request)?;
        }
        let key = assets::compile_key(&request, &date::today());
        if let Some(compiled) = self.known(&key, request.fresh) {
            return Ok(Prepared::Known(compiled));
        }
        let CompileRequest { images, assets, .. } = &mut request;
        self.0.files.attach(images.iter_mut().chain(assets))?;
        Ok(Prepared::Job(Job {
            key,
            files: assets::validate(&request)?,
            source: request.latex,
            fresh: request.fresh,
        }))
    }

    /// Joins the run for the same document, or starts one. The run before may
    /// have ended since the cache was read; then its answer is there now.
    fn join(&self, job: Job) -> Result<Waiter<'_>, ServiceError> {
        let inner = &*self.0;
        let key = job.key;
        let mut flights = inner.flights.lock().unwrap();
        if let Some(flight) = flights.get_mut(&key) {
            flight.waiters += 1;
            inner.coalesced.fetch_add(1, Ordering::Relaxed);
            let answer = flight.answer.clone();
            return Ok(Waiter {
                latex: inner,
                key,
                answer,
            });
        }
        if inner.stopping.is_cancelled() {
            return Err(ServiceError::stopping());
        }
        if let Some(compiled) = self.known(&key, job.fresh) {
            let (_, answer) = watch::channel(Some(Ok(compiled)));
            return Ok(Waiter {
                latex: inner,
                key,
                answer,
            });
        }
        let (sender, answer) = watch::channel(None);
        let cancel = inner.stopping.child_token();
        let flight = Flight {
            waiters: 1,
            cancel: cancel.clone(),
            answer: answer.clone(),
        };
        flights.insert(key, flight);
        let latex = self.clone();
        let mine = answer.clone();
        inner.running.spawn(async move {
            let run = tokio::spawn(latex.clone().run(job, cancel));
            let result = run.await.unwrap_or_else(|_| Err(broken()));
            // The run keeps its place until its PDF is in the cache, so the
            // same document is never typeset twice at once.
            {
                let mut flights = latex.0.flights.lock().unwrap();
                if flights
                    .get(&key)
                    .is_some_and(|flight| flight.answer.same_channel(&mine))
                {
                    flights.remove(&key);
                }
            }
            sender.send_replace(Some(result));
        });
        Ok(Waiter {
            latex: inner,
            key,
            answer,
        })
    }

    async fn run(self, job: Job, cancel: CancellationToken) -> Answer {
        let permit = tokio::select! {
            biased;
            () = cancel.cancelled() => return Err(ServiceError::stopping()),
            permit = self.0.queue.acquire() => permit?,
        };
        let started = Instant::now();
        let latex = self.clone();
        let token = cancel.clone();
        let work = tokio::task::spawn_blocking(move || {
            // Held until the work directory is gone.
            let _permit = permit;
            let inner = &latex.0;
            let (passes, result) = typeset::compile(
                &inner.tex,
                &inner.warm,
                &token,
                &inner.seeds,
                &job.source,
                &job.files,
                job.fresh,
            );
            inner.passes.fetch_add(passes.into(), Ordering::Relaxed);
            // TeX may have been stopped between writing its files.
            if token.is_cancelled() {
                return Err(ServiceError::stopping());
            }
            let outcome = result?;
            if let Some(found) = outcome.positions {
                let digest = positions::digest(&outcome.compiled.pdf);
                inner.positions.put(digest, found);
            }
            inner.cache.put(job.key, outcome.compiled.clone());
            Ok(outcome.compiled)
        });
        let result = work.await.unwrap_or_else(|_| Err(broken()));
        if !cancel.is_cancelled() {
            self.0.times.lock().unwrap().add(started.elapsed());
            if result.is_err() {
                self.0.failed.fetch_add(1, Ordering::Relaxed);
            }
        }
        result
    }
}

enum Prepared {
    Known(Compiled),
    Job(Job),
}

struct Job {
    key: Key,
    source: String,
    files: Vec<FileAsset>,
    fresh: bool,
}

/// A fault of the backend itself.
fn broken() -> ServiceError {
    ServiceError::new(
        StatusCode::INTERNAL_SERVER_ERROR,
        "Không thể xử lý yêu cầu.",
    )
}

/// Removes the work directories in `folder` that nobody used for a day.
pub fn sweep(folder: &std::path::Path, now: SystemTime) {
    for entry in std::fs::read_dir(folder).into_iter().flatten().flatten() {
        let name = entry.file_name();
        let name = name.to_string_lossy();
        let ours = LEFT_BEHIND.iter().any(|prefix| name.starts_with(prefix));
        // Does not follow links.
        let old = entry.metadata().is_ok_and(|entry| {
            let modified = entry.modified().unwrap_or(now);
            entry.is_dir() && now.duration_since(modified).is_ok_and(|age| age > DAY)
        });
        if ours && old {
            let _ = directory::remove(&entry.path());
        }
    }
}
