//! The conversions, with a stand-in for Pandoc.

use std::ffi::OsString;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use base64::Engine;
use base64::prelude::BASE64_STANDARD;
use serde_json::{Value, json};
use tempfile::TempDir;
use tokio::time::{sleep, timeout};
use vietlatex_compile::error::ServiceError;
use vietlatex_compile::pandoc::Pandoc;
use vietlatex_compile::word::Word;

const PNG: &[u8] = b"\x89PNG\r\n\x1a\nimage";
const JPEG: &[u8] = b"\xff\xd8\xffimage";
/// An archive with one empty file `a`.
const EMPTY_DOCX: &[u8] = b"PK\x03\x04\x14\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\x01\0\0\0a\
PK\x01\x02\x14\0\x14\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\x01\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0a\
PK\x05\x06\0\0\0\0\x01\0\x01\0\x2f\0\0\0\x1f\0\0\0\0\0";

struct Setup(TempDir);

impl Setup {
    fn new() -> Self {
        let folder = tempfile::Builder::new()
            .prefix("pandoc ế")
            .tempdir()
            .unwrap();
        let setup = Self(folder);
        fs::copy(env!("CARGO_BIN_EXE_fake-tex"), setup.program()).unwrap();
        setup.write("answer", br#"{"blocks":[]}"#);
        setup
    }

    fn path(&self, name: &str) -> PathBuf {
        self.0.path().join(name)
    }

    fn program(&self) -> PathBuf {
        self.path(&format!("pandoc{}", std::env::consts::EXE_SUFFIX))
    }

    fn write(&self, name: &str, data: &[u8]) {
        fs::create_dir_all(self.path(name).parent().unwrap()).unwrap();
        fs::write(self.path(name), data).unwrap();
    }

    fn word(&self) -> Word {
        let program = OsString::from(self.program());
        Word::new(Pandoc::new(Arc::new(move |name: &str| {
            (name == "PANDOC_PATH").then(|| program.clone())
        })))
    }

    /// What Pandoc was given.
    fn asked(&self, name: &str) -> String {
        fs::read_to_string(self.path("asked").join(name)).unwrap()
    }

    fn arguments(&self) -> String {
        self.asked("arguments").replace('\n', " ")
    }
}

fn refused<T: std::fmt::Debug>(result: Result<T, ServiceError>) -> (u16, String) {
    let error = result.unwrap_err();
    (error.status.as_u16(), error.message)
}

fn image(source: &str) -> Value {
    json!({"t": "Image", "c": [["", [], []], [], [source, ""]]})
}

fn embedded(kind: &str, data: &[u8]) -> String {
    format!("data:image/{kind};base64,{}", BASE64_STANDARD.encode(data))
}

fn sources(ast: &[u8]) -> Vec<String> {
    let ast: Value = serde_json::from_slice(ast).unwrap();
    let images = ast["blocks"].as_array().unwrap().iter();
    images
        .map(|image| image["c"][2][0].as_str().unwrap().to_owned())
        .collect()
}

async fn until(reached: impl Fn() -> bool) {
    timeout(Duration::from_secs(20), async {
        while !reached() {
            sleep(Duration::from_millis(5)).await;
        }
    })
    .await
    .unwrap();
}

#[tokio::test]
async fn imports_images_from_the_document_only() {
    let setup = Setup::new();
    let word = setup.word();
    setup.write("media/a.png", PNG);
    setup.write("media/ế.JPEG", JPEG);
    setup.write("media/c.emf", b"drawing");
    setup.write("outside.png", PNG);
    let outside = setup.path("outside.png");
    let names = [
        "media/a.png",
        "/media/ế.JPEG",
        "media/c.emf",
        "media/none.png",
        "media",
        "",
        "../outside.png",
        "https://example.com/a.png",
        "media/a.png:x.png",
        outside.to_str().unwrap(),
    ];
    let blocks: Vec<_> = names.iter().map(|name| image(name)).collect();
    setup.write("answer", json!({"blocks": blocks}).to_string().as_bytes());
    let ast = word.import(EMPTY_DOCX.into()).await.unwrap();
    let mut expected = vec![String::new(); names.len()];
    expected[0] = embedded("png", PNG);
    expected[1] = embedded("jpeg", JPEG);
    assert_eq!(sources(&ast), expected);
    assert_eq!(
        setup.arguments(),
        "--sandbox --extract-media=media -f docx -t json input.docx"
    );
    assert_eq!(
        fs::read(setup.path("asked/input.docx")).unwrap(),
        EMPTY_DOCX
    );

    // Together the images may take 24 MiB; drawings do not count.
    setup.write("media/a.png", &vec![0; 12 << 20]);
    setup.write("media/c.emf", &vec![0; 13 << 20]);
    let twice =
        |more: &str| json!({"blocks": [image("media/a.png"), image("media/a.png"), image(more)]});
    setup.write("answer", twice("media/c.emf").to_string().as_bytes());
    assert!(word.import(EMPTY_DOCX.into()).await.is_ok());
    setup.write("answer", twice("media/ế.JPEG").to_string().as_bytes());
    let result = refused(word.import(EMPTY_DOCX.into()).await);
    assert_eq!(result, (400, "Tổng ảnh Word vượt 24 MB.".into()));
}

#[tokio::test]
async fn refuses_bad_documents_and_answers() {
    let setup = Setup::new();
    let word = setup.word();
    let size = (400, "Tệp Word vượt 25 MB hoặc không hợp lệ.".to_owned());
    assert_eq!(refused(word.import(Vec::new()).await), size);
    assert_eq!(refused(word.import(vec![0; (25 << 20) + 1]).await), size);
    let archive = (400, "Gói Word không hợp lệ.".to_owned());
    assert_eq!(refused(word.import(vec![0; 25 << 20]).await), archive);
    assert!(!setup.path("asked").exists());

    let import = || word.import(EMPTY_DOCX.into());
    setup.write("answer", b"{\"blocks\":");
    assert_eq!(refused(import().await).0, 422);
    setup.write("answer", &vec![b' '; 32 << 20]);
    assert_eq!(refused(import().await).0, 413);
    let message = format!("a{}", "ế".repeat(1000));
    setup.write("error", message.as_bytes());
    let (status, answer) = refused(import().await);
    assert_eq!(status, 422);
    // 2000 bytes would end inside a letter.
    assert_eq!(answer, format!("Pandoc: a{}", "ế".repeat(666)));
    fs::remove_file(setup.program()).unwrap();
    // This computer may have a Pandoc in PATH, but none is where it was named.
    let nowhere = Word::new(Pandoc::new(Arc::new(|name: &str| {
        (name == "SystemDrive" || name == "PATH").then(|| "Z:\\none".into())
    })));
    if nowhere.pandoc().find().is_none() {
        let (status, message) = refused(nowhere.import(EMPTY_DOCX.into()).await);
        assert_eq!(status, 503);
        assert!(message.starts_with("Chưa có Pandoc."));
    }
}

#[tokio::test]
async fn exports_with_the_bibliography_and_its_style() {
    let setup = Setup::new();
    let word = setup.word();
    let export = |ast: Value| word.export(ast.to_string().into_bytes());
    let (status, message) = refused(export(json!({"blocks": []})).await);
    assert_eq!(
        (status, message.as_str()),
        (422, "Pandoc không tạo được tài liệu Word.")
    );
    setup.write("document.docx", b"a Word document");
    assert_eq!(
        export(json!({"blocks": [], "x": 1.0})).await.unwrap(),
        b"a Word document"
    );
    assert_eq!(
        setup.arguments(),
        "--sandbox -f json -t docx input.json -o output.docx"
    );
    assert_eq!(setup.asked("input.json"), r#"{"blocks":[],"x":1}"#);

    let cited =
        |style: Value| json!({"blocks": [], "_bibliography": "@misc{a}", "_citationStyle": style});
    export(cited("unknown".into())).await.unwrap();
    let citeproc = "--sandbox --citeproc --bibliography=references.bib \
        --metadata=link-citations:true --metadata=link-bibliography:true";
    let rest = "-f json -t docx input.json -o output.docx";
    assert_eq!(setup.arguments(), format!("{citeproc} {rest}"));
    assert_eq!(setup.asked("references.bib"), "@misc{a}");
    assert_eq!(setup.asked("input.json"), r#"{"blocks":[]}"#);
    let mut styles = Vec::new();
    for style in ["unsrt", "ieee", "plain", "apa"] {
        export(cited(style.into())).await.unwrap();
        assert_eq!(
            setup.arguments(),
            format!("{citeproc} --csl=style.csl {rest}")
        );
        styles.push(setup.asked("style.csl"));
    }
    assert_eq!(styles[0], styles[1]);
    assert!(styles.iter().all(|style| !style.contains("__SORT__")));
    let author = "<sort><key macro=\"author\"/>";
    assert!(styles[2].contains(author) && !styles[0].contains(author));
    assert_ne!(styles[3], styles[0]);

    let mut large = cited(Value::Null);
    large["_bibliography"] = "x".repeat(500_000).into();
    export(large.clone()).await.unwrap();
    large["_bibliography"] = "x".repeat(500_001).into();
    let message = "Danh mục BibTeX vượt quá 500 KB.";
    assert_eq!(refused(export(large).await), (400, message.into()));
    for (input, message) in [
        ("[]", "Dữ liệu xuất Word không hợp lệ."),
        ("null", "Dữ liệu xuất Word không hợp lệ."),
        (r#"{"blocks":1}"#, "Dữ liệu xuất Word không hợp lệ."),
    ] {
        assert_eq!(
            refused(word.export(input.into()).await),
            (400, message.into())
        );
    }
    let long = json!({"blocks": ["x".repeat(32 << 20)]});
    assert_eq!(
        refused(export(long).await),
        (400, "Tài liệu Word vượt giới hạn.".into())
    );
}

#[tokio::test]
async fn exports_no_raw_code_and_only_embedded_images() {
    let setup = Setup::new();
    let word = setup.word();
    setup.write("document.docx", b"");
    let check = async |block: Value| {
        // Deep inside, where a check of the top level would miss it.
        let mut nested = block;
        for _ in 0..200 {
            nested = json!({"t": "Div", "c": [["", [], []], [nested]]});
        }
        let result = word
            .export(json!({"blocks": [nested]}).to_string().into())
            .await;
        result.map(drop)
    };
    let page = r#"<w:p><w:r><w:br w:type="page"/></w:r></w:p>"#;
    assert!(
        check(json!({"t": "RawBlock", "c": ["openxml", page]}))
            .await
            .is_ok()
    );
    for raw in [
        json!({"t": "RawBlock", "c": ["openxml", "<w:p/>"]}),
        json!({"t": "RawBlock", "c": ["html", page]}),
        json!({"t": "RawBlock", "c": ["openxml", page, 1]}),
        json!({"t": "RawBlock"}),
        json!({"t": "RawInline", "c": ["openxml", page]}),
    ] {
        assert_eq!(
            refused(check(raw).await).1,
            "Không hỗ trợ mã thực thi trong tài liệu Word."
        );
    }
    let largest = [PNG, &vec![0; (450 << 10) - PNG.len()]].concat();
    let too_large = [&largest[..], &[0]].concat();
    assert!(check(image(&embedded("png", &largest))).await.is_ok());
    assert!(check(image(&embedded("jpeg", JPEG))).await.is_ok());
    let limit = "Ảnh Word vượt giới hạn 30 ảnh, 450 KB/tệp hoặc 12 MB/tài liệu.";
    let invalid = "Ảnh Word vượt giới hạn 450 KB hoặc không hợp lệ.";
    let missing = "Ảnh Word phải được nhúng trong tài liệu.";
    let other = "Định dạng ảnh Word không khớp với dữ liệu.";
    for (block, message) in [
        (image("https://example.com/a.png"), missing),
        (image("media/a.png"), missing),
        (image("data:image/gif;base64,R0lG"), missing),
        (json!({"t": "Image", "c": []}), missing),
        (json!({"t": "Image"}), missing),
        (image("data:image/png;base64,"), invalid),
        (image("data:image/png;base64,*"), invalid),
        (image(&embedded("png", JPEG)), other),
        (image(&embedded("jpeg", PNG)), other),
        (image(&embedded("png", &too_large)), limit),
        (
            image(&embedded("png", &[&too_large[..], &[0; 9]].concat())),
            limit,
        ),
        (json!(vec![image(&embedded("png", PNG)); 31]), limit),
        (json!(vec![image(&embedded("png", &largest)); 28]), limit),
    ] {
        assert_eq!(refused(check(block).await), (400, message.into()));
    }
    assert!(
        check(json!(vec![image(&embedded("png", PNG)); 30]))
            .await
            .is_ok()
    );
    let depth = |levels| {
        format!(
            "{{\"blocks\":[{}{}]}}",
            "[".repeat(levels),
            "]".repeat(levels)
        )
    };
    assert!(word.export(depth(900).into()).await.is_ok());
    assert_eq!(refused(word.export(depth(2000).into()).await).0, 400);
}

#[tokio::test]
async fn converts_latex_and_markdown() {
    let setup = Setup::new();
    let word = setup.word();
    let answer = br#"{ "blocks":[] , "meta":{}}"#;
    setup.write("answer", answer);
    assert_eq!(word.parse_latex("Tiếng Việt".into()).await.unwrap(), answer);
    assert_eq!(setup.arguments(), "--sandbox -f latex -t json input.tex");
    assert_eq!(setup.asked("input.tex"), "Tiếng Việt");
    assert_eq!(word.import_markdown("# ế".into()).await.unwrap(), answer);
    let dialect = "markdown-smart-raw_html-raw_tex-yaml_metadata_block-pandoc_title_block-implicit_figures-auto_identifiers-header_attributes-raw_attribute";
    let expected = format!("--sandbox --wrap=none -f {dialect} -t json document");
    assert_eq!(setup.arguments(), expected);
    setup.write("answer", "# ế\n".as_bytes());
    let ast = r#"{"blocks":[1],"blocks":[]}"#;
    assert_eq!(
        word.export_markdown(ast.into()).await.unwrap(),
        "# ế\n".as_bytes()
    );
    assert_eq!(setup.asked("document"), r#"{"blocks":[]}"#);
    let expected = format!("--sandbox --wrap=none -f json -t {dialect} document");
    assert_eq!(setup.arguments(), expected);

    // Not an answer in JSON, or without blocks.
    assert_eq!(refused(word.import_markdown("a".into()).await).0, 422);
    assert_eq!(refused(word.parse_latex("a".into()).await).0, 422);
    for answer in ["{}", "null", r#"{"blocks":{}}"#, r#"{"Blocks":[]}"#] {
        setup.write("answer", answer.as_bytes());
        let message = "Không đọc được nội dung trong mã LaTeX.";
        assert_eq!(
            refused(word.parse_latex("a".into()).await),
            (422, message.into())
        );
    }
    setup.write("answer", &vec![b' '; 32 << 20]);
    assert_eq!(refused(word.parse_latex("a".into()).await).0, 413);
    assert_eq!(refused(word.import_markdown("a".into()).await).0, 413);
    assert_eq!(refused(word.export_markdown(ast.into()).await).0, 413);

    for input in [&b""[..], b"\xff"] {
        assert_eq!(refused(word.parse_latex(input.into()).await).0, 400);
        assert_eq!(refused(word.import_markdown(input.into()).await).0, 400);
        assert_eq!(refused(word.export_markdown(input.into()).await).0, 400);
    }
    setup.write("answer", answer);
    assert!(word.parse_latex(vec![b'a'; 800 << 10]).await.is_ok());
    assert_eq!(
        refused(word.parse_latex(vec![b'a'; (800 << 10) + 1]).await).0,
        400
    );
    for ast in ["[]", "{}", "{", r#"{"blocks":[{"t":"RawInline"}]}"#] {
        assert_eq!(refused(word.export_markdown(ast.into()).await).0, 400);
    }
}

#[tokio::test]
async fn one_conversion_at_a_time_and_none_after_stopping() {
    let setup = Setup::new();
    let word = setup.word();
    setup.write("wait", b"");
    let ask = || {
        let word = word.clone();
        tokio::spawn(async move { word.parse_latex("only in this test".into()).await })
    };
    let first = ask();
    let started = setup.path("asked/arguments");
    until(|| started.exists()).await;
    let folders = || folders_with(&setup, "input.tex");
    let second = ask();
    until(|| word.report()["queued"] == 1).await;
    // Nobody waits for the first any more: it ends, and the next one starts.
    fs::remove_file(&started).unwrap();
    first.abort();
    until(|| started.exists()).await;
    assert_eq!(folders(), 1);
    word.stop();
    let (status, _) = refused(second.await.unwrap());
    assert_eq!(status, 503);
    word.stopped().await;
    assert_eq!(word.report()["active"], 0);
    assert_eq!(folders(), 0);
    assert_eq!(refused(word.parse_latex("a".into()).await).0, 503);
}

/// How many work folders of this program's documents hold `name`. Other tests
/// run at the same time, so only those with this test's text count.
fn folders_with(setup: &Setup, name: &str) -> usize {
    let text = fs::read(setup.path("asked").join(name)).unwrap_or_default();
    let work = fs::read_dir(std::env::temp_dir()).unwrap();
    let mine = |folder: &Path| fs::read(folder.join(name)).is_ok_and(|found| found == text);
    work.filter(|entry| {
        let folder = entry.as_ref().unwrap().path();
        let ours = folder
            .file_name()
            .unwrap()
            .to_string_lossy()
            .starts_with("viet-latex-");
        ours && mine(&folder)
    })
    .count()
}
