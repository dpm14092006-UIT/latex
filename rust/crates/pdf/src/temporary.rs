//! Copies of PDFs for the viewer. Each update gets a new name, so the viewer
//! never shows an older or half-written copy.

use std::fs::{self, OpenOptions};
use std::io;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, SystemTime};

use vietlatex_platform::directory;

use crate::file::{unique, write_pieces};

const PREFIX: &str = "vietlatex-pdf-window-";
/// Folders a crash can leave behind: these and those of the PDF reader.
const STALE_PREFIXES: [&str; 2] = [PREFIX, "vietlatex-pdf-engine-"];
const STALE_AGE: Duration = Duration::from_secs(24 * 60 * 60);

/// The folder of one run of the app.
pub struct TempStore {
    directory: PathBuf,
    count: AtomicU64,
}

impl TempStore {
    pub fn new(root: &Path) -> Self {
        let name = format!("{PREFIX}{}-{}", std::process::id(), unique());
        Self {
            directory: root.join(name),
            count: AtomicU64::new(1),
        }
    }

    pub fn directory(&self) -> &Path {
        &self.directory
    }

    pub fn write(&self, pdf: &[u8]) -> io::Result<PathBuf> {
        fs::create_dir_all(&self.directory)?;
        let count = self.count.fetch_add(1, Ordering::Relaxed);
        let name = format!("preview-{count}-{}.pdf", unique());
        let path = self.directory.join(name);
        let mut file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&path)?;
        write_pieces(&mut file, pdf)?;
        Ok(path)
    }

    /// Removes a copy. One that the viewer still reads goes with the folder.
    pub fn remove(&self, copy: &Path) {
        let is_ours = copy.parent() == Some(&self.directory)
            && copy.extension().is_some_and(|extension| extension == "pdf");
        if is_ours {
            let _ = fs::remove_file(copy);
        }
    }

    pub fn clean_up(&self) {
        let _ = directory::remove(&self.directory);
    }
}

/// Removes the folders of runs that crashed. Only those a day old, so that
/// another running copy of the app is never hit.
pub fn sweep(root: &Path, now: SystemTime) -> Vec<PathBuf> {
    let entries = fs::read_dir(root).into_iter().flatten().flatten();
    let is_stale = |entry: &fs::DirEntry| {
        let name = entry.file_name();
        let name = name.to_string_lossy();
        let changed = entry.metadata().and_then(|entry| entry.modified()).ok()?;
        let age = now.duration_since(changed).ok()?;
        // A link is not a folder here, so it is never followed.
        let is_folder = entry.file_type().ok()?.is_dir();
        let is_ours = STALE_PREFIXES.iter().any(|prefix| name.starts_with(prefix));
        Some(is_folder && is_ours && age >= STALE_AGE)
    };
    entries
        .filter(|entry| is_stale(entry) == Some(true))
        .map(|entry| entry.path())
        .filter(|path| directory::remove(path).is_ok())
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn each_copy_has_its_own_name() {
        let root = tempfile::tempdir().unwrap();
        let store = TempStore::new(root.path());
        assert!(!store.directory().exists());
        let first = store.write(b"%PDF-1").unwrap();
        let second = store.write(b"%PDF-2").unwrap();
        assert_ne!(first, second);
        assert_eq!(fs::read(&second).unwrap(), b"%PDF-2");
        store.remove(&first);
        store.remove(&first);
        assert!(!first.exists() && second.exists());
        assert_ne!(TempStore::new(root.path()).directory(), store.directory());
        store.clean_up();
        store.clean_up();
        assert!(!store.directory().exists());
        // Works again after the main window was closed and opened.
        assert!(store.write(b"%PDF-3").unwrap().exists());
    }

    #[test]
    fn removes_only_its_own_copies() {
        let root = tempfile::tempdir().unwrap();
        let store = TempStore::new(root.path());
        store.write(b"%PDF-1").unwrap();
        let outside = root.path().join("bài.pdf");
        let inside = store.directory().join("notes.txt");
        for path in [&outside, &inside] {
            fs::write(path, "x").unwrap();
        }
        store.remove(&outside);
        store.remove(&inside);
        store.remove(&store.directory().join("../bài.pdf"));
        store.remove(Path::new(""));
        assert!(outside.exists() && inside.exists());
    }

    #[test]
    fn sweeps_only_old_folders_of_the_app() {
        let root = tempfile::tempdir().unwrap();
        let ours = STALE_PREFIXES.map(|prefix| root.path().join(format!("{prefix}1-a")));
        for folder in &ours {
            fs::create_dir_all(folder.join("deep")).unwrap();
            fs::write(folder.join("deep/x.pdf"), "x").unwrap();
        }
        fs::create_dir(root.path().join("vietlatex-other")).unwrap();
        fs::write(root.path().join(format!("{PREFIX}file")), "x").unwrap();
        let changed = fs::metadata(&ours[0]).unwrap().modified().unwrap();
        assert!(sweep(root.path(), changed + STALE_AGE - Duration::from_secs(60)).is_empty());
        // The clock was turned back.
        assert!(sweep(root.path(), changed - STALE_AGE).is_empty());
        let mut removed = sweep(root.path(), changed + STALE_AGE + Duration::from_secs(60));
        removed.sort();
        let mut expected = ours.to_vec();
        expected.sort();
        assert_eq!(removed, expected);
        assert_eq!(fs::read_dir(root.path()).unwrap().count(), 2);
        assert!(sweep(&root.path().join("missing"), SystemTime::now()).is_empty());
    }
}
