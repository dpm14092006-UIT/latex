//! The window of the app, and everything the page in it can ask for.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod accessibility;
mod assistant;
mod backend;
mod calls;
mod dialogs;
mod import;
mod key;
mod links;
mod log;
#[cfg(target_os = "macos")]
mod mac;
mod page;
mod paths;
mod pdf_reader;
mod pdf_window;
mod spelling;
mod updates;
mod window;
mod workspace;

use std::path::PathBuf;
use std::time::SystemTime;

use tauri::{AppHandle, Manager, RunEvent, WindowEvent};
use vietlatex_net::zotero::Zotero;
use vietlatex_pdf::cache::{Limits, PdfCache};
use vietlatex_pdf::temporary::sweep;

/// A message for the user.
type Result<T> = std::result::Result<T, String>;

struct App {
    profile: PathBuf,
    /// Whether screen readers can read the page.
    accessible: bool,
    window: window::Main,
    pdf_window: pdf_window::PdfWindow,
    workspace: workspace::Workspace,
    backend: backend::Backend,
    spelling: spelling::Spelling,
    assistant: assistant::Assistant,
    zotero: Zotero,
    updates: updates::Updater,
    pdfs: PdfCache,
    pdf_reader: pdf_reader::Reader,
}

/// The app, which lives as long as the process.
fn app(handle: &AppHandle) -> &App {
    handle.state::<App>().inner()
}

fn main() {
    let profile = match paths::profile() {
        Ok(profile) => profile,
        Err(error) => {
            dialogs::fatal("Không mở được nơi lưu dữ liệu", &error);
            std::process::exit(1);
        }
    };
    log::keep(profile.join("logs"));
    // SAFETY: nothing has started a thread yet.
    unsafe { paths::prepare_environment() };
    system::name_app();
    if let Err(error) = run(profile) {
        fail(&error);
    }
}

fn fail(error: &str) -> ! {
    log::error(format!("Không mở được ứng dụng: {error}"));
    dialogs::fatal("Không thể mở VietLaTeX Studio", error);
    std::process::exit(1);
}

fn run(profile: PathBuf) -> Result<()> {
    let mut builder = tauri::Builder::default();
    #[cfg(target_os = "macos")]
    {
        builder = builder
            .menu(mac::menu)
            .on_menu_event(mac::chosen)
            .on_web_content_process_terminate(|webview| {
                if webview.label() == window::LABEL {
                    window::lost(webview.app_handle());
                }
            });
    }
    // Runs with a data folder of their own do not get in each other's way.
    if !paths::is_separate() {
        let shown = tauri_plugin_single_instance::init(|handle, _, _| window::focus(handle));
        builder = builder.plugin(shown);
    }
    let answer = |context: tauri::UriSchemeContext<'_, _>,
                  request: http::Request<Vec<u8>>,
                  responder: tauri::UriSchemeResponder| {
        let handle = context.app_handle().clone();
        let window = context.webview_label().to_owned();
        let (method, path) = (request.method().clone(), request.uri().path().to_owned());
        tauri::async_runtime::spawn(async move {
            responder.respond(page::answer(handle, window, method, path).await);
        });
    };
    builder
        .register_asynchronous_uri_scheme_protocol(page::SCHEME, answer)
        .invoke_handler(tauri::generate_handler![calls::call])
        .setup(move |app| {
            start(app.handle(), profile);
            #[cfg(target_os = "macos")]
            mac::save_before_end(app.handle());
            // Without a window nothing was changed, so there is nothing to save.
            if let Err(error) = window::open(app.handle()) {
                fail(&error);
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .map_err(|error| error.to_string())?
        .run(happened);
    Ok(())
}

fn start(handle: &AppHandle, profile: PathBuf) {
    handle.manage(App {
        accessible: accessibility::is_enabled(&profile),
        window: window::Main::default(),
        pdf_window: pdf_window::PdfWindow::default(),
        workspace: workspace::Workspace::open(profile.clone()),
        backend: backend::Backend::default(),
        spelling: spelling::Spelling::new(&profile),
        assistant: assistant::Assistant::new(&profile),
        zotero: Zotero::default(),
        updates: updates::Updater::new(handle, &profile),
        pdfs: PdfCache::new(profile.join("pdf-cache"), Limits::default()),
        pdf_reader: pdf_reader::Reader::new(&profile),
        profile,
    });
    let handle = handle.clone();
    tauri::async_runtime::spawn(async move {
        let app = app(&handle);
        // Ready before the first compile, which would wait for it.
        app.backend.service().await;
        app.updates.schedule();
        tauri::async_runtime::spawn_blocking(|| sweep(&std::env::temp_dir(), SystemTime::now()));
        accessibility::notice_reader(handle.clone()).await;
    });
}

fn happened(handle: &AppHandle, event: RunEvent) {
    match event {
        RunEvent::WindowEvent { label, event, .. } => match event {
            WindowEvent::CloseRequested { api, .. } if label == window::LABEL => {
                api.prevent_close();
                window::close(handle);
            }
            WindowEvent::CloseRequested { .. } => pdf_window::closing(handle),
            // The PDF window belongs to the editor and never outlives it.
            WindowEvent::Destroyed if label == window::LABEL => pdf_window::close(handle, true),
            WindowEvent::Destroyed => pdf_window::closed(handle),
            _ => {}
        },
        RunEvent::ExitRequested { api, .. } if !window::may_exit(handle) => {
            api.prevent_exit();
            // The last window is gone. On macOS the app stays without one.
            if cfg!(windows) {
                window::stop(handle);
            }
        }
        RunEvent::Exit => app(handle).updates.finish_install(),
        #[cfg(target_os = "macos")]
        RunEvent::Reopen { .. } if handle.get_webview_window(window::LABEL).is_none() => {
            if let Err(error) = window::open(handle) {
                dialogs::error(handle, "Không thể mở ứng dụng", &error);
            }
        }
        _ => {}
    }
}

#[cfg(windows)]
mod system {
    use windows_sys::Win32::UI::Shell::SetCurrentProcessExplicitAppUserModelID;
    use windows_sys::w;

    /// Windows groups the windows of the app under this name in the taskbar.
    pub fn name_app() {
        // SAFETY: the name is a constant that ends with a zero.
        unsafe { SetCurrentProcessExplicitAppUserModelID(w!("vn.vietlatex.studio")) };
    }
}

#[cfg(not(windows))]
mod system {
    pub fn name_app() {}
}
