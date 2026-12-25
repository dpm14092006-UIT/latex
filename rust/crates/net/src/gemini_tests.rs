use super::*;
use crate::test_server::{Server, answer, ok, stuck};

const KEY_TEXT: &str = "test-key-0123456789-abcdef";
const MODEL_ID: &str = "models/gemini-2.5-flash";

fn said(text: &str, reason: &str) -> Value {
    json!({"candidates": [{"finishReason": reason, "content": {"parts": [{"text": text}]}}]})
}

async fn ask(server: &Server, action: (&str, &str, &str)) -> Result<Answer> {
    let gemini = Gemini::new(&server.address);
    let cancel = CancellationToken::new();
    gemini.generate((KEY_TEXT, MODEL_ID), action, &cancel).await
}

#[tokio::test]
async fn sends_the_text_with_the_prompt_of_the_action() {
    let server = Server::start(|_| ok(said(" ```latex\nxin chào\n``` ", "MAX_TOKENS"))).await;
    let context = "é".repeat(MAX_CONTEXT + 5);
    let answer = ask(&server, ("grammar", "a \"b\"", &context))
        .await
        .unwrap();
    let expected = Answer {
        text: "xin chào".into(),
        truncated: true,
    };
    assert_eq!(answer, expected);
    ask(&server, ("academic", "a", "")).await.unwrap();

    let requests = server.requests.lock().unwrap();
    let (head, body) = &requests[0];
    assert!(head.starts_with("POST /models/gemini-2.5-flash:generateContent HTTP"));
    assert!(head.contains(&format!("x-goog-api-key: {KEY_TEXT}")));
    let body: Value = serde_json::from_str(body).unwrap();
    let text = body["contents"][0]["parts"][0]["text"].as_str().unwrap();
    assert!(text.starts_with("a \"b\"\n\n--- Đoạn mã LaTeX liên quan ---\né"));
    assert!(text.ends_with('é') && text.matches('é').count() == MAX_CONTEXT);
    assert_eq!(body["generationConfig"]["temperature"], 0.1);
    let prompt = body["systemInstruction"]["parts"][0]["text"]
        .as_str()
        .unwrap();
    assert!(prompt.starts_with("Sửa lỗi ngữ pháp") && prompt.contains(r"\cite{...}"));
    let body: Value = serde_json::from_str(&requests[1].1).unwrap();
    assert_eq!(body["contents"][0]["parts"][0]["text"], "a");
    assert_eq!(body["generationConfig"]["temperature"], 0.4);
}

#[tokio::test]
async fn refuses_before_sending() {
    let server = Server::start(|_| ok(said("x", "STOP"))).await;
    let longest = "é".repeat(MAX_TEXT);
    let long = longest.clone() + "é";
    for (action, message) in [
        (("other", "a", ""), "Thao tác AI"),
        (("toString", "a", ""), "Thao tác AI"),
        (("grammar", " \n", ""), "Chưa có nội dung"),
        (("grammar", &long, ""), "Nội dung vượt 20.000 ký tự"),
    ] {
        let error = ask(&server, action).await.unwrap_err();
        assert!(error.starts_with(message), "{error}");
    }
    let gemini = Gemini::new(&server.address);
    let cancel = CancellationToken::new();
    for model in ["", "gemini", "models/../keys", "models/a:b"] {
        let error = gemini
            .generate((KEY_TEXT, model), ("grammar", "a", ""), &cancel)
            .await;
        assert_eq!(error, Err("Chưa chọn model Gemini.".into()));
    }
    assert!(
        gemini
            .formula((KEY_TEXT, MODEL_ID), ("AAAA", false), &cancel)
            .await
            .is_err()
    );
    assert!(server.paths().is_empty());
    assert!(ask(&server, ("grammar", &longest, "")).await.is_ok());
}

#[tokio::test]
async fn explains_answers_without_text() {
    let thinking =
        json!({"candidates": [{"content": {"parts": [{"text": "x", "thought": true}]}}]});
    for (data, message) in [
        (
            json!({"promptFeedback": {"blockReason": "OTHER"}}),
            "Gemini từ chối xử lý nội dung này.",
        ),
        (said("", "SAFETY"), "Gemini từ chối xử lý nội dung này."),
        (said(" ", "STOP"), "Gemini không trả về kết quả."),
        (thinking, "Gemini không trả về kết quả."),
        (json!(null), "Gemini không trả về kết quả."),
        (json!([1]), "Gemini không trả về kết quả."),
    ] {
        let server = Server::start(move |_| ok(&data)).await;
        assert_eq!(
            ask(&server, ("grammar", "a", "")).await,
            Err(message.into())
        );
    }
}

#[tokio::test]
async fn explains_failures_without_the_key() {
    let other = Server::start(|_| ok(said("x", "STOP"))).await;
    let to = format!("Location: {}/\r\n", other.address);
    let region = br#"{"error": {"message": "User LOCATION is not supported"}}"#;
    let invalid =
        br#"{"error": {"details": [{}, {"reason": "API_KEY_INVALID"}], "message": "location"}}"#;
    for (reply, message) in [
        (answer("400 x", "", invalid), "API key Gemini không hợp lệ"),
        (
            answer("401 x", "", b"<html>"),
            "API key Gemini không hợp lệ",
        ),
        (answer("400 x", "", region), "chưa hỗ trợ khu vực"),
        (answer("400 x", "", b"{}"), "Gemini báo lỗi (HTTP 400)."),
        (answer("403 x", "", b"{}"), "Key không có quyền"),
        (answer("404 x", "", b"{}"), "Model không còn"),
        (answer("429 x", "", b"{}"), "Đã hết hạn mức"),
        (answer("500 x", "", b"{}"), "Máy chủ Gemini đang lỗi"),
        (answer("503 x", "", b"{}"), "Máy chủ Gemini đang lỗi"),
        (
            answer("302 x", &to, b""),
            "Không kết nối được Google Gemini",
        ),
        (
            b"HTTP/1.1 200 OK\r\nContent-Length: 9\r\n\r\n{".to_vec(),
            "Không kết nối được Google Gemini",
        ),
    ] {
        let server = Server::start(move |_| reply.clone()).await;
        let error = ask(&server, ("grammar", "a", "")).await.unwrap_err();
        assert!(error.contains(message), "{error}");
        assert!(!error.contains(KEY_TEXT));
    }
    // The key does not follow a redirect.
    assert!(other.paths().is_empty());
}

#[tokio::test]
async fn stops_when_cancelled_or_too_slow() {
    let server = Server::start(|_| stuck("HTTP/1.1 200 OK\r\n")).await;
    let mut gemini = Gemini::new(&server.address);
    let cancel = CancellationToken::new();
    let (models, ()) = tokio::join!(gemini.models(KEY_TEXT, &cancel), async {
        while server.paths().is_empty() {
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
        cancel.cancel();
    });
    assert_eq!(models, Err("Đã hủy yêu cầu.".into()));
    gemini.time_limit = Duration::from_millis(100);
    let models = gemini.models(KEY_TEXT, &CancellationToken::new()).await;
    assert_eq!(models, Err("Gemini không trả lời kịp; hãy thử lại.".into()));
}

#[tokio::test]
async fn lists_only_models_for_text() {
    let model =
        |name: &str| json!({"name": name, "supportedGenerationMethods": ["generateContent"]});
    let mut named = model("models/gemini-2.5-pro");
    named["displayName"] = json!("é".repeat(101));
    let list = json!({"models": [
        model(MODEL_ID), named, model("models/gemini-embedding-1"), model("models/gemini-2.5-flash-TTS"),
        model("models/gemma-3"), model("gemini-1"), model("models/gemini/x"), {"name": "models/gemini-3"},
        {"name": "models/gemini-3", "supportedGenerationMethods": ["countTokens"]}, null,
    ]});
    let server = Server::start(move |_| ok(&list)).await;
    let (gemini, cancel) = (Gemini::new(&server.address), CancellationToken::new());
    let models = gemini.models(KEY_TEXT, &cancel);
    let labels: Vec<String> = models
        .await
        .unwrap()
        .into_iter()
        .map(|model| model.label)
        .collect();
    assert_eq!(labels, ["gemini-2.5-flash".to_owned(), "é".repeat(100)]);
    assert_eq!(server.paths(), ["/models?pageSize=200"]);
}

#[test]
fn prefers_the_newest_stable_flash_model() {
    for (ids, expected) in [
        (
            &[
                "gemini-2.5-pro",
                "gemini-2.0-flash",
                "gemini-2.5-flash",
                "gemini-2.5-flash-lite",
            ][..],
            Some(2),
        ),
        (&["gemini-2.9-flash", "gemini-2.10-flash"], Some(1)),
        (
            &[
                "gemini-2.5-flash",
                "gemini-3-flash-preview",
                "gemini-9-flash-001",
                "gemini-flash-latest",
            ],
            Some(0),
        ),
        (&["gemini-2.5-pro", "gemini-3-pro"], Some(1)),
        (&["gemini-3-flash", "gemini-3.0-flash"], Some(0)),
        (&["gemini-exp", "gemini-3-preview"], Some(0)),
        (&[], None),
    ] {
        let models: Vec<Model> = ids
            .iter()
            .map(|id| Model {
                id: (*id).into(),
                label: String::new(),
            })
            .collect();
        assert_eq!(
            preferred_model(&models),
            expected.map(|index| &models[index]),
            "{ids:?}"
        );
    }
}

#[test]
fn recognises_keys() {
    assert!(is_key(KEY_TEXT) && is_key(&"a".repeat(200)));
    for key in [
        "",
        "short",
        "with space 0123456789012",
        &"a".repeat(201),
        "0123456789012345678\n1",
    ] {
        assert!(!is_key(key));
    }
}
