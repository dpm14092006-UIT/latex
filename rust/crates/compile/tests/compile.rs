//! Compiles with stand-ins for the TeX programs: passes, bibliographies,
//! shared runs, cancellation and failures.

use std::ffi::OsString;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant, SystemTime};

use http_body_util::{BodyExt, Full};
use hyper::body::Bytes;
use hyper::{Method, Request};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use tempfile::TempDir;
use tokio::time::{sleep, timeout};
use vietlatex_compile::Service;
use vietlatex_compile::error::ServiceError;
use vietlatex_compile::latex::{Latex, sweep};
use vietlatex_compile::pandoc::Pandoc;
use vietlatex_compile::pdf_cache::Compiled;
use vietlatex_compile::request::{CompileRequest, EncodedFile};
use vietlatex_compile::tex::{Tex, Variables};
use vietlatex_compile::workers::Workers;

type Answer = Result<Compiled, ServiceError>;

/// A TeX installation, and the notes its programs take.
struct Setup {
    folder: TempDir,
}

impl Setup {
    /// The folder has an accent and characters special to TeX.
    fn new() -> Self {
        let mut builder = tempfile::Builder::new();
        let folder = builder.prefix("tex ế~%").tempdir().unwrap();
        let setup = Self { folder };
        for program in ["xelatex", "bibtex", "biber", "xdvipdfmx", "docker"] {
            fs::copy(env!("CARGO_BIN_EXE_fake-tex"), setup.program(program)).unwrap();
        }
        setup
    }

    fn path(&self, name: &str) -> PathBuf {
        self.folder.path().join(name)
    }

    fn program(&self, name: &str) -> PathBuf {
        self.path(&format!("{name}{}", std::env::consts::EXE_SUFFIX))
    }

    fn tex(&self, settings: &[(&'static str, &str)]) -> Tex {
        Tex::new(self.variables(settings))
    }

    fn variables(&self, settings: &[(&'static str, &str)]) -> Variables {
        let mut settings: Vec<(&str, OsString)> = settings
            .iter()
            .map(|(name, value)| (*name, value.into()))
            .collect();
        // What the test did not choose. "SystemDrive" keeps a TeX of this
        // computer out.
        settings.extend([
            ("VIETLATEX_WARM_TEX", "off".into()),
            ("XELATEX_PATH", self.program("xelatex").into()),
            ("PATH", self.folder.path().into()),
            ("SystemDrive", self.path("no drive").into()),
        ]);
        Arc::new(move |wanted: &str| {
            let found = settings.iter().find(|(name, _)| *name == wanted);
            found.map(|(_, value)| value.clone())
        })
    }

    fn latex(&self) -> Latex {
        Latex::new(self.tex(&[]), 2)
    }

    fn warm(&self, setting: &str, workers: usize) -> Latex {
        let _ = fs::create_dir(self.path("warm"));
        Latex::new(self.tex(&[("VIETLATEX_WARM_TEX", setting)]), workers)
    }

    /// Where processes have waited for a document.
    fn waiting_folders(&self) -> Vec<PathBuf> {
        let notes = fs::read_dir(self.path("warm")).unwrap();
        let notes = notes.map(|note| fs::read_to_string(note.unwrap().path()).unwrap());
        notes
            .filter(|note| !note.is_empty())
            .map(PathBuf::from)
            .collect()
    }

    /// A folder is only removed once its process is gone, on Windows.
    fn assert_nobody_waits(&self) {
        for folder in self.waiting_folders() {
            assert!(!folder.exists(), "{}", folder.display());
        }
    }

    /// A document whose programs note that they ran.
    fn document(&self, lines: &str) -> CompileRequest {
        document(&format!(
            "%fake runs {}\n{lines}",
            self.path("runs").display()
        ))
    }

    /// The programs that ran since the last call, with their work directory.
    fn runs(&self) -> Vec<(String, PathBuf)> {
        let notes = fs::read_to_string(self.path("runs")).unwrap_or_default();
        let _ = fs::remove_file(self.path("runs"));
        let note = |line: &str| {
            let parts: Vec<_> = line.split('|').collect();
            assert_eq!(parts[2], "p", "openout_any");
            (parts[0].to_owned(), parts[1].into())
        };
        notes.lines().map(note).collect()
    }

    fn programs(&self) -> String {
        let names: Vec<_> = self.runs().into_iter().map(|run| run.0).collect();
        names.join(" ")
    }

    fn assert_no_directories_left(&self) {
        for (_, folder) in self.runs() {
            assert!(!folder.exists(), "{}", folder.display());
        }
    }

    /// Makes `program` wait until the file `name` exists.
    fn wait_line(&self, program: &str, name: &str) -> String {
        format!("%fake wait-{program} {}", self.path(name).display())
    }

    /// Resolves once a program waits for `name`.
    async fn started(&self, name: &str) {
        let path = self.path(&format!("{name}.started"));
        until(|| path.exists()).await;
        fs::remove_file(path).unwrap();
    }
}

async fn until(happened: impl Fn() -> bool) {
    let happens = async {
        while !happened() {
            sleep(Duration::from_millis(5)).await;
        }
    };
    timeout(Duration::from_secs(20), happens).await.unwrap();
}

fn document(lines: &str) -> CompileRequest {
    CompileRequest {
        latex: format!("\\begin{{document}}\n{lines}\n"),
        ..CompileRequest::default()
    }
}

fn fresh(request: CompileRequest) -> CompileRequest {
    CompileRequest {
        fresh: true,
        ..request
    }
}

fn ask(latex: &Latex, request: CompileRequest) -> tokio::task::JoinHandle<Answer> {
    let latex = latex.clone();
    tokio::spawn(async move { latex.compile(request).await })
}

fn status(answer: &Answer) -> u16 {
    answer
        .as_ref()
        .map_or_else(|error| error.status.as_u16(), |_| 200)
}

/// The pass that the PDF shows.
fn shown(answer: Answer) -> String {
    let pdf = String::from_utf8(answer.unwrap().pdf.to_vec()).unwrap();
    pdf["%PDF-".len()..].split(' ').next().unwrap().into()
}

#[tokio::test]
async fn runs_as_many_passes_as_the_document_needs() {
    let setup = Setup::new();
    let latex = setup.latex();
    let undefined = "%fake log LaTeX Warning: There were undefined references.";
    for (lines, passes, page) in [
        ("plain", 1, "1"),
        ("%fake settle 3", 1, "1"),
        (r"\ref{a}", 2, "1"),
        ("%fake settle 2\n\\tableofcontents", 3, "2"),
        ("%fake settle 0\n\\begin {longtable}", 4, "4"),
        (&format!("%fake settle 2\n{undefined}"), 3, "2"),
        (
            "%fake settle 2\n%fake log Rerun to get outlines right",
            3,
            "2",
        ),
        (
            "%fake settle 2\n%fake log Rerun to get cross-references right",
            1,
            "1",
        ),
        ("%fake settle 2\n\\href{a}{b}", 1, "1"),
    ] {
        let answer = latex.compile(fresh(setup.document(lines))).await;
        assert_eq!(shown(answer), page, "{lines}");
        let expected = format!("{}xdvipdfmx", "xelatex ".repeat(passes));
        assert_eq!(setup.programs(), expected, "{lines}");
    }
    assert_eq!(latex.report()["texPasses"], 19);
    assert_eq!(latex.report()["compileMs"]["count"], 9);
}

#[tokio::test]
async fn an_edit_starts_from_the_files_of_the_last_compile() {
    const CLEAN: &str = "xelatex xelatex xelatex xdvipdfmx";
    let setup = Setup::new();
    let latex = setup.latex();
    let lines = "%fake settle 2\n\\ref{a}";
    latex.compile(setup.document(lines)).await.unwrap();
    assert_eq!(setup.programs(), CLEAN);
    let edited = setup.document(&format!("{lines} edit"));
    assert_eq!(shown(latex.compile(edited).await), "2");
    assert_eq!(setup.programs(), "xelatex xdvipdfmx");

    // The old files break this version, so it is made again without them.
    let answer = latex.compile(setup.document("%fake refuse 2")).await;
    assert_eq!(shown(answer), "1");
    assert_eq!(setup.programs(), "xelatex xelatex xdvipdfmx");

    // An error of the document itself costs one more run, once.
    latex.compile(fresh(setup.document(lines))).await.unwrap();
    assert_eq!(setup.programs(), CLEAN);
    for expected in ["xelatex xelatex", "xelatex"] {
        let answer = latex
            .compile(setup.document("%fake fail-xelatex ! x"))
            .await;
        assert_eq!(status(&answer), 422);
        assert_eq!(setup.programs(), expected);
    }
    // A fresh compile uses no files of an earlier one.
    for _ in 0..2 {
        latex.compile(fresh(setup.document(lines))).await.unwrap();
        assert_eq!(setup.programs(), CLEAN);
    }
}

#[tokio::test]
async fn makes_the_bibliography_only_when_it_changes() {
    let setup = Setup::new();
    let latex = setup.latex();
    for (lines, data, expected) in [
        ("%fake cite x", "QUFB", "xelatex bibtex xelatex xdvipdfmx"),
        ("%fake cite x\nmore", "QUFB", "xelatex xdvipdfmx"),
        ("%fake cite x", "QUFC", "xelatex bibtex xdvipdfmx"),
        ("%fake cite y", "QUFC", "xelatex bibtex xelatex xdvipdfmx"),
    ] {
        let mut request = setup.document(lines);
        request.assets.push(EncodedFile {
            filename: "nguồn/a.bib".into(),
            data: data.into(),
            ..EncodedFile::default()
        });
        latex.compile(request).await.unwrap();
        assert_eq!(setup.programs(), expected, "{lines} {data}");
    }

    let latex = setup.latex();
    let control = "%fake bcf <bcf:datasource/>";
    latex.compile(setup.document(control)).await.unwrap();
    let notes = fs::read_to_string(setup.path("runs")).unwrap();
    let arguments = "|--configfile=vietlatex-biber.conf document\n";
    assert!(notes.contains(arguments), "{notes}");
    assert_eq!(setup.programs(), "xelatex biber xelatex xdvipdfmx");
    let remote = r#"%fake bcf <bcf:datasource location="remote">"#;
    let error = latex.compile(fresh(setup.document(remote))).await;
    assert!(error.unwrap_err().message.contains("location=remote"));
    assert_eq!(setup.programs(), "xelatex");
}

#[tokio::test]
async fn failures_reach_the_user() {
    let setup = Setup::new();
    let latex = setup.latex();
    let error = async |lines: &str| latex.compile(document(lines)).await.unwrap_err();

    let refused = error(r"%fake fail-xelatex ./document.tex:7: Lỗi.\nl.7 x").await;
    assert_eq!((refused.status.as_u16(), refused.line), (422, 7));
    assert!(refused.message.starts_with("Dòng 7: XeLaTeX chưa"));
    let silent = error("%fake fail-xelatex ").await;
    assert_eq!(silent.log, "exit status 1");
    let empty = error("%fake cite x\n%fake fail-bibtex I found no \\citation commands").await;
    assert!(empty.message.contains("I found no"));
    assert_eq!(error("%fake fail-xdvipdfmx no font").await.log, "no font");
    let unresolved = error("%fake log There were undefined citations.").await;
    assert!(unresolved.message.contains("[?]"));
    for pdf in ["%PDF", "<html>"] {
        let damaged = error(&format!("%fake pdf {pdf}")).await;
        assert_eq!(damaged.status.as_u16(), 500);
    }
    let twice = CompileRequest {
        assets: ["a.tex", "A.tex"]
            .map(|name| EncodedFile {
                filename: name.into(),
                ..EncodedFile::default()
            })
            .into(),
        ..document("x")
    };
    assert_eq!(status(&latex.compile(twice).await), 400);
    // Failed compiles are counted, not remembered.
    let report = latex.report();
    assert_eq!(report["compileFailed"], 7);
    assert_eq!(report["cacheEntries"], 0);

    fs::remove_file(setup.program("bibtex")).unwrap();
    let missing = error("%fake cite y").await;
    assert_eq!(missing.status.as_u16(), 503);
    assert!(missing.message.starts_with("Không tìm thấy bibtex"));
    fs::remove_file(setup.program("xelatex")).unwrap();
    let missing = error("again").await;
    assert_eq!(missing.status.as_u16(), 503);
    assert!(missing.message.starts_with("Không tìm thấy XeLaTeX"));
}

/// The same exchange as `TestCompileAsksForNamedFilesOnce` of the Go backend.
#[tokio::test]
async fn asks_for_named_files_once() {
    const TOKEN: &str = "0123456789abcdef0123456789abcdef";
    let setup = Setup::new();
    let workers = Workers::new(|_| None, 16, Some(8 << 30));
    let service = Service::new(TOKEN.into(), workers, setup.variables(&[]));
    let send = async |method: Method, path: &str, body: Vec<u8>| {
        let request = Request::builder()
            .method(method)
            .uri(path)
            .header("x-vietlatex-token", TOKEN)
            .body(Full::new(Bytes::from(body)))
            .unwrap();
        let reply = service.handle(request).await;
        let status = reply.status().as_u16();
        let body = reply.into_body().collect().await.unwrap().to_bytes();
        (status, body)
    };
    let picture = b"\x89PNG\r\n\x1a\nrest";
    let hash: String = Sha256::digest(picture)
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect();
    let (named, path) = (format!("file:{hash}"), format!("/api/files/{hash}"));
    let compile = async |lines: &str| {
        let body = json!({
            "latex": setup.document(lines).latex,
            "images": [{"filename": "image-1.png", "data": named}],
            "assets": [
                {"filename": "data/a.csv", "data": "YSxi"},
                {"filename": "copy.png", "data": named},
            ],
        });
        send(Method::POST, "/api/compile", body.to_string().into()).await
    };

    let (status, body) = compile("one").await;
    let body: Value = serde_json::from_slice(&body).unwrap();
    assert_eq!((status, &body["missing"]), (409, &json!([hash])));
    for (path, bytes, expected) in [
        (path.as_str(), b"other bytes".to_vec(), 400),
        ("/api/files/..%2Fx", picture.to_vec(), 400),
        (&path, vec![0; (10 << 20) + 1], 413),
    ] {
        assert_eq!(send(Method::PUT, path, bytes).await.0, expected, "{path}");
    }
    // Refused files do not count as sent.
    assert_eq!(compile("one").await.0, 409);
    assert_eq!(send(Method::PUT, &path, picture.to_vec()).await.0, 204);

    let paused = format!("one\n{}", setup.wait_line("xelatex", "go"));
    let look = async {
        setup.started("go").await;
        let folder = setup.runs().remove(0).1;
        for (name, data) in [
            ("image-1.png", &picture[..]),
            ("copy.png", picture),
            ("data/a.csv", b"a,b"),
        ] {
            assert_eq!(fs::read(folder.join(name)).unwrap(), data, "{name}");
        }
        fs::write(setup.path("go"), "").unwrap();
    };
    assert_eq!(tokio::join!(compile(&paused), look).0.0, 200);
    setup.runs();
    for (lines, programs) in [("two", "xelatex xdvipdfmx"), ("two", "")] {
        assert_eq!(compile(lines).await.0, 200);
        assert_eq!(setup.programs(), programs);
    }
    service.stop();
    service.stopped().await;
}

#[tokio::test]
async fn an_unchanged_document_is_not_made_again() {
    let setup = Setup::new();
    let latex = setup.latex();
    let request = || setup.document("%fake positions yes");
    let first = latex.compile(request()).await.unwrap();
    assert_eq!(first, latex.compile(request()).await.unwrap());
    assert_eq!(setup.programs(), "xelatex xdvipdfmx");
    latex.compile(fresh(request())).await.unwrap();
    assert_eq!(setup.programs(), "xelatex xdvipdfmx");
    assert_eq!(latex.report()["cacheHits"], 1);
    assert_eq!(latex.positions().stats().0, 1);
}

#[tokio::test(flavor = "multi_thread")]
async fn equal_requests_share_one_run() {
    let setup = Setup::new();
    let latex = setup.latex();
    let lines = setup.wait_line("xelatex", "go");
    let mut requests: Vec<_> = (0..20)
        .map(|_| ask(&latex, setup.document(&lines)))
        .collect();
    setup.started("go").await;
    until(|| latex.report()["coalesced"] == 19).await;
    // They take no places in the queue, and most of them may leave.
    let report = latex.report();
    assert_eq!(
        (&report["active"], &report["queued"]),
        (&1.into(), &0.into())
    );
    let last = requests.pop().unwrap();
    for request in requests {
        request.abort();
        let _ = request.await;
    }
    fs::write(setup.path("go"), "").unwrap();
    assert_eq!(shown(last.await.unwrap()), "1");
    assert_eq!(setup.programs(), "xelatex xdvipdfmx");
}

#[tokio::test(flavor = "multi_thread")]
async fn a_run_nobody_waits_for_is_stopped() {
    let setup = Setup::new();
    let latex = setup.latex();
    for program in ["xelatex", "bibtex", "xdvipdfmx"] {
        // Another citation, so that an earlier bibliography does not serve.
        let wait = setup.wait_line(program, "go");
        let lines = format!("%fake cite {program}\n{wait}");
        let abandoned = ask(&latex, setup.document(&lines));
        setup.started("go").await;
        abandoned.abort();
        let _ = abandoned.await;
        // The same document again is a run of its own.
        let again = ask(&latex, setup.document(&lines));
        setup.started("go").await;
        fs::write(setup.path("go"), "").unwrap();
        assert_eq!(status(&again.await.unwrap()), 200, "{program}");
        fs::remove_file(setup.path("go")).unwrap();
        until(|| latex.report()["active"] == 0).await;
        setup.assert_no_directories_left();
    }
    let report = latex.report();
    assert_eq!(report["compileFailed"], 0);
    assert_eq!(report["cacheEntries"], 3);
    assert_eq!(report["compileMs"]["count"], 3);
}

#[tokio::test(flavor = "multi_thread")]
async fn stopping_ends_every_run() {
    let setup = Setup::new();
    let latex = Latex::new(setup.tex(&[]), 1);
    let lines = setup.wait_line("xelatex", "never");
    let running = ask(&latex, setup.document(&lines));
    setup.started("never").await;
    let queued = ask(&latex, setup.document(&format!("{lines}\nother")));
    until(|| latex.report()["queued"] == 1).await;
    latex.stop();
    let stopped = timeout(Duration::from_secs(10), latex.stopped());
    stopped.await.unwrap();
    setup.assert_no_directories_left();
    assert_eq!(status(&running.await.unwrap()), 503);
    assert_eq!(status(&queued.await.unwrap()), 503);
    assert_eq!(status(&latex.compile(document("new")).await), 503);
}

#[tokio::test(flavor = "multi_thread")]
async fn survives_random_cancellation() {
    random_cancellation("off", 7).await;
}

#[tokio::test(flavor = "multi_thread")]
async fn survives_random_cancellation_with_waiting_processes() {
    random_cancellation("auto", 8).await;
}

/// Requests come, go and repeat at random; at the end nothing is left over.
async fn random_cancellation(warm: &str, mut seed: u64) {
    let setup = Setup::new();
    let latex = setup.warm(warm, 3);
    let mut random = |below: u64| {
        seed = seed.wrapping_mul(6_364_136_223_846_793_005).wrapping_add(1);
        (seed >> 33) % below
    };
    let mut requests = Vec::new();
    for _ in 0..80 {
        let mut request = setup.document(&format!("document {}\n\\ref{{a}}", random(6)));
        request.fresh = random(4) == 0;
        let patience = [60_000, 1 + random(120)][random(2) as usize];
        let latex = latex.clone();
        requests.push(tokio::spawn(async move {
            let answer = latex.compile(request);
            let answer = timeout(Duration::from_millis(patience), answer).await;
            answer.ok().as_ref().map(status)
        }));
        sleep(Duration::from_millis(random(12))).await;
    }
    for request in requests {
        // 503 when too many documents wait at once.
        assert!(matches!(request.await.unwrap(), None | Some(200 | 503)));
    }
    latex.stop();
    latex.stopped().await;
    let report = latex.report();
    for name in ["active", "queued", "compileFailed"] {
        assert_eq!(report[name], 0, "{name}");
    }
    setup.assert_no_directories_left();
    setup.assert_nobody_waits();
}

async fn waiting(latex: &Latex, count: u64) {
    until(|| latex.report()["warmIdle"] == count && latex.report()["warm"]["spawning"] == 0).await;
}

#[tokio::test(flavor = "multi_thread")]
async fn waiting_processes_give_the_same_result() {
    let setup = Setup::new();
    let latex = setup.warm("auto", 4);
    assert_eq!(latex.report()["warm"]["active"], false);
    let lines = "%fake settle 2\n\\ref{a}";
    for expected in ["xelatex xelatex* xelatex*", "xelatex* xelatex* xelatex*"] {
        let answer = latex.compile(fresh(setup.document(lines))).await;
        assert_eq!(shown(answer), "2");
        assert_eq!(setup.programs(), format!("{expected} xdvipdfmx"));
        waiting(&latex, 2).await;
    }
    let error = latex
        .compile(setup.document("%fake fail-xelatex ! Bad"))
        .await;
    assert!(error.unwrap_err().message.contains("! Bad"));
    // The files of the earlier compile were tried first.
    assert_eq!(setup.programs(), "xelatex* xelatex");
    let report = latex.report();
    assert_eq!(
        (&report["warmHits"], &report["warmMisses"]),
        (&2.into(), &1.into())
    );

    // Abandoned while it runs.
    let abandoned = ask(&latex, setup.document(&setup.wait_line("xelatex", "go")));
    setup.started("go").await;
    abandoned.abort();
    until(|| latex.report()["active"] == 0).await;
    latex.stop();
    latex.stopped().await;
    setup.assert_no_directories_left();
    setup.assert_nobody_waits();
}

#[tokio::test(flavor = "multi_thread")]
async fn waiting_processes_follow_workers_memory_and_use() {
    let setup = Setup::new();
    let now = Instant::now();
    let minutes = |count: u64| now + Duration::from_secs(60 * count);
    let latex = setup.warm("auto", 4);
    latex.warm().maintain(now, None);
    waiting(&latex, 0).await;
    latex.compile(document("a")).await.unwrap();
    waiting(&latex, 2).await;
    latex.set_workers(1);
    waiting(&latex, 1).await;
    latex.set_workers(8);
    waiting(&latex, 2).await;
    latex.warm().maintain(minutes(1), Some((1 << 30) - 1));
    waiting(&latex, 0).await;
    latex.warm().maintain(minutes(1), Some(1 << 30));
    waiting(&latex, 2).await;
    latex.warm().maintain(minutes(11), None);
    waiting(&latex, 0).await;
    assert_eq!(latex.report()["warm"]["released"], 1);
    assert_eq!(latex.report()["warm"]["active"], false);
    latex.compile(document("b")).await.unwrap();
    waiting(&latex, 2).await;
    latex.stop();
    latex.stopped().await;
    setup.assert_nobody_waits();

    // From the start and for as long as the backend runs, but not too old.
    let latex = setup.warm("eager", 4);
    latex.warm().refill();
    waiting(&latex, 2).await;
    let before = setup.waiting_folders();
    latex.warm().maintain(minutes(11), None);
    waiting(&latex, 2).await;
    until(|| before.iter().all(|folder| !folder.exists())).await;
    latex.stop();
    latex.stopped().await;
    for (setting, count) in [("1", 1), ("off", 0)] {
        let latex = setup.warm(setting, 4);
        latex.compile(document("c")).await.unwrap();
        waiting(&latex, count).await;
        latex.stop();
        latex.stopped().await;
    }
    setup.assert_nobody_waits();
}

#[tokio::test(flavor = "multi_thread")]
async fn a_lost_waiting_process_is_replaced() {
    let setup = Setup::new();
    let latex = setup.warm("auto", 2);
    let died = setup.path("warm/die");
    fs::write(&died, "").unwrap();
    for text in ["a", "b", "\\ref{c}"] {
        latex.compile(document(text)).await.unwrap();
        until(|| latex.report()["warm"]["spawning"] == 0).await;
        sleep(Duration::from_millis(100)).await;
    }
    assert_eq!(latex.report()["warmHits"], 0);
    fs::remove_file(died).unwrap();
    latex.warm().maintain(Instant::now(), None);
    waiting(&latex, 2).await;
    latex.compile(document("d")).await.unwrap();
    assert_eq!(latex.report()["warmHits"], 1);

    // Those of a TeX that is gone are not used either.
    waiting(&latex, 2).await;
    fs::rename(setup.program("xelatex"), setup.path("away")).unwrap();
    assert_eq!(status(&latex.compile(document("e")).await), 503);
    assert_eq!(latex.report()["warmHits"], 1);
    latex.stop();
    latex.stopped().await;
    setup.assert_nobody_waits();
}

#[tokio::test(flavor = "multi_thread")]
async fn stopping_while_processes_start_leaves_nothing() {
    let setup = Setup::new();
    for round in 0..12 {
        let latex = setup.warm("eager", 2);
        latex.warm().refill();
        sleep(Duration::from_millis(3 * round)).await;
        latex.stop();
        latex.stopped().await;
        assert_eq!(latex.report()["warmIdle"], 0);
        setup.assert_nobody_waits();
    }
}

#[tokio::test]
async fn finds_tex_where_it_is_installed() {
    let setup = Setup::new();
    let report = setup.tex(&[]).report().await;
    assert_eq!(report["version"], "FakeTeX 1.0");
    assert_eq!(report["sandbox"], "local");
    let here = setup.program("xelatex");
    assert_eq!(report["executable"], *here.to_string_lossy());
    // Wrong settings are passed over; PATH comes last.
    let folder = setup.folder.path().to_string_lossy();
    for path in ["", "xelatex", "no/such", &folder] {
        let report = setup.tex(&[("XELATEX_PATH", path)]).report().await;
        assert_eq!(report["available"], true, "{path:?}");
    }
    let bundled = setup.path("tex/bin/universal-darwin");
    fs::create_dir_all(&bundled).unwrap();
    fs::copy(&here, bundled.join("xelatex")).unwrap();
    let settings = [("XELATEX_PATH", ""), ("VIETLATEX_RESOURCES_PATH", &*folder)];
    let report = setup.tex(&settings).report().await;
    let executable = Path::new(report["executable"].as_str().unwrap());
    assert_eq!(executable, bundled.join("xelatex"));

    // TeX may be removed and installed again while the app runs.
    let tex = setup.tex(&[]);
    assert_eq!(tex.report().await["available"], true);
    let away = setup.path("away");
    fs::rename(&here, &away).unwrap();
    let report = tex.report().await;
    assert_eq!(report["available"], false);
    let error = report["error"].as_str().unwrap();
    assert!(error.starts_with("Không tìm thấy XeLaTeX"), "{error}");
    fs::rename(&away, &here).unwrap();
    assert_eq!(tex.report().await["available"], true);
    fs::write(&here, "not a program").unwrap();
    let report = tex.report().await;
    assert_eq!(report["available"], false);
    assert!(report["executable"].is_string());
}

#[tokio::test]
async fn docker_gets_only_the_work_directory() {
    let setup = Setup::new();
    let settings = [
        ("VIETLATEX_SANDBOX", "docker"),
        ("VIETLATEX_TEX_IMAGE", "tex:2"),
    ];
    let tex = setup.tex(&settings);
    assert_eq!(tex.report().await["version"], "XeLaTeX — tex:2");
    let latex = Latex::new(tex, 1);
    latex.compile(document("%fake bcf x")).await.unwrap();
    let log = fs::read_to_string(setup.path("docker.log")).unwrap();
    let lines: Vec<_> = log.lines().collect();
    assert_eq!(lines[0], "image inspect tex:2");
    assert_eq!(lines.len(), 1 + 2 * 4, "{log}");
    for pair in lines[1..].chunks(2) {
        assert!(pair[0].contains(" --network=none --read-only --cap-drop=ALL "));
        let container = pair[0].split(' ').nth(2).unwrap();
        assert_eq!(pair[1], format!("rm --force {container}"));
    }
    assert!(lines[1].contains(",target=/work --workdir /work tex:2 xelatex -inter"));
    assert!(lines[1].ends_with(" -no-pdf document.tex"));
    let settings = [
        ("VIETLATEX_SANDBOX", "docker"),
        ("VIETLATEX_TEX_IMAGE", "missing:1"),
    ];
    let report = setup.tex(&settings).report().await;
    let error = report["error"].as_str().unwrap();
    assert!(error.contains("missing:1 chưa sẵn sàng"), "{error}");
}

#[tokio::test]
async fn finds_pandoc() {
    let setup = Setup::new();
    let pandoc = |settings: &[_]| Pandoc::new(setup.variables(settings));
    let report = pandoc(&[]).report().await;
    assert_eq!(report["available"], false);
    assert!(
        report["error"]
            .as_str()
            .unwrap()
            .contains("npm run setup:pandoc")
    );
    // In PATH, then in the app, then where the user says.
    let folder = setup.folder.path().to_string_lossy();
    let fake = setup.program("xelatex");
    let in_path = setup.program("pandoc");
    fs::copy(&fake, &in_path).unwrap();
    assert_eq!(pandoc(&[]).find().unwrap(), in_path);
    let settings = [("VIETLATEX_APP_PATH", &*folder)];
    let bundled = setup
        .path("tools/pandoc")
        .join(in_path.file_name().unwrap());
    assert_eq!(pandoc(&settings).find().unwrap(), in_path);
    fs::create_dir_all(bundled.parent().unwrap()).unwrap();
    fs::copy(&fake, &bundled).unwrap();
    assert_eq!(pandoc(&settings).find().unwrap(), bundled);
    let chosen = [("PANDOC_PATH", &*fake.to_string_lossy()), settings[0]];
    assert_eq!(pandoc(&chosen).find().unwrap(), fake);
    let report = pandoc(&chosen).report().await;
    assert_eq!(report["version"], "FakeTeX 1.0");
    fs::write(&fake, "not a program").unwrap();
    let error = pandoc(&chosen).report().await["error"].to_string();
    assert!(error.starts_with("\"Pandoc: "), "{error}");
}

#[test]
fn sweeps_only_old_work_directories() {
    let root = tempfile::tempdir().unwrap();
    let make = |name: &str| {
        let path = root.path().join(name);
        fs::create_dir_all(path.join("a")).unwrap();
        path
    };
    let ours = [
        "viet-latex-1",
        "vietlatex-word-ế",
        "vietlatex-source-",
        "vietlatex-markdown-2",
        "vietlatex-biber-3",
    ]
    .map(make);
    let others = ["viet-latex", "vietlatex-other-1", "my-viet-latex-1"].map(make);
    let file = root.path().join("viet-latex-file");
    fs::write(&file, "x").unwrap();
    let hours = |count: u64| SystemTime::now() + Duration::from_secs(count * 3600);
    sweep(root.path(), hours(23));
    assert!(ours.iter().all(|path| path.exists()));
    sweep(root.path(), hours(25));
    assert!(ours.iter().all(|path| !path.exists()));
    assert!(others.iter().all(|path| path.exists()) && file.exists());
    sweep(&root.path().join("none"), hours(0));
}
