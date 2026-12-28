//! The personal dictionary.

use std::collections::BTreeSet;
use std::fs;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::sync::LazyLock;

use regex::Regex;
use serde_json::{Value, json};
use tokio::sync::Mutex;
use unicode_normalization::UnicodeNormalization;
use vietlatex_pdf::file;

use crate::{Result, log};

const FILE: &str = "spellcheck-v1.json";
const MAX_FILE: usize = 1 << 20;
const MAX_WORDS: usize = 10_000;
const MAX_WORD: usize = 64;

/// The same words as in `SpellcheckSettings.js`.
static WORD: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^[\p{L}\p{M}]+(?:['’\u{2010}-\u{2011}-][\p{L}\p{M}]+)*$").unwrap()
});

pub struct Spelling(Mutex<PathBuf>);

struct Words {
    words: Vec<String>,
    revision: u64,
}

impl Spelling {
    pub fn new(folder: &Path) -> Self {
        Self(Mutex::new(folder.join(FILE)))
    }

    pub async fn idle(&self) {
        drop(self.0.lock().await);
    }

    pub async fn load(&self) -> Result<Value> {
        let file = self.0.lock().await;
        let (words, warning) = read(&file)?;
        let mut answer = json!({"words": words.words, "revision": words.revision});
        if let Some(warning) = warning {
            answer["warning"] = warning.into();
        }
        Ok(answer)
    }

    pub async fn change(&self, action: &str, input: &Value) -> Result<Value> {
        let file = self.0.lock().await;
        let (
            Words {
                mut words,
                revision,
            },
            _,
        ) = read(&file)?;
        match action {
            "add" | "remove" => {
                let list = Value::Array(vec![input.clone()]);
                let word = clean(&list)
                    .map_err(|_| "Từ cá nhân không hợp lệ.")?
                    .remove(0);
                words.retain(|known| *known != word);
                if action == "add" {
                    words.push(word);
                }
            }
            "merge" => words.extend(clean(input)?),
            _ => return Err("Thao tác từ điển không hợp lệ.".into()),
        }
        let words = clean(&words.into())?;
        let result = json!({"version": 1, "words": words, "revision": revision + 1});
        file::write(&file, format!("{result}\n").as_bytes())?;
        Ok(result)
    }
}

/// Checks words and gives them once each, in the order of JavaScript.
fn clean(list: &Value) -> Result<Vec<String>> {
    let list = list.as_array().filter(|list| list.len() <= MAX_WORDS);
    let list = list.ok_or("Từ điển tối đa 10.000 từ.")?;
    let clean = |word: &Value| {
        let word = word.as_str()?;
        let is_valid = word.encode_utf16().count() <= MAX_WORD && WORD.is_match(word);
        is_valid.then(|| word.nfc().collect::<String>().replace('’', "'"))
    };
    let words: Option<BTreeSet<String>> = list.iter().map(clean).collect();
    let words = words.ok_or("Mỗi từ tối đa 64 ký tự, chỉ gồm chữ, dấu nháy và gạch nối.")?;
    let mut words: Vec<_> = words.into_iter().collect();
    words.sort_by(|a, b| a.encode_utf16().cmp(b.encode_utf16()));
    Ok(words)
}

/// A damaged file is kept under another name.
fn read(file: &Path) -> Result<(Words, Option<&'static str>)> {
    let empty = Words {
        words: Vec::new(),
        revision: 0,
    };
    let text = match fs::read(file) {
        Ok(text) => text,
        Err(error) if error.kind() == ErrorKind::NotFound => return Ok((empty, None)),
        Err(error) => return Err(format!("Không đọc được từ điển cá nhân: {error}")),
    };
    if let Some(words) = parse(&text) {
        return Ok((words, None));
    }
    let stamp = log::now().replace(':', "-");
    let aside = file.with_file_name(format!("{FILE}.damaged-{stamp}"));
    fs::rename(file, aside).map_err(|error| format!("Không giữ lại được từ điển hỏng: {error}"))?;
    let warning = "Từ điển cá nhân bị hỏng; đã giữ bản gốc và mở danh sách trống.";
    Ok((empty, Some(warning)))
}

fn parse(text: &[u8]) -> Option<Words> {
    let saved: Value = serde_json::from_slice(text).ok()?;
    if text.len() > MAX_FILE || saved["version"] != 1 {
        return None;
    }
    Some(Words {
        words: clean(&saved["words"]).ok()?,
        revision: saved["revision"].as_u64()?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn words_are_added_once_and_removed() {
        let folder = tempfile::tempdir().unwrap();
        let spelling = Spelling::new(folder.path());
        assert_eq!(
            spelling.load().await.unwrap(),
            json!({"words": [], "revision": 0})
        );
        spelling.change("add", &"o’clock".into()).await.unwrap();
        // The same word in two ways of writing its marks.
        spelling
            .change("add", &"tie\u{302}\u{301}ng".into())
            .await
            .unwrap();
        let changed = spelling
            .change("merge", &json!(["tiếng", "Zalo"]))
            .await
            .unwrap();
        assert_eq!(changed["words"], json!(["Zalo", "o'clock", "tiếng"]));
        assert_eq!(changed["revision"], 3);
        let changed = spelling.change("remove", &"o'clock".into()).await.unwrap();
        assert_eq!(changed["words"], json!(["Zalo", "tiếng"]));
        for wrong in ["", "hai từ", "a1", "-a", "a--b"] {
            assert!(
                spelling.change("add", &wrong.into()).await.is_err(),
                "{wrong}"
            );
        }
        assert!(
            spelling
                .change("add", &"ế".repeat(65).into())
                .await
                .is_err()
        );
        assert_eq!(spelling.load().await.unwrap()["revision"], 4);
    }

    #[tokio::test]
    async fn a_damaged_dictionary_is_kept_aside() {
        let folder = tempfile::tempdir().unwrap();
        fs::write(folder.path().join(FILE), "{").unwrap();
        let spelling = Spelling::new(folder.path());
        assert!(spelling.load().await.unwrap()["warning"].is_string());
        let names: Vec<_> = fs::read_dir(folder.path()).unwrap().collect();
        assert_eq!(names.len(), 1);
        assert!(spelling.load().await.unwrap().get("warning").is_none());
    }
}
