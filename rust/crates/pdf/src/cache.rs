//! The last PDF compiled for each document, so that opening the app shows it
//! at once. An entry carries the SHA-256 of what it was compiled from; the
//! page decides whether the PDF is current or only an older preview.

use std::fs;
use std::io;
use std::path::PathBuf;
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::{SystemTime, UNIX_EPOCH};

use serde_json::{Value, json};

use crate::{MAGIC, file};

#[derive(Clone, Copy, Debug)]
pub struct Limits {
    pub entries: usize,
    pub bytes: u64,
    pub file: usize,
}

impl Default for Limits {
    fn default() -> Self {
        Self {
            entries: 40,
            bytes: 300 << 20,
            file: 60 << 20,
        }
    }
}

pub struct PdfCache {
    directory: PathBuf,
    limits: Limits,
    /// Held by each operation, so a quick second compile never meets the first.
    turn: Mutex<()>,
}

#[derive(Debug, PartialEq, Eq)]
pub struct Entry {
    pub key: String,
    pub pdf: Vec<u8>,
}

impl PdfCache {
    pub fn new(directory: impl Into<PathBuf>, limits: Limits) -> Self {
        Self {
            directory: directory.into(),
            limits,
            turn: Mutex::default(),
        }
    }

    /// Whether the PDF was kept.
    pub fn put(&self, task: &str, key: &str, pdf: &[u8]) -> io::Result<bool> {
        let is_accepted = is_task(task)
            && is_key(key)
            && (8..=self.limits.file).contains(&pdf.len())
            && pdf.starts_with(MAGIC);
        if !is_accepted {
            return Ok(false);
        }
        let _turn = self.turn();
        fs::create_dir_all(&self.directory)?;
        let now = SystemTime::now().duration_since(UNIX_EPOCH);
        let saved_at = now.unwrap_or_default().as_millis() as u64;
        let about = json!({ "key": key, "size": pdf.len(), "savedAt": saved_at });
        // The description goes last: who finds it can trust the PDF beside it.
        remove(self.path(task, "json"))?;
        file::replace(&self.path(task, "pdf"), pdf)?;
        file::replace(&self.path(task, "json"), about.to_string().as_bytes())?;
        self.prune()?;
        Ok(true)
    }

    pub fn get(&self, task: &str) -> Option<Entry> {
        if !is_task(task) {
            return None;
        }
        let _turn = self.turn();
        let about = self.about(task)?;
        let key = about["key"].as_str().filter(|key| is_key(key))?;
        let pdf = fs::read(self.path(task, "pdf")).ok()?;
        let is_whole = about["size"].as_u64() == Some(pdf.len() as u64);
        (is_whole && pdf.starts_with(MAGIC)).then(|| Entry {
            key: key.into(),
            pdf,
        })
    }

    /// Drops the PDFs of documents that no longer exist.
    pub fn retain(&self, tasks: &[&str]) -> io::Result<()> {
        let _turn = self.turn();
        for name in self.names() {
            let task = name
                .strip_suffix(".pdf")
                .or_else(|| name.strip_suffix(".json"));
            if let Some(task) = task
                && !tasks.contains(&task)
            {
                self.remove(task)?;
            }
        }
        Ok(())
    }

    /// Keeps the newest entries that fit.
    fn prune(&self) -> io::Result<()> {
        let mut entries = Vec::new();
        for name in self.names() {
            let Some(task) = name.strip_suffix(".json").filter(|task| is_task(task)) else {
                continue;
            };
            let about = self.about(task).filter(|about| !about.is_null());
            let size = fs::metadata(self.path(task, "pdf")).map(|pdf| pdf.len());
            match (about, size) {
                (Some(about), Ok(size)) => {
                    let saved_at = about["savedAt"].as_f64().unwrap_or_default();
                    entries.push((saved_at, task.to_owned(), size));
                }
                _ => self.remove(task)?,
            }
        }
        entries.sort_by(|first, second| second.0.total_cmp(&first.0));
        let mut total = 0;
        for (index, (_, task, size)) in entries.iter().enumerate() {
            total += size;
            if index >= self.limits.entries || total > self.limits.bytes {
                self.remove(task)?;
            }
        }
        Ok(())
    }

    fn remove(&self, task: &str) -> io::Result<()> {
        if is_task(task) {
            remove(self.path(task, "json"))?;
            remove(self.path(task, "pdf"))?;
        }
        Ok(())
    }

    fn about(&self, task: &str) -> Option<Value> {
        serde_json::from_slice(&fs::read(self.path(task, "json")).ok()?).ok()
    }

    fn names(&self) -> Vec<String> {
        let entries = fs::read_dir(&self.directory)
            .into_iter()
            .flatten()
            .flatten();
        entries
            .filter_map(|entry| entry.file_name().into_string().ok())
            .collect()
    }

    fn path(&self, task: &str, extension: &str) -> PathBuf {
        self.directory.join(format!("{task}.{extension}"))
    }

    fn turn(&self) -> MutexGuard<'_, ()> {
        self.turn.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

/// Also keeps names from leading out of the folder.
fn is_task(task: &str) -> bool {
    let is_allowed = |byte: u8| byte.is_ascii_alphanumeric() || b"_-".contains(&byte);
    (1..=128).contains(&task.len()) && task.bytes().all(is_allowed)
}

fn is_key(key: &str) -> bool {
    key.len() == 64
        && key
            .bytes()
            .all(|byte| matches!(byte, b'0'..=b'9' | b'a'..=b'f'))
}

fn remove(path: PathBuf) -> io::Result<()> {
    match fs::remove_file(path) {
        Err(error) if error.kind() != io::ErrorKind::NotFound => Err(error),
        _ => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use std::path::Path;

    use super::*;

    const PDF: &[u8] = b"%PDF-1.7 x";

    fn key(letter: &str) -> String {
        letter.repeat(64)
    }

    fn open(folder: &Path, limits: Limits) -> PdfCache {
        PdfCache::new(folder.join("bộ nhớ/pdf"), limits)
    }

    /// Makes an entry older or newer without waiting.
    fn save_at(cache: &PdfCache, task: &str, saved_at: u64) {
        let about = json!({ "key": key("a"), "size": PDF.len(), "savedAt": saved_at });
        fs::write(cache.path(task, "json"), about.to_string()).unwrap();
    }

    fn tasks(cache: &PdfCache) -> Vec<String> {
        let mut names = cache.names();
        names.retain(|name| name.ends_with(".pdf"));
        names.sort();
        names.iter().map(|name| name.replace(".pdf", "")).collect()
    }

    #[test]
    fn keeps_the_last_pdf_of_a_document() {
        let folder = tempfile::tempdir().unwrap();
        let cache = open(folder.path(), Limits::default());
        assert_eq!(cache.get("a"), None);
        cache.retain(&[]).unwrap();
        assert!(cache.put("a", &key("a"), PDF).unwrap());
        assert!(cache.put("a", &key("b"), b"%PDF-1.7 newer").unwrap());
        let entry = Entry {
            key: key("b"),
            pdf: b"%PDF-1.7 newer".to_vec(),
        };
        assert_eq!(cache.get("a").as_ref(), Some(&entry));
        // Also after a restart.
        assert_eq!(open(folder.path(), Limits::default()).get("a"), Some(entry));
        assert_eq!(cache.names().len(), 2);
    }

    #[test]
    fn refuses_what_is_not_a_pdf_of_a_document() {
        let folder = tempfile::tempdir().unwrap();
        let limits = Limits {
            file: PDF.len(),
            ..Limits::default()
        };
        let cache = open(folder.path(), limits);
        let long = "a".repeat(129);
        for task in [
            "", ".", "..", "../a", "a/b", r"a\b", "a.b", "a b", "ế", "a:b", &long,
        ] {
            assert!(!cache.put(task, &key("a"), PDF).unwrap(), "{task}");
            assert_eq!(cache.get(task), None);
        }
        for key in [
            String::new(),
            key("A"),
            key("g"),
            "a".repeat(63),
            "a".repeat(65),
        ] {
            assert!(!cache.put("a", &key, PDF).unwrap(), "{key}");
        }
        for pdf in [
            &b""[..],
            b"%PDF-12",
            b"%PDX-1.7",
            b" %PDF-1.7",
            b"%PDF-1.7 xy",
        ] {
            assert!(!cache.put("a", &key("a"), pdf).unwrap());
        }
        assert!(!folder.path().join("bộ nhớ").exists());
        assert!(cache.put(&long[1..], &key("a"), PDF).unwrap());
    }

    #[test]
    fn an_unfinished_or_changed_entry_is_not_used() {
        let folder = tempfile::tempdir().unwrap();
        let cache = open(folder.path(), Limits::default());
        let (pdf, about) = (cache.path("a", "pdf"), cache.path("a", "json"));
        let good = json!({ "key": key("a"), "size": PDF.len() });
        cache.put("a", &key("a"), PDF).unwrap();
        for (change, is_used) in [
            (good.to_string(), true),
            (json!({ "key": key("a"), "size": 5 }).to_string(), false),
            (json!({ "key": "x", "size": PDF.len() }).to_string(), false),
            (json!({ "size": PDF.len() }).to_string(), false),
            ("null".into(), false),
            ("{".into(), false),
            (String::new(), false),
        ] {
            fs::write(&about, &change).unwrap();
            assert_eq!(cache.get("a").is_some(), is_used, "{change}");
        }
        fs::write(&about, good.to_string()).unwrap();
        fs::write(&pdf, b"%PDX-1.7 x").unwrap();
        assert_eq!(cache.get("a"), None);
        // Stopped before the description was written.
        fs::write(&pdf, PDF).unwrap();
        fs::remove_file(&about).unwrap();
        assert_eq!(cache.get("a"), None);
        // The next PDF removes entries that lack one half.
        fs::write(cache.path("b", "json"), good.to_string()).unwrap();
        fs::write(cache.path("c", "json"), "null").unwrap();
        fs::write(cache.path("c", "pdf"), PDF).unwrap();
        cache.put("d", &key("a"), PDF).unwrap();
        assert_eq!(tasks(&cache), ["a", "d"]);
        assert_eq!(cache.names().len(), 3);
    }

    #[test]
    fn removes_the_oldest_beyond_the_limits() {
        let folder = tempfile::tempdir().unwrap();
        let size = PDF.len() as u64;
        for (entries, bytes, left) in [
            (3, u64::MAX, &["a", "c", "new"][..]),
            (4, u64::MAX, &["a", "b", "c", "new"]),
            (9, 3 * size, &["a", "c", "new"]),
            (9, 3 * size - 1, &["a", "new"]),
            (9, size - 1, &[]),
        ] {
            let cache = open(
                folder.path(),
                Limits {
                    entries,
                    bytes,
                    ..Limits::default()
                },
            );
            fs::create_dir_all(&cache.directory).unwrap();
            for (task, saved_at) in [("a", 3), ("b", 1), ("c", 2)] {
                fs::write(cache.path(task, "pdf"), PDF).unwrap();
                save_at(&cache, task, saved_at);
            }
            fs::write(cache.directory.join("a b.json"), "not ours").unwrap();
            cache.put("new", &key("a"), PDF).unwrap();
            assert_eq!(tasks(&cache), left, "{entries} {bytes}");
            assert!(cache.directory.join("a b.json").exists());
        }
        assert_eq!(Limits::default().entries, 40);
    }

    #[test]
    fn retains_only_known_documents() {
        let folder = tempfile::tempdir().unwrap();
        let cache = open(folder.path(), Limits::default());
        for task in ["a", "b", "c"] {
            cache.put(task, &key("a"), PDF).unwrap();
        }
        fs::remove_file(cache.path("c", "json")).unwrap();
        fs::write(cache.directory.join("other.txt"), "x").unwrap();
        cache.retain(&["b", "z"]).unwrap();
        assert_eq!(tasks(&cache), ["b"]);
        assert!(cache.directory.join("other.txt").exists());
    }

    #[test]
    fn many_at_once_never_mix() {
        let folder = tempfile::tempdir().unwrap();
        let cache = open(folder.path(), Limits::default());
        std::thread::scope(|scope| {
            for letter in ["a", "b", "c", "d"] {
                let cache = &cache;
                scope.spawn(move || {
                    let pdf = [PDF, letter.as_bytes()].concat();
                    for _ in 0..20 {
                        assert!(cache.put("same", &key(letter), &pdf).unwrap());
                        let found = cache.get("same").unwrap();
                        assert_eq!(found.key.as_bytes()[0], *found.pdf.last().unwrap());
                    }
                });
            }
        });
        assert_eq!(cache.names().len(), 2);
    }
}
