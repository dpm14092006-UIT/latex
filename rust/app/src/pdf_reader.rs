//! Reads PDF files into documents, after asking the user where it takes long.

use std::path::Path;
use std::sync::Mutex as Lock;

use serde_json::{Value, json};
use tauri::AppHandle;
use tokio::sync::Mutex;
use tokio_util::sync::CancellationToken;
use vietlatex_pdf::engine::{Engine, Outcome, Settings};

use crate::{Result, dialogs, log, window};

const BUSY: &str = "Đang đọc một PDF khác. Hãy chờ xong hoặc hủy trong menu Tệp → Nhập.";

pub struct Reader {
    engine: Engine,
    /// Held from the question to the end.
    turn: Mutex<()>,
    running: Lock<CancellationToken>,
}

impl Reader {
    pub fn new(profile: &Path) -> Self {
        Self {
            engine: Engine::new(
                &profile.join("pdf-engine"),
                &std::env::temp_dir(),
                Settings::default(),
            ),
            turn: Mutex::default(),
            running: Lock::default(),
        }
    }

    pub fn cancel(&self) {
        let running = self.running.lock();
        running.unwrap_or_else(|error| error.into_inner()).cancel();
    }

    pub async fn idle(&self) {
        drop(self.turn.lock().await);
    }

    /// `text` tells the page to read only the text itself; `reason` says why
    /// when the reader failed.
    pub async fn read(&self, handle: &AppHandle, pdf: &[u8], pages: u32) -> Result<Value> {
        let _turn = self.turn.try_lock().map_err(|_| BUSY)?;
        if !self.engine.is_available() {
            return Ok(json!({"status": "text"}));
        }
        let cancel = CancellationToken::new();
        {
            let running = self.running.lock();
            *running.unwrap_or_else(|error| error.into_inner()) = cancel.clone();
        }
        if let Some(question) = self.engine.question(pages.max(1)) {
            let message = format!("{}\n\n{}", question.message, question.detail);
            match dialogs::ask(handle, "Nhập PDF", &message, &question.buttons).await {
                0 => {}
                1 => return Ok(json!({"status": "text"})),
                _ => return Ok(json!({"status": "cancelled"})),
            }
        }
        let progress = |text: String| window::tell(handle, "pdf-engine", &text.into());
        Ok(match self.engine.read(pdf, &cancel, progress).await? {
            Outcome::Pages(pages) => json!({"status": "done", "pages": pages}),
            Outcome::Cancelled => json!({"status": "cancelled"}),
            Outcome::Failed { reason, log } => {
                log::error(format!("Bộ đọc PDF: {reason}\n{log}"));
                json!({"status": "text", "reason": reason})
            }
        })
    }
}
