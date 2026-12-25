//! The Gemini assistant. Prompts are fixed per action, so the page can choose
//! what to do but not use the key for something else. The key is only ever
//! sent in a header, and never appears in a message.

use std::sync::LazyLock;
use std::time::Duration;

use regex::Regex;
use reqwest::{Client, Method, header::HeaderValue, redirect::Policy};
use serde_json::{Value, json};
use tokio::time::timeout;
use tokio_util::sync::CancellationToken;

use crate::script::{is_truthy, length, start, trim};
use crate::{Result, formula};

pub const ADDRESS: &str = "https://generativelanguage.googleapis.com/v1beta";
const MAX_TEXT: usize = 20_000;
const MAX_CONTEXT: usize = 8_000;
const MAX_ANSWER: usize = 16 << 20;
const TIME_LIMIT: Duration = Duration::from_secs(90);

macro_rules! keep_latex {
    ($before:literal) => {
        concat!(
            $before,
            r" Giữ nguyên mọi lệnh LaTeX, công thức ($...$, \(...\), \[...\]), \cite{...}, \citet{...}, \ref{...}, \label{...} và tên riêng. Chỉ trả về kết quả, không giải thích, không bọc trong khối mã."
        )
    };
}

pub struct Action {
    pub id: &'static str,
    pub label: &'static str,
    prompt: &'static str,
}

pub const ACTIONS: [Action; 6] = [
    Action {
        id: "academic",
        label: "Viết lại văn phong học thuật",
        prompt: keep_latex!(
            "Viết lại đoạn văn sau theo văn phong học thuật rõ ràng, giữ nguyên ngôn ngữ gốc và ý nghĩa."
        ),
    },
    Action {
        id: "grammar",
        label: "Sửa ngữ pháp và chính tả",
        prompt: keep_latex!(
            "Sửa lỗi ngữ pháp, chính tả và dấu câu trong đoạn văn sau, thay đổi ít nhất có thể, giữ nguyên ngôn ngữ gốc."
        ),
    },
    Action {
        id: "to-english",
        label: "Dịch sang tiếng Anh",
        prompt: keep_latex!("Dịch đoạn văn sau sang tiếng Anh học thuật."),
    },
    Action {
        id: "to-vietnamese",
        label: "Dịch sang tiếng Việt",
        prompt: keep_latex!("Dịch đoạn văn sau sang tiếng Việt học thuật, tự nhiên."),
    },
    Action {
        id: "abstract",
        label: "Tóm tắt thành Abstract",
        prompt: keep_latex!(
            "Viết một đoạn Abstract (150–250 từ) cho nội dung sau, cùng ngôn ngữ với nội dung."
        ),
    },
    Action {
        id: "explain-error",
        label: "Giải thích lỗi biên dịch",
        prompt: "Giải thích ngắn gọn bằng tiếng Việt nguyên nhân lỗi XeLaTeX sau và cách sửa cụ thể. Nếu có đoạn mã kèm theo, chỉ ra dòng hoặc lệnh cần sửa.",
    },
];

fn pattern(pattern: &str) -> Regex {
    Regex::new(pattern).unwrap()
}

static KEY: LazyLock<Regex> = LazyLock::new(|| pattern("^[A-Za-z0-9_-]{20,200}$"));
static MODEL: LazyLock<Regex> = LazyLock::new(|| pattern("^models/[A-Za-z0-9._-]{1,100}$"));
static NOT_FOR_TEXT: LazyLock<Regex> =
    LazyLock::new(|| pattern("(?i)embedding|image|tts|audio|live"));
static UNSTABLE: LazyLock<Regex> =
    LazyLock::new(|| pattern("(?i)preview|exp|lite|latest|[0-9]{3,}$"));
static VERSION: LazyLock<Regex> = LazyLock::new(|| pattern(r"gemini-([0-9]+)(?:\.([0-9]+))?"));
static FENCE: LazyLock<Regex> = LazyLock::new(|| pattern("(?s)^```[a-zA-Z]*\n(.*?)\n```$"));

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Model {
    pub id: String,
    pub label: String,
}

#[derive(Debug, PartialEq, Eq)]
pub struct Answer {
    pub text: String,
    /// The answer reached its longest length.
    pub truncated: bool,
}

pub struct Gemini {
    client: Client,
    address: String,
    time_limit: Duration,
}

impl Gemini {
    pub fn new(address: &str) -> Self {
        Self {
            client: Client::builder()
                .redirect(Policy::none())
                .build()
                // Fails only where the system has no TLS at all.
                .unwrap_or_default(),
            address: address.into(),
            time_limit: TIME_LIMIT,
        }
    }

    /// The models that can edit text. Also how a new key is checked.
    pub async fn models(&self, key: &str, cancel: &CancellationToken) -> Result<Vec<Model>> {
        let data = self.call("models?pageSize=200", key, None, cancel).await?;
        let models = data["models"].as_array().into_iter().flatten();
        Ok(models.filter_map(model).collect())
    }

    /// `context` is source code that helps to explain `text`.
    pub async fn generate(
        &self,
        (key, model): (&str, &str),
        (action, text, context): (&str, &str, &str),
        cancel: &CancellationToken,
    ) -> Result<Answer> {
        let action = ACTIONS.iter().find(|known| known.id == action);
        let action = action.ok_or("Thao tác AI không hợp lệ.")?;
        if trim(text).is_empty() {
            return Err("Chưa có nội dung để gửi.".into());
        }
        if length(text) > MAX_TEXT {
            return Err("Nội dung vượt 20.000 ký tự; hãy chọn đoạn ngắn hơn.".into());
        }
        let context = start(context, MAX_CONTEXT);
        let text = if context.is_empty() {
            text.to_owned()
        } else {
            format!("{text}\n\n--- Đoạn mã LaTeX liên quan ---\n{context}")
        };
        let temperature = if action.id == "grammar" { 0.1 } else { 0.4 };
        let body = json!({
            "systemInstruction": { "parts": [{ "text": action.prompt }] },
            "contents": [{ "role": "user", "parts": [{ "text": text }] }],
            "generationConfig": { "temperature": temperature, "maxOutputTokens": 8192 },
        });
        let data = self.ask(key, model, &body, cancel).await?;
        let candidate = &data["candidates"][0];
        let reason = &candidate["finishReason"];
        let refused = "Gemini từ chối xử lý nội dung này.";
        if is_truthy(&data["promptFeedback"]["blockReason"]) {
            return Err(refused.into());
        }
        let text = formula::spoken(candidate);
        let text = trim(&text);
        if text.is_empty() {
            let none = "Gemini không trả về kết quả.";
            return Err(if reason == "SAFETY" { refused } else { none }.into());
        }
        let inner = FENCE.captures(text).and_then(|found| found.get(1));
        Ok(Answer {
            text: inner.map_or(text, |inner| inner.as_str()).into(),
            truncated: reason == "MAX_TOKENS",
        })
    }

    /// The formula in a picture. See `formula::request`.
    pub async fn formula(
        &self,
        (key, model): (&str, &str),
        (image, consent): (&str, bool),
        cancel: &CancellationToken,
    ) -> Result<String> {
        let body = formula::request(image, consent)?;
        formula::result(&self.ask(key, model, &body, cancel).await?)
    }

    async fn ask(
        &self,
        key: &str,
        model: &str,
        body: &Value,
        cancel: &CancellationToken,
    ) -> Result<Value> {
        if !is_model(model) {
            return Err("Chưa chọn model Gemini.".into());
        }
        let path = format!("{model}:generateContent");
        self.call(&path, key, Some(body), cancel).await
    }

    async fn call(
        &self,
        path: &str,
        key: &str,
        body: Option<&Value>,
        cancel: &CancellationToken,
    ) -> Result<Value> {
        let exchange = timeout(self.time_limit, self.exchange(path, key, body));
        let answer = tokio::select! {
            biased;
            () = cancel.cancelled() => return Err("Đã hủy yêu cầu.".into()),
            answer = exchange => answer,
        };
        let (status, data) = answer
            .map_err(|_| "Gemini không trả lời kịp; hãy thử lại.")?
            .ok_or("Không kết nối được Google Gemini. Kiểm tra mạng rồi thử lại.")?;
        if (200..300).contains(&status) {
            Ok(data)
        } else {
            Err(describe_failure(status, &data))
        }
    }

    async fn exchange(&self, path: &str, key: &str, body: Option<&Value>) -> Option<(u16, Value)> {
        let mut key = HeaderValue::from_str(key).ok()?;
        key.set_sensitive(true);
        let method = body.map_or(Method::GET, |_| Method::POST);
        let mut request = self
            .client
            .request(method, format!("{}/{path}", self.address))
            .header("x-goog-api-key", key);
        if let Some(body) = body {
            request = request
                .header("content-type", "application/json")
                .body(body.to_string());
        }
        let mut response = request.send().await.ok()?;
        if response.status().is_redirection() {
            return None;
        }
        let mut data = Vec::new();
        while let Some(piece) = response.chunk().await.ok()? {
            if data.len() + piece.len() > MAX_ANSWER {
                return None;
            }
            data.extend_from_slice(&piece);
        }
        let status = response.status().as_u16();
        Some((status, serde_json::from_slice(&data).unwrap_or_default()))
    }
}

/// Whether this can be a key at all.
pub fn is_key(key: &str) -> bool {
    KEY.is_match(key)
}

pub fn is_model(id: &str) -> bool {
    MODEL.is_match(id)
}

fn model(model: &Value) -> Option<Model> {
    let id = model["name"].as_str().filter(|id| is_model(id))?;
    let methods = model["supportedGenerationMethods"].as_array()?;
    let is_usable = id.to_ascii_lowercase().contains("gemini")
        && methods.iter().any(|method| method == "generateContent")
        && !NOT_FOR_TEXT.is_match(id);
    let label = match model["displayName"].as_str() {
        Some(name) => start(name, 100),
        None => id.trim_start_matches("models/"),
    };
    is_usable.then(|| Model {
        id: id.into(),
        label: label.into(),
    })
}

/// The newest stable "flash" model: fast and inexpensive for editing.
pub fn preferred_model(models: &[Model]) -> Option<&Model> {
    let version = |model: &Model| {
        let found = VERSION.captures(&model.id);
        let part = |index| {
            let part = found.as_ref()?.get(index)?.as_str();
            part.parse::<f64>().ok()
        };
        [part(1).unwrap_or(0.0), part(2).unwrap_or(0.0)]
    };
    let is_stable = |model: &&Model| !UNSTABLE.is_match(&model.id);
    let is_flash = |model: &&Model| model.id.to_ascii_lowercase().contains("flash");
    // Of two equal versions, the first in the list.
    let newest = |best, model| {
        if version(model) > version(best) {
            model
        } else {
            best
        }
    };
    let stable = || models.iter().filter(is_stable);
    let flash = stable().filter(is_flash).reduce(newest);
    flash.or_else(|| stable().reduce(newest)).or(models.first())
}

fn describe_failure(status: u16, data: &Value) -> String {
    let error = &data["error"];
    let details = error["details"].as_array().into_iter().flatten();
    let reason = details
        .map(|detail| &detail["reason"])
        .find(|reason| is_truthy(reason))
        .unwrap_or(&error["status"]);
    let message = error["message"].as_str().unwrap_or_default();
    let message = message.to_ascii_lowercase();
    let is_region = message.contains("location") || message.contains("region");
    match status {
        _ if reason == "API_KEY_INVALID" => "API key Gemini không hợp lệ hoặc đã bị thu hồi.",
        401 => "API key Gemini không hợp lệ hoặc đã bị thu hồi.",
        403 => "Key không có quyền dùng Gemini API (kiểm tra dự án trong Google AI Studio).",
        429 => "Đã hết hạn mức Gemini (miễn phí hoặc trả phí). Đợi một lúc hoặc kiểm tra hạn mức trong Google AI Studio.",
        404 => "Model không còn khả dụng; chọn model khác.",
        400 if is_region => "Gemini API chưa hỗ trợ khu vực hiện tại.",
        500.. => "Máy chủ Gemini đang lỗi; thử lại sau.",
        _ => return format!("Gemini báo lỗi (HTTP {status})."),
    }
    .into()
}

#[cfg(test)]
#[path = "gemini_tests.rs"]
mod tests;
