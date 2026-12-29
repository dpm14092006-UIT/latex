//! What the page can ask for. A request, like its answer, is the length of a
//! JSON header in four bytes, the header, and bytes; see `bridge.js`.

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{LazyLock, Mutex};

use base64::prelude::{BASE64_STANDARD, Engine as _};
use serde_json::{Value, json};
use tauri::async_runtime::spawn_blocking;
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{AppHandle, Webview};
use tokio_util::bytes::Bytes;
use tokio_util::sync::CancellationToken;
use vietlatex_net::zotero::{Field, Search};
use vietlatex_pdf::file;

use crate::assistant::Assistant;
use crate::{Result, accessibility, app, dialogs, import, links, log, pdf_window, window};

const FAULT: &str = "Không thể xử lý yêu cầu.";
const MAX_SAVED_PDF: usize = 75 << 20;

struct Answer(Value, Bytes);

impl From<Value> for Answer {
    fn from(value: Value) -> Self {
        Self(value, Bytes::new())
    }
}

impl From<(Value, Vec<u8>)> for Answer {
    fn from((value, bytes): (Value, Vec<u8>)) -> Self {
        Self(value, bytes.into())
    }
}

#[tauri::command]
pub async fn call(webview: Webview, request: Request<'_>) -> Result<Response> {
    // The PDF window shows files others may have made; it asks for nothing.
    if webview.label() != window::LABEL {
        return Err("Yêu cầu không đến từ giao diện ứng dụng.".into());
    }
    let message = match request.body() {
        InvokeBody::Raw(bytes) => Bytes::copy_from_slice(bytes),
        InvokeBody::Json(list) => serde_json::from_value::<Vec<u8>>(list.clone())
            .map_err(|_| "Yêu cầu không hợp lệ.")?
            .into(),
    };
    let (name, input, body) = open(&message).ok_or("Yêu cầu không hợp lệ.")?;
    let handle = tauri::Manager::app_handle(&webview).clone();
    let Answer(value, bytes) =
        settled(async move { answer(handle, &name, input, body).await }).await?;
    let header = value.to_string();
    let mut reply = Vec::with_capacity(4 + header.len() + bytes.len());
    reply.extend((header.len() as u32).to_le_bytes());
    reply.extend(header.as_bytes());
    reply.extend(&bytes);
    Ok(Response::new(reply))
}

/// The answer, also when a fault ends the work halfway: otherwise the page would
/// wait forever.
async fn settled<T: Send + 'static>(
    work: impl Future<Output = Result<T>> + Send + 'static,
) -> Result<T> {
    let done = tauri::async_runtime::spawn(work).await;
    done.unwrap_or_else(|_| Err(FAULT.into()))
}

fn open(message: &Bytes) -> Option<(String, Value, Bytes)> {
    let length = u32::from_le_bytes(*message.first_chunk()?) as usize;
    let end = length.checked_add(4)?;
    let (name, input) = serde_json::from_slice(message.get(4..end)?).ok()?;
    Some((name, input, message.slice(end..)))
}

fn text<'a>(input: &'a Value, name: &str) -> &'a str {
    input[name].as_str().unwrap_or_default()
}

/// Work that waits for the disk.
async fn on_disk<T: Send + 'static>(
    handle: &AppHandle,
    work: impl FnOnce(&crate::App) -> T + Send + 'static,
) -> Result<T> {
    let handle = handle.clone();
    let done = spawn_blocking(move || work(app(&handle))).await;
    done.map_err(|_| FAULT.into())
}

async fn answer(handle: AppHandle, name: &str, input: Value, body: Bytes) -> Result<Answer> {
    let app = app(&handle);
    let id = input.as_str().unwrap_or_default();
    let value = match name {
        "workspace:load" => {
            window::is_alive(&handle);
            let loaded = app.workspace.load().await?;
            import::done(&app.profile);
            let Some((known, text)) = loaded else {
                return Ok(Value::Null.into());
            };
            window::follow_theme(&handle, &known["theme"]);
            forget_pdfs(&handle, &known["documents"]);
            return Ok((known, text).into());
        }
        "workspace:save" => {
            window::follow_theme(&handle, &input["theme"]);
            app.workspace
                .save(body.into(), input["whole"] == true)
                .await?
        }
        "files:read" => match app.workspace.read_file(id).await {
            Some((kind, bytes)) => {
                json!({"mediaType": kind, "data": BASE64_STANDARD.encode(bytes)})
            }
            None => Value::Null,
        },
        "files:store" => app.workspace.store_file(body.into()).await,
        "workspace:backups" => app.workspace.backups().await?,
        "workspace:backup" => app.workspace.back_up("manual").await?,
        "workspace:pin-backup" => {
            app.workspace
                .pin(text(&input, "id"), input["pinned"] == true)
                .await?
        }
        "workspace:label-backup" => {
            app.workspace
                .label(text(&input, "id"), text(&input, "label"))
                .await?;
            true.into()
        }
        "workspace:history" => {
            let history = app
                .workspace
                .history(text(&input, "id"), text(&input, "title"));
            return Ok(history.await?.into());
        }
        "workspace:read-backup" => return Ok(app.workspace.read_backup(id).await?.into()),

        "latex:compile" => {
            let (value, pdf) = compile(&handle, id, body).await;
            return Ok(Answer(value, pdf));
        }
        "latex:cancel" => {
            if let Some(running) = compiles().get(id) {
                running.cancel();
            }
            Value::Null
        }
        "latex:positions" => return Ok(Answer(Value::Null, app.backend.positions(id).await?)),
        "latex:parse" => return Ok(Answer(Value::Null, app.backend.parse_latex(body).await?)),
        "word:convert" => return Ok(Answer(Value::Null, app.backend.convert(id, body).await?)),
        "citation:doi" => app.backend.look_up_doi(id).await?,
        "zotero:search" => search_zotero(&handle, &input).await?,

        "spelling:load" => app.spelling.load().await?,
        "spelling:mutate" => {
            let changed = app
                .spelling
                .change(text(&input, "action"), &input["input"])
                .await?;
            window::tell(&handle, "spelling", &changed);
            changed
        }

        "ai:actions" => Assistant::actions(),
        "ai:status" => app.assistant.status().await?,
        "ai:set-key" => app.assistant.set_key(id).await?,
        "ai:clear-key" => app.assistant.clear_key().await?,
        "ai:models" => app.assistant.models().await?,
        "ai:set-model" => app.assistant.set_model(id).await?,
        "ai:generate" => app.assistant.generate(&input).await?,
        "ai:formula" => app.assistant.formula(&input).await?,
        "ai:cancel" => {
            app.assistant.cancel();
            Value::Null
        }

        "update:status" => app.updates.status(),
        "update:check" => app.updates.check(true).await,
        "update:download" => app.updates.download().await?,
        "update:install" => app.updates.install().await?,
        "update:skip" => app.updates.skip()?,
        "update:auto-check" => app.updates.set_auto_check(input == true)?,
        "update:open-page" => {
            app.updates.open_page()?;
            Value::Null
        }
        "pdf-engine:read" => {
            let pages = input.as_u64().and_then(|pages| pages.try_into().ok());
            app.pdf_reader
                .read(&handle, &body, pages.unwrap_or(1))
                .await?
        }
        "pdf-engine:cancel" => {
            app.pdf_reader.cancel();
            Value::Null
        }
        "pdf-cache:get" => {
            let id = id.to_owned();
            let entry = on_disk(&handle, move |app| app.pdfs.get(&id)).await?;
            let Some(entry) = entry else {
                return Ok(Value::Null.into());
            };
            return Ok((json!({"key": entry.key}), entry.pdf).into());
        }
        "pdf-cache:put" => {
            let put = move |app: &crate::App| {
                app.pdfs
                    .put(text(&input, "task"), text(&input, "key"), &body)
            };
            let kept = on_disk(&handle, put).await?;
            kept.unwrap_or_else(|error| {
                log::error(format!("Không lưu được PDF gần nhất: {error}"));
                false
            })
            .into()
        }
        "pdf-window:show" => {
            pdf_window::show(&handle, body.into(), id)?;
            Value::Null
        }
        "pdf-window:close" => {
            pdf_window::close(&handle, false);
            Value::Null
        }
        "file:save-pdf" => save_pdf(&handle, text(&input, "name"), body).await?,
        "file:save" => {
            let name = file_name(text(&input, "name"), "tai-lieu");
            save(&handle, "Lưu tệp", dirs::download_dir(), &name, None, body).await?
        }

        "system:environment" => {
            let mut environment = app.backend.environment().await?;
            environment["version"] = handle.package_info().version.to_string().into();
            environment["platform"] = if cfg!(windows) { "win32" } else { "darwin" }.into();
            environment
        }
        "system:help" => {
            links::help(id)?;
            Value::Null
        }
        "accessibility:toggle" => {
            accessibility::toggle(handle.clone()).await;
            Value::Null
        }
        "app:closed" => {
            window::saved(&handle, input == true);
            Value::Null
        }
        "app:alert" => {
            dialogs::error(&handle, text(&input, "message"), text(&input, "detail"));
            Value::Null
        }
        _ => return Err(format!("Ứng dụng không có lệnh {name}.")),
    };
    Ok(value.into())
}

/// The kept PDFs of documents the user deleted go.
fn forget_pdfs(handle: &AppHandle, documents: &Value) {
    let Some(documents) = documents.as_array().cloned() else {
        return;
    };
    let handle = handle.clone();
    spawn_blocking(move || {
        let documents: Vec<_> = documents.iter().filter_map(Value::as_str).collect();
        if let Err(error) = app(&handle).pdfs.retain(&documents) {
            log::error(format!("Không dọn được PDF của tài liệu đã xóa: {error}"));
        }
    });
}

static COMPILES: LazyLock<Mutex<HashMap<String, CancellationToken>>> =
    LazyLock::new(Mutex::default);

fn compiles() -> std::sync::MutexGuard<'static, HashMap<String, CancellationToken>> {
    COMPILES.lock().unwrap_or_else(|error| error.into_inner())
}

async fn compile(handle: &AppHandle, id: &str, request: Bytes) -> (Value, Bytes) {
    let cancel = CancellationToken::new();
    {
        let mut running = compiles();
        if id.is_empty() || id.len() > 128 || running.contains_key(id) {
            let error = "Mã yêu cầu biên dịch không hợp lệ hoặc bị trùng.";
            return (json!({"ok": false, "error": error}), Bytes::new());
        }
        running.insert(id.into(), cancel.clone());
    }
    let app = app(handle);
    let work = app.backend.compile(request, &app.workspace);
    let compiled = cancel.run_until_cancelled(work).await;
    compiles().remove(id);
    compiled.unwrap_or_else(|| {
        let error = json!({"ok": false, "error": "Đã hủy biên dịch.", "status": 500});
        (error, Bytes::new())
    })
}

async fn search_zotero(handle: &AppHandle, input: &Value) -> Result<Value> {
    let field = match input["searchField"].as_str() {
        None | Some("titleCreator") => Field::TitleCreator,
        Some("doi") => Field::Doi,
        Some("isbn") => Field::Isbn,
        _ => return Err("Thông tin tìm kiếm Zotero không hợp lệ.".into()),
    };
    let start = input["start"].as_u64().unwrap_or_default();
    let search = Search {
        query: text(input, "query").into(),
        start: start.try_into().unwrap_or(usize::MAX),
        collection: text(input, "collectionKey").into(),
        tag: text(input, "tag").into(),
        field,
    };
    let found = app(handle).zotero.search(&search).await?;
    Ok(json!({
        "items": found.items,
        "previous": found.previous,
        "next": found.next,
        "collections": found.collections,
        "tags": found.tags,
    }))
}

/// A name any system can keep a file under.
fn file_name(wanted: &str, otherwise: &str) -> String {
    let is_allowed = |letter: &char| !r#"\/:*?"<>|"#.contains(*letter) && !letter.is_control();
    let name: String = wanted.chars().filter(is_allowed).collect();
    let name = name.trim().trim_end_matches('.');
    if name.is_empty() { otherwise } else { name }.into()
}

async fn save_pdf(handle: &AppHandle, name: &str, pdf: Bytes) -> Result<Value> {
    if pdf.is_empty() || pdf.len() > MAX_SAVED_PDF {
        return Err("Dữ liệu PDF không hợp lệ hoặc vượt quá 75 MB.".into());
    }
    let mut name = file_name(name, "tai-lieu.pdf");
    if !name.ends_with(".pdf") {
        name.push_str(".pdf");
    }
    let kind = Some(("Tài liệu PDF", "pdf"));
    save(
        handle,
        "Lưu bản PDF",
        dirs::document_dir(),
        &name,
        kind,
        pdf,
    )
    .await
}

async fn save(
    handle: &AppHandle,
    title: &str,
    folder: Option<PathBuf>,
    name: &str,
    kind: Option<(&str, &str)>,
    bytes: Bytes,
) -> Result<Value> {
    let Some(path) = dialogs::save(handle, title, folder, name, kind).await else {
        return Ok(json!({"saved": false, "canceled": true}));
    };
    let name = path
        .file_name()
        .unwrap_or_default()
        .to_string_lossy()
        .into_owned();
    on_disk(handle, move |_| file::write(&path, &bytes)).await??;
    Ok(json!({"saved": true, "name": name}))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn message(header: &str, body: &[u8]) -> Bytes {
        [
            &(header.len() as u32).to_le_bytes()[..],
            header.as_bytes(),
            body,
        ]
        .concat()
        .into()
    }

    #[tokio::test]
    async fn a_fault_is_an_error_for_the_page() {
        assert_eq!(settled(async { Ok(1) }).await, Ok(1));
        assert_eq!(
            settled(async { Err::<(), _>("a".into()) }).await,
            Err("a".into())
        );
        let fault = async {
            if FAULT.is_empty() {
                Ok(())
            } else {
                panic!("a fault of the test")
            }
        };
        assert_eq!(settled(fault).await, Err(FAULT.into()));
    }

    #[test]
    fn requests_hold_a_name_a_value_and_bytes() {
        let (name, input, body) = open(&message(r#"["a:b",{"x":"ế"}]"#, b"\0\xff")).unwrap();
        assert_eq!((name.as_str(), &input["x"]), ("a:b", &json!("ế")));
        assert_eq!(&body[..], b"\0\xff");
        for wrong in [
            Bytes::new(),
            Bytes::from_static(&[1, 0, 0]),
            Bytes::from_static(&[255, 255, 255, 255, b'[']),
            message("{}", b""),
            message(r#"["a"]"#, b""),
        ] {
            assert!(open(&wrong).is_none(), "{wrong:?}");
        }
    }

    #[test]
    fn names_of_files_are_safe() {
        for (wanted, expected) in [
            ("Luận văn.pdf", "Luận văn.pdf"),
            (r"..\..\a/b:c.pdf", "....abc.pdf"),
            (" ?* ", "x"),
            ("...", "x"),
            ("a.", "a"),
        ] {
            assert_eq!(file_name(wanted, "x"), expected);
        }
    }
}
