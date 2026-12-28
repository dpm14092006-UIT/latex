//! The Gemini assistant. The page chooses what to do but never sees the key.

use std::fs;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::sync::Mutex as Lock;
use std::time::Instant;

use serde_json::{Value, json};
use tokio::sync::Mutex;
use tokio_util::sync::CancellationToken;
use vietlatex_net::gemini::{self, ACTIONS, Gemini, Model};
use vietlatex_pdf::file;

use crate::{Result, key};

const ADDRESS: &str = "https://generativelanguage.googleapis.com/v1beta";
/// The key of the Electron version was locked with a secret of Electron, so it
/// has to be entered once more. That file stays for as long as it is not used.
const FILE: &str = "ai-key-v2.json";
const OLD_FILE: &str = "ai-v1.json";
const NO_KEY: &str = "Chưa nhập API key Gemini. Mở Cài đặt → Trợ lý AI.";

pub struct Assistant {
    folder: PathBuf,
    gemini: Gemini,
    /// Held while the settings change.
    turn: Mutex<()>,
    running: Lock<CancellationToken>,
}

#[derive(Default)]
struct Settings {
    key: String,
    model: String,
}

impl Assistant {
    pub fn new(folder: &Path) -> Self {
        #[cfg(debug_assertions)]
        let test = std::env::var("VIETLATEX_TEST_GEMINI_API").ok();
        #[cfg(not(debug_assertions))]
        let test: Option<String> = None;
        let test = test.filter(|address| address.starts_with("http://127.0.0.1:"));
        Self {
            folder: folder.into(),
            gemini: Gemini::new(test.as_deref().unwrap_or(ADDRESS)),
            turn: Mutex::default(),
            running: Lock::default(),
        }
    }

    fn read(&self) -> Result<Settings> {
        let text = match fs::read(self.folder.join(FILE)) {
            Ok(text) => text,
            Err(error) if error.kind() == ErrorKind::NotFound => return Ok(Settings::default()),
            Err(error) => return Err(format!("Không đọc được cài đặt AI: {error}")),
        };
        let saved: Value = serde_json::from_slice(&text).unwrap_or_default();
        let text = |name: &str| saved[name].as_str().unwrap_or_default().to_owned();
        if saved["version"] != 2 {
            return Ok(Settings::default());
        }
        let model = Some(text("model")).filter(|model| gemini::is_model(model));
        Ok(Settings {
            key: text("key"),
            model: model.unwrap_or_default(),
        })
    }

    fn write(&self, key: &str, model: &str) -> Result<()> {
        let text = json!({"version": 2, "key": key, "model": model}).to_string();
        file::write(&self.folder.join(FILE), text.as_bytes())
    }

    /// The key and the model to ask with.
    fn secret(&self) -> Result<(String, String)> {
        let saved = self.read()?;
        if saved.key.is_empty() {
            return Err(NO_KEY.into());
        }
        let key = key::reveal(&saved.key).ok_or(
            "Không giải mã được API key (tài khoản hệ điều hành đã đổi?). Hãy nhập lại key.",
        )?;
        Ok((key, saved.model))
    }

    fn ticket(&self) -> CancellationToken {
        let running = self.running.lock();
        running.unwrap_or_else(|error| error.into_inner()).clone()
    }

    /// Ends what is being asked; later questions are not affected.
    pub fn cancel(&self) {
        let running = self.running.lock();
        let mut running = running.unwrap_or_else(|error| error.into_inner());
        std::mem::take(&mut *running).cancel();
    }

    pub async fn idle(&self) {
        drop(self.turn.lock().await);
    }

    pub fn actions() -> Value {
        let entry = |action: &gemini::Action| json!({"id": action.id, "label": action.label});
        ACTIONS.iter().map(entry).collect()
    }

    pub async fn status(&self) -> Result<Value> {
        let _turn = self.turn.lock().await;
        let saved = self.read()?;
        Ok(json!({
            "provider": "gemini",
            "configured": !saved.key.is_empty(),
            "model": saved.model,
            "encryption": true,
        }))
    }

    /// Keeps a key after Google accepted it.
    pub async fn set_key(&self, key: &str) -> Result<Value> {
        let _turn = self.turn.lock().await;
        let key = key.trim();
        if !gemini::is_key(key) {
            return Err(
                "API key không đúng định dạng. Sao chép lại key từ Google AI Studio.".into(),
            );
        }
        let models = self.gemini.models(key, &self.ticket()).await?;
        let preferred = gemini::preferred_model(&models)
            .ok_or("Key hợp lệ nhưng không có model Gemini nào dùng được.")?;
        let saved = self.read()?.model;
        let is_known = models.iter().any(|model| model.id == saved);
        let model = if is_known { &saved } else { &preferred.id };
        self.write(&key::protect(key)?, model)?;
        Ok(json!({"configured": true, "model": model, "models": list(&models)}))
    }

    pub async fn clear_key(&self) -> Result<Value> {
        let _turn = self.turn.lock().await;
        key::forget();
        for name in [FILE, OLD_FILE] {
            match fs::remove_file(self.folder.join(name)) {
                Err(error) if error.kind() != ErrorKind::NotFound => {
                    return Err(format!("Không xóa được API key: {error}"));
                }
                _ => {}
            }
        }
        Ok(json!({"configured": false, "model": ""}))
    }

    pub async fn models(&self) -> Result<Value> {
        let (key, _) = self.secret()?;
        Ok(list(&self.gemini.models(&key, &self.ticket()).await?))
    }

    pub async fn set_model(&self, id: &str) -> Result<Value> {
        let _turn = self.turn.lock().await;
        if !gemini::is_model(id) {
            return Err("Model không hợp lệ.".into());
        }
        let saved = self.read()?;
        if saved.key.is_empty() {
            return Err(NO_KEY.into());
        }
        self.write(&saved.key, id)?;
        Ok(json!({"model": id}))
    }

    pub async fn generate(&self, request: &Value) -> Result<Value> {
        let (key, model) = self.secret()?;
        let part = |name: &str| request[name].as_str().unwrap_or_default();
        let started = Instant::now();
        let question = (part("action"), part("text"), part("context"));
        let answer = self
            .gemini
            .generate((&key, &model), question, &self.ticket())
            .await?;
        Ok(json!({
            "text": answer.text,
            "model": model,
            "truncated": answer.truncated,
            "elapsedMs": started.elapsed().as_millis() as u64,
        }))
    }

    pub async fn formula(&self, request: &Value) -> Result<Value> {
        let (key, model) = self.secret()?;
        let image = request["data"].as_str().unwrap_or_default();
        let is_agreed = request["consent"] == true;
        let formula = self
            .gemini
            .formula((&key, &model), (image, is_agreed), &self.ticket())
            .await?;
        Ok(formula.into())
    }
}

fn list(models: &[Model]) -> Value {
    let entry = |model: &Model| json!({"id": model.id, "label": model.label});
    models.iter().map(entry).collect()
}
