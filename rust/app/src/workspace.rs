//! The documents of the user, in the database. One thread holds it and answers
//! requests in turn; between them it takes over old backups and makes copies.

use std::panic::{AssertUnwindSafe, catch_unwind};
use std::path::PathBuf;
use std::sync::mpsc::{Receiver, Sender, TryRecvError, channel};
use std::thread;
use std::time::{Duration, Instant};

use serde_json::{Value, json};
use tokio::sync::oneshot;
use vietlatex_store::Session;

use crate::{Result, log};

const SNAPSHOT_EVERY: Duration = Duration::from_secs(2 * 60);
const COPY_EVERY: Duration = Duration::from_secs(10 * 60);
/// A copy may take this part of the time at most.
const COPY_SHARE: u32 = 1000;

type Job = Box<dyn FnOnce(&mut Kept) + Send>;
/// An error with its kind, see [`Session::request`].
type Answer = std::result::Result<(Value, Vec<u8>), (&'static str, String)>;

pub struct Workspace(Sender<Job>);

struct Kept {
    folder: PathBuf,
    session: Session,
    /// What opening found, once open.
    found: Option<Value>,
    /// Read before the page asks.
    prepared: Option<Answer>,
    is_told: bool,
    has_old_backups: bool,
    snapshot_at: Option<Instant>,
    copy_at: Instant,
    is_copy_due: bool,
    is_closed: bool,
}

impl Workspace {
    /// Reads the documents while the window is still being made.
    pub fn open(folder: PathBuf) -> Self {
        let (sender, jobs) = channel();
        thread::spawn(move || {
            let mut kept = Kept::new(folder);
            kept.prepared = Some(kept.read());
            kept.serve(&jobs);
        });
        Self(sender)
    }

    async fn run<T: Send + 'static>(
        &self,
        work: impl FnOnce(&mut Kept) -> Result<T> + Send + 'static,
    ) -> Result<T> {
        let (sender, answer) = oneshot::channel();
        let job: Job = Box::new(move |kept| {
            let _ = sender.send(work(kept));
        });
        let stopped = "Kho dữ liệu đã dừng.";
        self.0.send(job).map_err(|_| stopped)?;
        answer.await.map_err(|_| stopped)?
    }

    async fn request(&self, header: Value) -> Result<(Value, Vec<u8>)> {
        self.run(move |kept| told(kept.request(&header, &[]))).await
    }

    /// What is known of the workspace, and its text; none before the first save.
    pub async fn load(&self) -> Result<Option<(Value, Vec<u8>)>> {
        self.run(Kept::load).await
    }

    /// Saves the workspace. Unless `whole`, unchanged documents are only named
    /// by their id, and known files by their hash.
    pub async fn save(&self, text: Vec<u8>, whole: bool) -> Result<Value> {
        self.run(move |kept| kept.save(&text, whole)).await
    }

    /// The media type and the bytes of a file by its hash.
    pub async fn read_file(&self, hash: &str) -> Option<(String, Vec<u8>)> {
        match self.request(json!({"action": "read", "hash": hash})).await {
            Ok((value, bytes)) => Some((
                value["mediaType"].as_str().unwrap_or_default().into(),
                bytes,
            )),
            Err(error) => {
                log::error(format!("Không đọc được tệp trong kho dữ liệu: {error}"));
                None
            }
        }
    }

    /// What is known of a file after keeping it; null when it was not kept, and
    /// then it stays in the document.
    pub async fn store_file(&self, bytes: Vec<u8>) -> Value {
        let put = move |kept: &mut Kept| told(kept.request(&json!({"action": "put"}), &bytes));
        match self.run(put).await {
            Ok((mut value, _)) => value["file"].take(),
            Err(error) => {
                log::error(format!("Không cất được tệp vào kho dữ liệu: {error}"));
                Value::Null
            }
        }
    }

    /// Keeps the workspace as it was saved last. Null without one.
    pub async fn back_up(&self, reason: &'static str) -> Result<Value> {
        let (value, _) = self
            .request(json!({"action": "snapshot", "reason": reason}))
            .await?;
        let id = &value["id"];
        Ok(if id.is_null() {
            Value::Null
        } else {
            json!({"id": id})
        })
    }

    /// Every backup is in the database before they are listed. Saves go between
    /// one old file and the next.
    async fn take_over_backups(&self) -> Result<()> {
        while self
            .run(|kept| {
                kept.take_over_backup();
                Ok(kept.has_old_backups)
            })
            .await?
        {}
        Ok(())
    }

    pub async fn backups(&self) -> Result<Value> {
        self.take_over_backups().await?;
        let (value, _) = self.request(json!({"action": "snapshots"})).await?;
        let rows = value["snapshots"].as_array().into_iter().flatten();
        let entry = |row: &Value| json!({"id": row[0], "createdAt": row[1], "pinned": row[2], "label": row[3]});
        Ok(rows.map(entry).collect())
    }

    pub async fn read_backup(&self, id: &str) -> Result<(Value, Vec<u8>)> {
        let (value, text) = self
            .request(json!({"action": "contents", "id": id}))
            .await?;
        Ok((json!({"storedFiles": value["files"]}), text))
    }

    pub async fn pin(&self, id: &str, pinned: bool) -> Result<Value> {
        self.request(json!({"action": "pin", "id": id, "pinned": pinned}))
            .await?;
        Ok(json!({"id": id, "pinned": pinned}))
    }

    pub async fn label(&self, id: &str, label: &str) -> Result<()> {
        let label: String = label.chars().take(200).collect();
        self.request(json!({"action": "label", "id": id, "label": label}))
            .await
            .map(|_| ())
    }

    /// Every version of a document, and which one each backup holds.
    pub async fn history(&self, document: &str, title: &str) -> Result<(Value, Vec<u8>)> {
        self.take_over_backups().await?;
        let title: String = title.chars().take(1000).collect();
        let (value, text) = self
            .request(json!({"action": "history", "document": document, "title": title}))
            .await?;
        let known = json!({
            "byId": value["byId"],
            "snapshots": value["snapshots"],
            "storedFiles": value["files"],
        });
        Ok((known, text))
    }

    /// Closes the database after the saves before this, and leaves a file an
    /// older version of the app can read.
    pub async fn close(&self) -> Result<()> {
        self.run(|kept| {
            kept.is_closed = true;
            if kept.found.is_none() {
                return Ok(());
            }
            told(kept.request(&json!({"action": "close"}), &[])).map(|_| ())
        })
        .await
    }
}

fn told<T>(answer: std::result::Result<T, (&'static str, String)>) -> Result<T> {
    answer.map_err(|(_, message)| message)
}

impl Kept {
    fn new(folder: PathBuf) -> Self {
        Self {
            folder,
            session: Session::default(),
            found: None,
            prepared: None,
            is_told: false,
            has_old_backups: false,
            snapshot_at: None,
            copy_at: Instant::now() + COPY_EVERY,
            is_copy_due: false,
            is_closed: false,
        }
    }

    fn serve(mut self, jobs: &Receiver<Job>) {
        loop {
            let is_idle = self.is_closed || !(self.has_old_backups || self.is_copy_due);
            let job = if is_idle {
                jobs.recv().map_err(|_| TryRecvError::Disconnected)
            } else {
                jobs.try_recv()
            };
            match job {
                Ok(job) => job(&mut self),
                Err(TryRecvError::Disconnected) => return,
                Err(TryRecvError::Empty) if self.is_copy_due => self.copy(),
                Err(TryRecvError::Empty) => self.take_over_backup(),
            }
        }
    }

    /// Asks the database, which is opened first where it is not yet.
    fn request(&mut self, header: &Value, body: &[u8]) -> Answer {
        if self.found.is_none() {
            self.reopen(false)?;
        }
        self.ask(header, body)
    }

    fn reopen(&mut self, check: bool) -> std::result::Result<(), (&'static str, String)> {
        if self.is_closed {
            return Err(("closed", "Ứng dụng đang thoát.".into()));
        }
        self.found = None;
        let open = json!({"action": "open", "folder": self.folder, "check": check});
        let (found, _) = self.ask(&open, &[])?;
        self.found = Some(found);
        Ok(())
    }

    fn ask(&mut self, header: &Value, body: &[u8]) -> Answer {
        let session = &mut self.session;
        // What a fault in one request leaves behind is dropped with the session.
        catch_unwind(AssertUnwindSafe(|| session.request(header, body))).unwrap_or_else(|_| {
            self.session = Session::default();
            self.found = None;
            Err(("stopped", "Kho dữ liệu dừng giữa chừng.".into()))
        })
    }

    fn read(&mut self) -> Answer {
        self.request(&json!({"action": "load"}), &[])
    }

    fn load(&mut self) -> Result<Option<(Value, Vec<u8>)>> {
        let prepared = self.prepared.take();
        let first = prepared.unwrap_or_else(|| self.read());
        let read = first.or_else(|(kind, message)| match kind {
            // A fault says nothing about the database.
            "stopped" => self.read(),
            "damaged" | "failed" => {
                log::error(format!(
                    "Đọc kho dữ liệu lỗi, sẽ kiểm tra từng trang: {message}"
                ));
                self.reopen(true)?;
                self.read()
            }
            _ => Err((kind, message)),
        });
        let (value, text) = read.map_err(|(kind, message)| match kind {
            "locked" => format!("Không đọc được dữ liệu vì tệp đang bị khóa; đã dừng ghi để bảo vệ dữ liệu. Đóng phần mềm đang giữ tệp rồi mở lại app. {message}"),
            _ => message,
        })?;
        self.has_old_backups = true;
        if value["empty"] == true {
            return Ok(None);
        }
        let mut known = json!({
            "storedFiles": value["files"],
            "theme": value["theme"],
            "documents": value["documents"],
        });
        // Said once, not again when the page is loaded anew.
        let message = message_for(self.found.as_ref().unwrap_or(&Value::Null));
        if !self.is_told && !message.is_empty() {
            known["recoveryMessage"] = message.into();
        }
        self.is_told = true;
        Ok(Some((known, text)))
    }

    fn save(&mut self, text: &[u8], whole: bool) -> Result<Value> {
        let is_due = self
            .snapshot_at
            .is_none_or(|last| last.elapsed() > SNAPSHOT_EVERY);
        if is_due {
            // The state this save replaces. Without it the user can still save.
            let snapshot = json!({"action": "snapshot", "reason": "auto"});
            if let Err((_, error)) = self.request(&snapshot, &[]) {
                log::error(format!("Không tạo được bản lưu định kỳ: {error}"));
            }
            self.snapshot_at = Some(Instant::now());
        }
        let save = json!({"action": "save", "whole": whole});
        let mut saved = self.request(&save, text);
        if whole && let Err((kind, message)) = &saved {
            log::error(format!(
                "Không lưu được vào kho dữ liệu, thử mở lại: {kind}: {message}"
            ));
            saved = self.reopen(false).and_then(|()| self.ask(&save, text));
        }
        match saved {
            Ok((value, _)) => {
                self.is_copy_due = Instant::now() >= self.copy_at;
                Ok(
                    json!({"saved": true, "stored": value["stored"], "revisions": value["revisions"]}),
                )
            }
            // The page then sends everything.
            Err((kind, message)) if !whole => {
                if kind != "incomplete" {
                    log::error(format!(
                        "Lưu phần thay đổi không được, sẽ gửi cả không gian làm việc: {message}"
                    ));
                }
                Ok(json!({"saved": false, "retry": true}))
            }
            Err((_, message)) => Err(message),
        }
    }

    /// A save waits while the database is copied, and a large one takes longer
    /// and wears the disk more, so it is copied less often.
    fn copy(&mut self) {
        self.is_copy_due = false;
        let started = Instant::now();
        if let Err((_, error)) = self.request(&json!({"action": "copy"}), &[]) {
            log::error(format!("Không sao chép được kho dữ liệu: {error}"));
        }
        self.copy_at = Instant::now() + COPY_EVERY.max(started.elapsed() * COPY_SHARE);
    }

    /// Moves one backup file of an older version into the database.
    fn take_over_backup(&mut self) {
        if !self.has_old_backups {
            return;
        }
        let taken = self.request(&json!({"action": "import"}), &[]);
        self.has_old_backups = taken.as_ref().is_ok_and(|(value, _)| value["more"] == true);
        if let Err((_, error)) = taken {
            log::error(format!(
                "Chưa chuyển hết bản lưu cũ vào kho dữ liệu: {error}"
            ));
        }
    }
}

fn message_for(found: &Value) -> String {
    let from = &found["source"]["from"];
    let message = match found["event"].as_str() {
        Some("rebuilt") => {
            let aside = found["aside"].as_str().unwrap_or_default();
            return format!(
                "Tệp dữ liệu bị hỏng và được giữ riêng với tên {aside}. Đã khôi phục từ bản gần nhất còn đọc được."
            );
        }
        Some("updated") => {
            "Đã lấy các chỉnh sửa mới hơn từ tệp workspace-v1.json hoặc nhật ký. Bản trước đó nằm trong lịch sử phiên bản."
        }
        Some("moved") if from == "backup" => {
            "Đã khôi phục từ bản sao lưu gần nhất vì tệp chính không đọc được. Tệp cũ được giữ nguyên."
        }
        Some("moved") if from == "journal" => {
            "Đã khôi phục các chỉnh sửa từ nhật ký sau lần lưu gần nhất."
        }
        _ => "",
    };
    message.into()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn text(title: &str) -> Vec<u8> {
        let task = json!({"id": "t1", "title": title, "document": {"type": "doc", "content": []}});
        json!({
            "version": 1, "theme": "light", "savedAt": "2026-12-28T00:00:00.000Z",
            "activeProjectId": "p1", "activeTaskId": "t1",
            "projects": [{"id": "p1", "name": "Dự án", "tasks": [task]}],
        })
        .to_string()
        .into()
    }

    #[tokio::test]
    async fn keeps_documents_between_runs() {
        let folder = tempfile::tempdir().unwrap();
        let workspace = Workspace::open(folder.path().into());
        assert_eq!(workspace.load().await.unwrap(), None);
        assert_eq!(workspace.back_up("manual").await.unwrap(), Value::Null);
        let saved = workspace.save(text("Luận văn"), true).await.unwrap();
        assert_eq!(saved["saved"], true);
        let backup = workspace.back_up("manual").await.unwrap();
        let id = backup["id"].as_str().unwrap();
        workspace.pin(id, true).await.unwrap();
        workspace.label(id, "Bản nộp").await.unwrap();
        workspace.close().await.unwrap();
        assert!(workspace.save(text("Muộn"), true).await.is_err());

        let workspace = Workspace::open(folder.path().into());
        let (known, json) = workspace.load().await.unwrap().unwrap();
        assert_eq!(known["theme"], "light");
        assert_eq!(known["documents"], json!(["t1"]));
        assert!(known.get("recoveryMessage").is_none());
        let json: Value = serde_json::from_slice(&json).unwrap();
        assert_eq!(json["projects"][0]["tasks"][0]["title"], "Luận văn");
        let backups = workspace.backups().await.unwrap();
        assert_eq!(backups[0]["label"], "Bản nộp");
        assert_eq!(backups[0]["pinned"], true);
        let (_, json) = workspace.read_backup(id).await.unwrap();
        assert!(String::from_utf8(json).unwrap().contains("Luận văn"));
        let (history, _) = workspace.history("t1", "Luận văn").await.unwrap();
        assert_eq!(history["snapshots"].as_array().unwrap().len(), 1);
        workspace.close().await.unwrap();
    }

    #[tokio::test]
    async fn a_partial_save_that_cannot_be_kept_asks_for_everything() {
        let folder = tempfile::tempdir().unwrap();
        let workspace = Workspace::open(folder.path().into());
        let partial =
            json!({"version": 1, "projects": [{"id": "p1", "name": "", "tasks": ["unknown"]}]});
        let saved = workspace
            .save(partial.to_string().into(), false)
            .await
            .unwrap();
        assert_eq!(saved, json!({"saved": false, "retry": true}));
        assert!(workspace.save(b"{".into(), true).await.is_err());
        assert!(workspace.save(text("Sau lỗi"), true).await.is_ok());
        let png = b"\x89PNG\r\n\x1a\n not a real picture";
        let hash = workspace.store_file(png.to_vec()).await[0].clone();
        let (_, bytes) = workspace.read_file(hash.as_str().unwrap()).await.unwrap();
        assert_eq!(bytes, png);
        assert!(workspace.read_file("nothing").await.is_none());
    }
}
