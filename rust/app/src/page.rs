//! Answers the page's own requests: its files, the pictures of documents and
//! the PDF in its window.

use std::path::{Component, Path};

use http::header::{CACHE_CONTROL, CONTENT_TYPE, X_CONTENT_TYPE_OPTIONS};
use http::{Method, Response, StatusCode};
use tauri::{AppHandle, Url};

use crate::{app, paths};

pub const SCHEME: &str = "vietlatex";
/// The engine of Windows only loads pages from web addresses, so there the
/// scheme becomes part of the name of a host that exists nowhere else.
pub const ADDRESS: &str = if cfg!(windows) {
    "http://vietlatex.localhost"
} else {
    "vietlatex://localhost"
};
/// Names change with the contents.
const FOREVER: &str = "private, max-age=31536000, immutable";

type Reply = Response<Vec<u8>>;

/// Where a window may go: only the page itself.
pub fn is_page(url: &Url) -> bool {
    let is_ours = url.as_str().strip_prefix(ADDRESS);
    is_ours.is_some_and(|path| path == "/index.html")
}

pub async fn answer(handle: AppHandle, window: String, method: Method, path: String) -> Reply {
    let path = path.trim_start_matches('/');
    let found = match path.split_once('/') {
        _ if method != Method::GET => {
            return reply(StatusCode::METHOD_NOT_ALLOWED, "", "", Vec::new());
        }
        // The engine asks for an icon although no tab shows it.
        None if path == "favicon.ico" => {
            return reply(StatusCode::NO_CONTENT, "image/x-icon", FOREVER, Vec::new());
        }
        Some(("pdf", name)) if window == crate::pdf_window::LABEL => app(&handle)
            .pdf_window
            .pdf(name)
            .map(|pdf| ("application/pdf".into(), "no-store", pdf)),
        _ if window != crate::window::LABEL => None,
        Some(("picture", hash)) => picture(&handle, hash).await,
        _ => file(path).await,
    };
    match found {
        Some((kind, keep, bytes)) => reply(StatusCode::OK, &kind, keep, bytes),
        None => reply(
            StatusCode::NOT_FOUND,
            "text/plain",
            "no-store",
            b"Not found".into(),
        ),
    }
}

type Found = Option<(String, &'static str, Vec<u8>)>;

async fn picture(handle: &AppHandle, hash: &str) -> Found {
    let (kind, bytes) = app(handle).workspace.read_file(hash).await?;
    matches!(kind.as_str(), "image/png" | "image/jpeg").then_some((kind, FOREVER, bytes))
}

async fn file(path: &str) -> Found {
    let relative = Path::new(path);
    // Nothing outside the folder, also not by a drive or a stream of Windows.
    let is_inside = relative
        .components()
        .all(|part| matches!(part, Component::Normal(_)));
    if path.is_empty() || !is_inside || path.contains([':', '\\', '%']) {
        return None;
    }
    let kind = kind(relative.extension()?.to_str()?);
    let keep = if path.starts_with("assets/") {
        FOREVER
    } else {
        "no-store"
    };
    let bytes = tokio::fs::read(paths::page().join(relative)).await.ok()?;
    Some((kind.into(), keep, bytes))
}

fn kind(ending: &str) -> &'static str {
    match ending {
        "html" => "text/html; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" => "application/json",
        "wasm" => "application/wasm",
        "woff2" => "font/woff2",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        _ => "text/plain; charset=utf-8",
    }
}

fn reply(status: StatusCode, kind: &str, keep: &str, bytes: Vec<u8>) -> Reply {
    Response::builder()
        .status(status)
        .header(CONTENT_TYPE, kind)
        .header(CACHE_CONTROL, keep)
        .header(X_CONTENT_TYPE_OPTIONS, "nosniff")
        .body(bytes)
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn windows_stay_on_the_page() {
        let is_page = |path: &str| is_page(&Url::parse(&format!("{ADDRESS}{path}")).unwrap());
        assert!(is_page("/index.html"));
        for path in [
            "/",
            "/index.html?a",
            "/index.html#a",
            "/pdf/1",
            "/assets/a.js",
        ] {
            assert!(!is_page(path), "{path}");
        }
        assert!(!super::is_page(
            &Url::parse("https://example.com/index.html").unwrap()
        ));
    }

    #[tokio::test]
    async fn only_files_of_the_page_are_read() {
        for path in [
            "",
            "..",
            "../Cargo.toml",
            "a/../../b.js",
            "C:/Windows/win.ini",
            "a.js:stream",
            "%2e%2e/a.js",
        ] {
            assert!(file(path).await.is_none(), "{path}");
        }
    }
}
