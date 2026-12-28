//! How the app ends on macOS. Tauri would end it at once for the menu, the
//! Dock and a log-off, and what was typed last would be lost.

use std::sync::OnceLock;

use objc2::ffi::class_addMethod;
use objc2::runtime::{AnyClass, AnyObject, Imp, Sel};
use objc2::{MainThreadMarker, sel};
use objc2_app_kit::NSApplication;
use tauri::menu::{Menu, MenuEvent, MenuItem, PredefinedMenuItem, Submenu};
use tauri::{AppHandle, Wry};
use tokio::signal::unix::{SignalKind, signal};

use crate::{log, window};

const QUIT: &str = "quit";
type Answer = extern "C-unwind" fn(&AnyObject, Sel, &AnyObject) -> usize;
static HANDLE: OnceLock<AppHandle> = OnceLock::new();

pub fn menu(handle: &AppHandle) -> tauri::Result<Menu<Wry>> {
    let name = &handle.package_info().name;
    let line = || PredefinedMenuItem::separator(handle);
    let quit = MenuItem::with_id(handle, QUIT, format!("Quit {name}"), true, Some("Cmd+Q"))?;
    let app = Submenu::with_items(
        handle,
        name,
        true,
        &[
            &PredefinedMenuItem::about(handle, None, None)?,
            &line()?,
            &PredefinedMenuItem::services(handle, None)?,
            &line()?,
            &PredefinedMenuItem::hide(handle, None)?,
            &PredefinedMenuItem::hide_others(handle, None)?,
            &PredefinedMenuItem::show_all(handle, None)?,
            &line()?,
            &quit,
        ],
    )?;
    let edit = Submenu::with_items(
        handle,
        "Edit",
        true,
        &[
            &PredefinedMenuItem::undo(handle, None)?,
            &PredefinedMenuItem::redo(handle, None)?,
            &line()?,
            &PredefinedMenuItem::cut(handle, None)?,
            &PredefinedMenuItem::copy(handle, None)?,
            &PredefinedMenuItem::paste(handle, None)?,
            &PredefinedMenuItem::select_all(handle, None)?,
        ],
    )?;
    let window = Submenu::with_items(
        handle,
        "Window",
        true,
        &[
            &PredefinedMenuItem::minimize(handle, None)?,
            &PredefinedMenuItem::maximize(handle, None)?,
            &PredefinedMenuItem::close_window(handle, None)?,
        ],
    )?;
    Menu::with_items(handle, &[&app, &edit, &window])
}

pub fn chosen(handle: &AppHandle, event: MenuEvent) {
    if event.id() == QUIT {
        window::quit(handle);
    }
}

/// Answers the Dock and a log-off, which ask the delegate whether the app may
/// end. The delegate is made by tao, which leaves that question open.
pub fn save_before_end(handle: &AppHandle) {
    let _ = HANDLE.set(handle.clone());
    let asked = handle.clone();
    tauri::async_runtime::spawn(async move {
        // How installers and `kill` ask.
        if let Ok(mut ends) = signal(SignalKind::terminate()) {
            while ends.recv().await.is_some() {
                window::quit(&asked);
            }
        }
    });
    let is_added = MainThreadMarker::new()
        .and_then(|main| NSApplication::sharedApplication(main).delegate())
        .is_some_and(|delegate| {
            let delegate: &AnyObject = delegate.as_ref();
            let class = std::ptr::from_ref(delegate.class()).cast_mut();
            // SAFETY: the types are those of `applicationShouldTerminate:`, an
            // unsigned number for an object. Classes may gain methods later.
            unsafe {
                let answer = std::mem::transmute::<Answer, Imp>(may_end);
                let name = sel!(applicationShouldTerminate:);
                class_addMethod(class.cast::<AnyClass>(), name, answer, c"Q@:@".as_ptr()).as_bool()
            }
        });
    if !is_added {
        log::error("Không theo dõi được yêu cầu thoát của macOS.");
    }
}

extern "C-unwind" fn may_end(_: &AnyObject, _: Sel, _: &AnyObject) -> usize {
    const CANCEL: usize = 0;
    const NOW: usize = 1;
    match HANDLE.get() {
        Some(handle) if !window::may_exit(handle) => {
            window::quit(handle);
            CANCEL
        }
        _ => NOW,
    }
}
