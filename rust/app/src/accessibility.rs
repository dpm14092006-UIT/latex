//! Grammarly and similar programs read other windows through the accessibility
//! interface of the system. The browser engine then describes every paragraph
//! and formula to them, which froze a document of 400 paragraphs for up to 25
//! seconds. So it is off unless the user has a screen reader.

use std::fs;
use std::io::{self, ErrorKind};
use std::path::Path;

use serde_json::{Value, json};
use tauri::AppHandle;
use tokio::process::Command;

use crate::{app, dialogs, log, window};

const FILE: &str = "accessibility.json";

pub fn is_enabled(profile: &Path) -> bool {
    match fs::read(profile.join(FILE)) {
        Ok(text) => {
            let settings: Value = serde_json::from_slice(&text).unwrap_or_default();
            settings["enabled"] == true
        }
        Err(error) => {
            if error.kind() != ErrorKind::NotFound {
                log::error(format!("Không đọc được cấu hình trợ năng: {error}"));
            }
            false
        }
    }
}

fn enable(profile: &Path, enabled: bool) -> io::Result<()> {
    let settings = json!({"version": 1, "enabled": enabled});
    vietlatex_pdf::file::replace(&profile.join(FILE), settings.to_string().as_bytes())
}

pub async fn toggle(handle: AppHandle) {
    let wanted = !app(&handle).accessible;
    let question = if wanted {
        "Bật hỗ trợ trình đọc màn hình?"
    } else {
        "Tắt hỗ trợ trình đọc màn hình?"
    };
    offer(&handle, wanted, question).await;
}

/// Offers it when a screen reader runs.
pub async fn notice_reader(handle: AppHandle) {
    if !app(&handle).accessible && is_reader_running().await {
        let question = "Phát hiện trình đọc màn hình đang chạy. Khởi động lại để ứng dụng đọc được nội dung tài liệu?";
        offer(&handle, true, question).await;
    }
}

async fn offer(handle: &AppHandle, wanted: bool, question: &str) {
    let slower = if wanted {
        "Với tài liệu dài, ứng dụng có thể chạy chậm hơn khi bật hỗ trợ này. "
    } else {
        ""
    };
    let message =
        format!("{question}\n\n{slower}Ứng dụng sẽ lưu tài liệu trước khi khởi động lại.");
    let title = "Hỗ trợ trình đọc màn hình";
    if dialogs::ask(handle, title, &message, &["Khởi động lại", "Để sau"]).await != 0 {
        return;
    }
    match enable(&app(handle).profile, wanted) {
        Ok(()) => window::restart(handle),
        Err(error) => dialogs::error(handle, title, &format!("Không lưu được lựa chọn: {error}")),
    }
}

async fn is_reader_running() -> bool {
    #[cfg(windows)]
    {
        const NO_WINDOW: u32 = 0x0800_0000;
        let system = std::env::var_os("SystemRoot").unwrap_or_else(|| r"C:\Windows".into());
        let list = Command::new(Path::new(&system).join(r"System32\tasklist.exe"))
            .args(["/fo", "csv", "/nh"])
            .creation_flags(NO_WINDOW)
            .output();
        list.await
            .is_ok_and(|list| names_reader(&String::from_utf8_lossy(&list.stdout)))
    }
    #[cfg(not(windows))]
    {
        let search = Command::new("/usr/bin/pgrep")
            .args(["-x", "VoiceOver"])
            .output();
        search.await.is_ok_and(|found| found.status.success())
    }
}

#[cfg(windows)]
fn names_reader(list: &str) -> bool {
    list.lines().any(|line| {
        let name = line.split('"').nth(1).unwrap_or_default();
        ["narrator.exe", "nvda.exe", "jfw.exe"]
            .iter()
            .any(|reader| reader.eq_ignore_ascii_case(name))
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_choice_is_kept() {
        let folder = tempfile::tempdir().unwrap();
        assert!(!is_enabled(folder.path()));
        enable(folder.path(), true).unwrap();
        assert!(is_enabled(folder.path()));
        fs::write(folder.path().join(FILE), "{").unwrap();
        assert!(!is_enabled(folder.path()));
    }

    #[cfg(windows)]
    #[test]
    fn finds_screen_readers() {
        assert!(names_reader("\"a.exe\",\"1\"\r\n\"NVDA.exe\",\"2\"\r\n"));
        assert!(!names_reader("\"a.exe\",\"nvda.exe\"\r\n"));
    }
}
