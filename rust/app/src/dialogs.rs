//! Questions and messages in windows of the system.

use std::path::PathBuf;

use rfd::{
    AsyncFileDialog, AsyncMessageDialog, MessageButtons, MessageDialog, MessageDialogResult,
    MessageLevel,
};
use tauri::{AppHandle, Manager};

/// Shows an error before there is a window, and waits until it is read.
pub fn fatal(title: &str, message: &str) {
    MessageDialog::new()
        .set_level(MessageLevel::Error)
        .set_title(title)
        .set_description(message)
        .show();
}

pub fn error(handle: &AppHandle, title: &str, message: &str) {
    let dialog = over_window(handle)
        .set_level(MessageLevel::Error)
        .set_title(title)
        .set_description(message);
    tauri::async_runtime::spawn(async move { dialog.show().await });
}

/// The number of the chosen button; the last one when the question is closed.
pub async fn ask(handle: &AppHandle, title: &str, message: &str, buttons: &[&str]) -> usize {
    let name = |index: usize| buttons[index].to_owned();
    let answers = match buttons.len() {
        2 => MessageButtons::OkCancelCustom(name(0), name(1)),
        _ => MessageButtons::YesNoCancelCustom(name(0), name(1), name(2)),
    };
    let dialog = over_window(handle)
        .set_level(MessageLevel::Info)
        .set_title(title)
        .set_description(message)
        .set_buttons(answers);
    let last = buttons.len() - 1;
    match dialog.show().await {
        MessageDialogResult::Custom(answer) => {
            let chosen = buttons.iter().position(|button| *button == answer);
            chosen.unwrap_or(last)
        }
        MessageDialogResult::Yes | MessageDialogResult::Ok => 0,
        MessageDialogResult::No if last == 2 => 1,
        _ => last,
    }
}

/// Where to write a file, or none when the user changed their mind.
pub async fn save(
    handle: &AppHandle,
    title: &str,
    folder: Option<PathBuf>,
    name: &str,
    kind: Option<(&str, &str)>,
) -> Option<PathBuf> {
    // Tests cannot answer a window of the system.
    #[cfg(debug_assertions)]
    if let Some(folder) = std::env::var_os("VIETLATEX_TEST_SAVE_FOLDER") {
        return Some(PathBuf::from(folder).join(name));
    }
    let mut dialog = AsyncFileDialog::new().set_title(title).set_file_name(name);
    if let Some(window) = handle.get_webview_window("main") {
        dialog = dialog.set_parent(&window);
    }
    if let Some(folder) = folder {
        dialog = dialog.set_directory(folder);
    }
    if let Some((label, ending)) = kind {
        dialog = dialog.add_filter(label, &[ending]);
    }
    dialog.save_file().await.map(|file| file.path().into())
}

fn over_window(handle: &AppHandle) -> AsyncMessageDialog {
    let dialog = AsyncMessageDialog::new();
    match handle.get_webview_window("main") {
        Some(window) => dialog.set_parent(&window),
        None => dialog,
    }
}
