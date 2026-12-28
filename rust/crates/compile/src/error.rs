//! Errors the service reports, and the JSON body they become.

use hyper::StatusCode;
use serde_json::{Map, Value};

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ServiceError {
    pub status: StatusCode,
    pub message: String,
    pub log: String,
    pub line: u32,
    /// Hashes of files the client has to send first.
    pub missing: Vec<String>,
}

impl ServiceError {
    pub fn new(status: StatusCode, message: impl Into<String>) -> Self {
        Self {
            status,
            message: message.into(),
            log: String::new(),
            line: 0,
            missing: Vec::new(),
        }
    }

    pub fn stopping() -> Self {
        Self::new(
            StatusCode::SERVICE_UNAVAILABLE,
            "Backend đang dừng. Vui lòng mở lại ứng dụng rồi thử lại.",
        )
    }

    pub fn body(&self) -> Vec<u8> {
        let mut body = Map::new();
        body.insert("error".into(), self.message.clone().into());
        if !self.log.is_empty() {
            body.insert("log".into(), self.log.clone().into());
        }
        if self.line > 0 {
            body.insert("line".into(), self.line.into());
        }
        if !self.missing.is_empty() {
            body.insert("missing".into(), self.missing.clone().into());
        }
        encode(&Value::Object(body))
    }
}

/// Encodes like Go's `json.Encoder`: HTML characters and the two JavaScript
/// line separators are escaped, and a newline ends the value.
pub fn encode(value: &Value) -> Vec<u8> {
    let mut text = String::new();
    for character in value.to_string().chars() {
        match character {
            '<' | '>' | '&' | '\u{2028}' | '\u{2029}' => {
                text.push_str(&format!("\\u{:04x}", character as u32));
            }
            other => text.push(other),
        }
    }
    text.push('\n');
    text.into_bytes()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn optional_fields_appear_only_when_set() {
        let mut error = ServiceError::new(StatusCode::UNPROCESSABLE_ENTITY, "Lỗi <b>&");
        assert_eq!(
            error.body(),
            "{\"error\":\"Lỗi \\u003cb\\u003e\\u0026\"}\n".as_bytes()
        );
        error.log = "a\u{2028}".into();
        error.line = 3;
        assert_eq!(
            error.body(),
            "{\"error\":\"Lỗi \\u003cb\\u003e\\u0026\",\"line\":3,\"log\":\"a\\u2028\"}\n"
                .as_bytes()
        );
    }
}
