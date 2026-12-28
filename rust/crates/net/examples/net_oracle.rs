//! Answers one question per line, for `compare/net.mjs`.

use std::io::{BufRead, Write, stdin, stdout};

use serde_json::{Value, json};
use tokio_util::sync::CancellationToken;
use vietlatex_net::gemini::{Gemini, Model, preferred_model};
use vietlatex_net::release::{Platform, Version, checksum, is_download_url, select};
use vietlatex_net::zotero::{Field, Search, Zotero};

#[tokio::main(flavor = "current_thread")]
async fn main() {
    let mut zotero = Zotero::default();
    let mut gemini = None;
    let mut kept = String::new();
    for line in stdin().lock().lines() {
        let question: Value = serde_json::from_str(&line.unwrap()).unwrap();
        let answer = {
            // Kept, so that thousands of questions share a few connections.
            let address = question["address"].as_str().unwrap_or_default();
            if gemini.is_none() || question["address"].is_string() && kept != address {
                kept = address.to_owned();
                gemini = Some(Gemini::new(address));
            }
            let gemini = gemini.as_ref().unwrap();
            answer(&question, &mut zotero, gemini).await
        };
        let answer = answer.unwrap_or_else(|error| json!({ "error": error }));
        let mut out = stdout().lock();
        writeln!(out, "{answer}").unwrap();
        out.flush().unwrap();
    }
}

async fn answer(question: &Value, zotero: &mut Zotero, gemini: &Gemini) -> Result<Value, String> {
    let text = |name: &str| question[name].as_str().unwrap_or_default();
    let cancel = CancellationToken::new();
    let who = (text("key"), text("model"));
    Ok(match text("ask") {
        "zotero" => {
            if question["fresh"] == true {
                *zotero = Zotero::at(text("address"));
            }
            let search = Search {
                query: text("query").into(),
                start: question["start"].as_u64().unwrap() as usize,
                collection: text("collectionKey").into(),
                tag: text("tag").into(),
                field: match text("searchField") {
                    "doi" => Field::Doi,
                    "isbn" => Field::Isbn,
                    _ => Field::TitleCreator,
                },
            };
            let found = zotero.search(&search).await?;
            json!({
                "items": found.items, "previous": found.previous, "next": found.next,
                "collections": found.collections, "tags": found.tags,
            })
        }
        "generate" => {
            let what = (text("action"), text("text"), text("context"));
            let answer = gemini.generate(who, what, &cancel).await?;
            json!({ "text": answer.text, "truncated": answer.truncated })
        }
        "formula" => {
            let image = (text("data"), question["consent"] == true);
            json!(gemini.formula(who, image, &cancel).await?)
        }
        "models" => {
            let models = gemini.models(text("key"), &cancel).await?;
            let models = models
                .iter()
                .map(|model| json!({ "id": model.id, "label": model.label }));
            json!(models.collect::<Vec<_>>())
        }
        "preferred" => {
            let ids = question["ids"].as_array().unwrap();
            let model = |id: &Value| Model {
                id: id.as_str().unwrap().into(),
                label: String::new(),
            };
            let models: Vec<Model> = ids.iter().map(model).collect();
            json!(preferred_model(&models).map(|model| &model.id))
        }
        "release" => {
            let platform = match text("platform") {
                "win32" => Platform::Windows,
                _ => Platform::Mac,
            };
            let current = Version::parse(text("current")).unwrap();
            json!(
                select(&question["release"], current, platform).map(|found| json!({
                    "version": found.version.to_string(), "name": found.name, "notes": found.notes,
                    "publishedAt": found.published_at, "pageUrl": found.page,
                    "installer": found.installer.map(|file| json!({
                        "name": file.name, "url": file.url, "size": file.size,
                        "checksumUrl": file.checksum_url,
                    })),
                }))
            )
        }
        "version" => json!(Version::parse(text("text")).map(|version| version.to_string())),
        "address" => json!(is_download_url(text("text"))),
        "checksum" => json!(checksum(text("text"), text("file"))?),
        other => panic!("unknown question {other}"),
    })
}
