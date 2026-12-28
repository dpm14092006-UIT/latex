//! The main window: how it opens, and how it closes only after the page saved.

use std::sync::Mutex;
use std::time::Duration;

use serde_json::{Value, json};
use tauri::async_runtime::spawn;
use tauri::webview::{Color, NewWindowResponse, PageLoadEvent};
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};

use crate::{Result, app, dialogs, import, links, log, page, paths, pdf_window};

pub const LABEL: &str = "main";
const SAVE_WAIT: Duration = Duration::from_secs(15);
const STOP_WAIT: Duration = Duration::from_secs(5);
const DARK: Color = Color(0, 0, 0, 255);
const LIGHT: Color = Color(255, 255, 255, 255);

#[derive(Default)]
pub struct Main(Mutex<State>);

#[derive(Default)]
struct State {
    /// The page was asked to save; which time this is.
    saving: Option<u32>,
    count: u32,
    /// The process of the page is gone, and what was not saved with it.
    is_lost: bool,
    wants_quit: bool,
    wants_restart: bool,
    is_stopping: bool,
    /// Everything is saved and stopped.
    is_done: bool,
    is_light: bool,
}

fn state(handle: &AppHandle) -> std::sync::MutexGuard<'_, State> {
    let state = &app(handle).window.0;
    state.lock().unwrap_or_else(|error| error.into_inner())
}

/// Tells the page, if there is one.
pub fn tell(handle: &AppHandle, event: &str, value: &Value) {
    if let Some(window) = handle.get_webview_window(LABEL) {
        let _ = window.eval(format!("window.__desktopEvent({}, {value})", json!(event)));
    }
}

/// What the engine of Windows starts with. The first are those wry would use.
pub fn browser_arguments(accessible: bool) -> &'static str {
    if accessible {
        "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection"
    } else {
        "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --disable-renderer-accessibility"
    }
}

pub fn open(handle: &AppHandle) -> Result<()> {
    if !paths::page().join("index.html").is_file() {
        return Err("Không tìm thấy giao diện của ứng dụng. Hãy cài lại.".into());
    }
    let app = app(handle);
    let background = if state(handle).is_light { LIGHT } else { DARK };
    let (width, height) = screen(handle);
    let least = (width.min(940.0), height.min(660.0));
    let platform = if cfg!(windows) { "win32" } else { "darwin" };
    let legacy = import::browser_storage(&app.profile);
    let settings = json!({
        "platform": platform,
        "accessibilityEnabled": app.accessible,
        "pictures": format!("{}/picture/", page::ADDRESS),
        "legacy": legacy,
    });
    let bridge = include_str!("bridge.js").replace("__SETTINGS__", &settings.to_string());
    // Nothing drives the page from outside on macOS, so tests bring a script.
    #[cfg(debug_assertions)]
    let bridge = match std::env::var_os("VIETLATEX_TEST_SCRIPT") {
        Some(file) => bridge + &std::fs::read_to_string(file).map_err(|error| error.to_string())?,
        None => bridge,
    };
    let address = format!("{}://localhost/index.html", page::SCHEME);
    let address = address
        .parse()
        .map_err(|_| "Địa chỉ giao diện không hợp lệ.")?;
    let window = WebviewWindowBuilder::new(handle, LABEL, WebviewUrl::CustomProtocol(address))
        .title(format!(
            "VietLaTeX Studio {}",
            handle.package_info().version
        ))
        .inner_size(
            (width * 0.94).round().min(1460.0).max(least.0),
            (height * 0.92).round().min(980.0).max(least.1),
        )
        .min_inner_size(least.0, least.1)
        .center()
        .visible(false)
        .background_color(background)
        .data_directory(app.profile.join("webview"))
        .additional_browser_args(browser_arguments(app.accessible))
        .browser_accelerator_keys(false)
        .general_autofill_enabled(false)
        // For the buttons that copy, and to paste formulas.
        .enable_clipboard_access()
        // The page takes dropped files itself.
        .disable_drag_drop_handler()
        .initialization_script(bridge)
        .on_navigation(page::is_page)
        .on_new_window(|url, _| {
            if let Err(error) = links::page_in_browser(url.as_str()) {
                log::error(format!("Không mở được liên kết ngoài: {error}"));
            }
            NewWindowResponse::Deny
        })
        .on_page_load(|window, load| {
            if load.event() == PageLoadEvent::Finished
                && std::env::var_os("VIETLATEX_TEST_HIDE_WINDOW").is_none()
            {
                let _ = window.show();
            }
        })
        .build()
        .map_err(|error| error.to_string())?;
    system::watch(&window);
    Ok(())
}

/// The room on the main screen, without the taskbar.
fn screen(handle: &AppHandle) -> (f64, f64) {
    let Ok(Some(monitor)) = handle.primary_monitor() else {
        return (1460.0, 980.0);
    };
    let size = monitor.work_area().size.to_logical(monitor.scale_factor());
    (size.width, size.height)
}

pub fn focus(handle: &AppHandle) {
    if let Some(window) = handle.get_webview_window(LABEL) {
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

/// The colour at the edges while the window is resized is that of the page.
pub fn follow_theme(handle: &AppHandle, theme: &Value) {
    let is_light = theme == "light";
    let old = std::mem::replace(&mut state(handle).is_light, is_light);
    if old != is_light
        && let Some(window) = handle.get_webview_window(LABEL)
    {
        let _ = window.set_background_color(Some(if is_light { LIGHT } else { DARK }));
    }
}

pub fn may_exit(handle: &AppHandle) -> bool {
    state(handle).is_done
}

pub fn is_stopping(handle: &AppHandle) -> bool {
    state(handle).is_stopping
}

/// Closes the window once the page has saved. On Windows the app ends with it.
pub fn close(handle: &AppHandle) {
    let ticket = {
        let mut state = state(handle);
        if state.saving.is_some() || state.is_stopping {
            return;
        }
        state.count += 1;
        state.saving = Some(state.count);
        state.count
    };
    let is_lost = state(handle).is_lost || handle.get_webview_window(LABEL).is_none();
    if is_lost {
        return saved(handle, true);
    }
    tell(handle, "flush", &Value::Null);
    let handle = handle.clone();
    spawn(async move {
        tokio::time::sleep(SAVE_WAIT).await;
        if state(&handle).saving == Some(ticket) {
            saved(&handle, false);
        }
    });
}

pub fn quit(handle: &AppHandle) {
    state(handle).wants_quit = true;
    close(handle);
}

pub fn restart(handle: &AppHandle) {
    state(handle).wants_restart = true;
    quit(handle);
}

/// The page answered [`close`].
pub fn saved(handle: &AppHandle, is_saved: bool) {
    let wants_quit = {
        let mut state = state(handle);
        if state.saving.take().is_none() {
            return;
        }
        if !is_saved {
            state.wants_restart = false;
        }
        let wants_quit = state.wants_quit;
        state.wants_quit &= is_saved;
        wants_quit
    };
    if !is_saved {
        app(handle).updates.cancel_install();
        let message = "Ứng dụng chưa lưu xong tiến trình nên vẫn đang mở. Hãy kiểm tra dung lượng ổ đĩa rồi thử đóng lại.";
        return dialogs::error(handle, "Tiến trình chưa được lưu", message);
    }
    if wants_quit || cfg!(windows) {
        stop(handle);
    } else if let Some(window) = handle.get_webview_window(LABEL) {
        let _ = window.destroy();
    }
}

/// A page runs, maybe a new one after [`lost`], and has to save before closing.
pub fn is_alive(handle: &AppHandle) {
    state(handle).is_lost = false;
}

/// The page's process ended on its own.
pub fn lost(handle: &AppHandle) {
    log::error("Tiến trình giao diện dừng.");
    let is_saving = {
        let mut state = state(handle);
        state.is_lost = true;
        state.saving.is_some()
    };
    if is_saving {
        saved(handle, true);
    }
}

/// Ends the app after everything it does has ended.
pub fn stop(handle: &AppHandle) {
    if std::mem::replace(&mut state(handle).is_stopping, true) {
        return;
    }
    let handle = handle.clone();
    spawn(async move {
        let app = app(&handle);
        app.updates.stop();
        app.assistant.cancel();
        app.pdf_reader.cancel();
        for label in [pdf_window::LABEL, LABEL] {
            if let Some(window) = handle.get_webview_window(label) {
                let _ = window.destroy();
            }
        }
        // Without a limit: a save may still be on its way to the disk.
        if let Err(error) = app.workspace.close().await {
            log::error(format!("Không đóng được kho dữ liệu: {error}"));
        }
        let services = async {
            tokio::join!(
                app.spelling.idle(),
                app.assistant.idle(),
                app.pdf_reader.idle(),
                app.updates.idle(),
                app.backend.stop()
            )
        };
        if tokio::time::timeout(STOP_WAIT, services).await.is_err() {
            log::error("Không thể dừng dịch vụ sạch sẽ: quá thời gian chờ.");
        }
        let wants_restart = {
            let mut state = state(&handle);
            state.is_done = true;
            state.wants_restart
        };
        if wants_restart {
            handle.request_restart();
        } else {
            handle.exit(0);
        }
    });
}

#[cfg(windows)]
mod system {
    use tauri::{AppHandle, Manager, WebviewWindow};
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        COREWEBVIEW2_PROCESS_FAILED_KIND, COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED,
        COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED,
    };
    use webview2_com::ProcessFailedEventHandler;
    use windows_sys::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
    use windows_sys::Win32::System::Shutdown::ShutdownBlockReasonCreate;
    use windows_sys::Win32::UI::Shell::{DefSubclassProc, SetWindowSubclass};
    use windows_sys::Win32::UI::WindowsAndMessaging::WM_QUERYENDSESSION;

    use crate::log;

    /// Learns when Windows ends the session, and when the page's process dies.
    pub fn watch(window: &WebviewWindow) {
        let handle = window.app_handle().clone();
        if let Ok(target) = window.hwnd() {
            let target = target.0 as usize;
            // It lives as long as the process: one window at a time, seldom two.
            let data = Box::into_raw(Box::new(handle.clone())) as usize;
            let _ = window.run_on_main_thread(move || {
                // SAFETY: this is the thread of the window, and `data` stays.
                unsafe { SetWindowSubclass(target as HWND, Some(procedure), 1, data) };
            });
        }
        let _ = window.with_webview(move |webview| {
            let failed = ProcessFailedEventHandler::create(Box::new(move |_, event| {
                let mut kind = COREWEBVIEW2_PROCESS_FAILED_KIND::default();
                if let Some(event) = event {
                    // SAFETY: the engine hands over a live event.
                    unsafe { event.ProcessFailedKind(&mut kind)? };
                }
                if [
                    COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED,
                    COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED,
                ]
                .contains(&kind)
                {
                    super::lost(&handle);
                } else {
                    log::error(format!("Tiến trình phụ dừng: loại {}", kind.0));
                }
                Ok(())
            }));
            let mut token = 0;
            // SAFETY: runs on the thread of the window, where the engine lives.
            let added = unsafe {
                webview
                    .controller()
                    .CoreWebView2()
                    .and_then(|view| view.add_ProcessFailed(&failed, &mut token))
            };
            if let Err(error) = added {
                log::error(format!("Không theo dõi được tiến trình giao diện: {error}"));
            }
        });
    }

    /// Logging off tells the window nothing else. It is held until the page has
    /// saved; Windows shows why, and goes on once the app is gone.
    unsafe extern "system" fn procedure(
        window: HWND,
        message: u32,
        first: WPARAM,
        second: LPARAM,
        _: usize,
        data: usize,
    ) -> LRESULT {
        if message == WM_QUERYENDSESSION {
            // SAFETY: `watch` made it, and it is never freed.
            let handle = unsafe { &*(data as *const AppHandle) };
            if !super::may_exit(handle) {
                let reason: Vec<u16> = "Đang lưu tài liệu…\0".encode_utf16().collect();
                // SAFETY: the window is alive, and the text ends with a zero.
                unsafe { ShutdownBlockReasonCreate(window, reason.as_ptr()) };
                super::quit(handle);
                return 0;
            }
        }
        // SAFETY: hands the message on unchanged.
        unsafe { DefSubclassProc(window, message, first, second) }
    }
}

#[cfg(not(windows))]
mod system {
    pub fn watch(_: &tauri::WebviewWindow) {}
}
