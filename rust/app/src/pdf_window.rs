//! Shows the compiled PDF in a window of its own, for a second screen.

use std::sync::{Arc, Mutex, MutexGuard};

use serde_json::Value;
use tauri::webview::{Color, NewWindowResponse};
use tauri::{
    AppHandle, LogicalSize, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder,
};
use vietlatex_pdf::window::{Bounds, check, default_size, title};

use crate::{Result, app, page, window};

pub const LABEL: &str = "pdf";
const BACKGROUND: Color = Color(0x52, 0x56, 0x59, 255);

#[derive(Default)]
pub struct PdfWindow(Mutex<Shown>);

#[derive(Default)]
struct Shown {
    /// Each PDF has an address of its own, so the viewer never shows an old one.
    count: u32,
    pdf: Option<Arc<Vec<u8>>>,
    /// Where the window was, on which screen it still has to be.
    bounds: Option<Bounds>,
    /// The page asked to close it, or the app ends.
    is_quiet: bool,
}

impl PdfWindow {
    fn shown(&self) -> MutexGuard<'_, Shown> {
        self.0.lock().unwrap_or_else(|error| error.into_inner())
    }

    /// The PDF at an address of [`address`].
    pub fn pdf(&self, name: &str) -> Option<Vec<u8>> {
        let shown = self.shown();
        let pdf = shown.pdf.as_ref()?;
        (name == format!("{}.pdf", shown.count)).then(|| pdf.to_vec())
    }
}

fn address(count: u32) -> Result<tauri::Url> {
    let address = format!("{}://localhost/pdf/{count}.pdf", page::SCHEME);
    address
        .parse()
        .map_err(|_| "Địa chỉ PDF không hợp lệ.".into())
}

pub fn show(handle: &AppHandle, pdf: Vec<u8>, document: &str) -> Result<()> {
    check(&pdf)?;
    if window::is_stopping(handle) {
        return Err("Ứng dụng đang thoát.".into());
    }
    let count = {
        let mut shown = app(handle).pdf_window.shown();
        shown.count += 1;
        shown.pdf = Some(Arc::new(pdf));
        shown.is_quiet = false;
        shown.count
    };
    let title = title(document);
    let result = match handle.get_webview_window(LABEL) {
        Some(window) => window.set_title(&title).and_then(|()| {
            window.eval(format!(
                "location.replace('{}/pdf/{count}.pdf')",
                page::ADDRESS
            ))
        }),
        None => create(handle, &title, count)?.set_focus(),
    };
    result.map_err(|error| format!("Không mở được cửa sổ PDF: {error}"))
}

fn create(handle: &AppHandle, title: &str, count: u32) -> Result<WebviewWindow> {
    let window =
        WebviewWindowBuilder::new(handle, LABEL, WebviewUrl::CustomProtocol(address(count)?))
            .title(title)
            .min_inner_size(360.0, 360.0)
            .visible(false)
            .background_color(BACKGROUND)
            // Both windows share one engine, which has one set of settings.
            .data_directory(app(handle).profile.join("webview"))
            .additional_browser_args(window::browser_arguments(app(handle).accessible))
            .disable_drag_drop_handler()
            // Links in a PDF lead nowhere: the window only shows what the app gives.
            .on_navigation(|url| {
                url.as_str()
                    .strip_prefix(page::ADDRESS)
                    .is_some_and(|path| path.starts_with("/pdf/"))
            })
            .on_new_window(|_, _| NewWindowResponse::Deny)
            .build()
            .map_err(|error| format!("Không mở được cửa sổ PDF: {error}"))?;
    let _ = place(&window);
    let _ = window.show();
    Ok(window)
}

/// Puts the window where it was, or gives it a size that fits the screen.
fn place(window: &WebviewWindow) -> tauri::Result<()> {
    let area = |screen: &tauri::Monitor| {
        let area = screen.work_area();
        bounds(area.position, area.size)
    };
    let screens: Vec<_> = window.available_monitors()?.iter().map(area).collect();
    let old = app(window.app_handle()).pdf_window.shown().bounds;
    if let Some(old) = old.filter(|old| old.is_visible(&screens)) {
        window.set_position(PhysicalPosition::new(old.x, old.y))?;
        return window.set_size(PhysicalSize::new(old.width, old.height));
    }
    if let Some(screen) = window.primary_monitor()? {
        let scale = screen.scale_factor();
        let area = area(&screen);
        let (width, height) = default_size(&Bounds {
            width: area.width / scale,
            height: area.height / scale,
            ..area
        });
        window.set_size(LogicalSize::new(width, height))?;
        window.center()?;
    }
    Ok(())
}

fn bounds(position: PhysicalPosition<i32>, size: PhysicalSize<u32>) -> Bounds {
    Bounds {
        x: position.x.into(),
        y: position.y.into(),
        width: size.width.into(),
        height: size.height.into(),
    }
}

/// The window is about to close.
pub fn closing(handle: &AppHandle) {
    let Some(window) = handle.get_webview_window(LABEL) else {
        return;
    };
    let is_plain = !window.is_maximized().unwrap_or(true) && !window.is_minimized().unwrap_or(true);
    if is_plain && let (Ok(position), Ok(size)) = (window.outer_position(), window.inner_size()) {
        app(handle).pdf_window.shown().bounds = Some(bounds(position, size));
    }
}

pub fn closed(handle: &AppHandle) {
    let is_quiet = {
        let mut shown = app(handle).pdf_window.shown();
        shown.pdf = None;
        shown.is_quiet
    };
    if !is_quiet {
        window::tell(handle, "pdf-window", &Value::Null);
    }
}

/// `is_quiet`: the page is gone and hears nothing of it.
pub fn close(handle: &AppHandle, is_quiet: bool) {
    if let Some(window) = handle.get_webview_window(LABEL) {
        closing(handle);
        app(handle).pdf_window.shown().is_quiet = is_quiet;
        let _ = window.destroy();
    }
}
