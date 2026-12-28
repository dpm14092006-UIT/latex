//! Auxiliary files of recent compiles. Starting from them, an edit that moves
//! no label, heading or citation settles in a single pass.

use std::collections::BTreeMap;
use std::io;
use std::path::Path;
use std::sync::{Arc, Mutex};

use sha2::{Digest, Sha256};

use crate::files::StoredFile;
use crate::recent::Recent;

/// TeX reads these files back on the next pass. A document is settled once a
/// pass writes exactly what it read.
const AUXILIARY: [&str; 11] = [
    "aux", "toc", "lof", "lot", "lol", "loa", "tdo", "out", "nav", "snm", "bbl",
];
pub const MAX_SEEDS: usize = 8;
pub const MAX_SEED_BYTES: usize = 4 << 20;

/// A file sent along with the document, such as an image or a package.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct FileAsset {
    pub filename: String,
    pub data: Data,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Data {
    Bytes(Vec<u8>),
    Stored(Arc<StoredFile>),
}

impl Data {
    pub fn len(&self) -> usize {
        match self {
            Self::Bytes(data) => data.len(),
            Self::Stored(file) => file.size,
        }
    }

    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }

    /// The beginning, at least long enough to recognise a picture.
    pub fn head(&self) -> &[u8] {
        match self {
            Self::Bytes(data) => data,
            Self::Stored(file) => &file.head,
        }
    }

    pub fn write(&self, target: &Path) -> io::Result<()> {
        match self {
            Self::Bytes(data) => std::fs::write(target, data),
            Self::Stored(file) => file.copy_to(target),
        }
    }
}

/// Contents by the path within the work directory, separated with `/`.
pub type AuxiliaryFiles = BTreeMap<String, Vec<u8>>;

#[derive(Debug, Default, PartialEq, Eq)]
pub struct Seed {
    pub files: AuxiliaryFiles,
    /// Fingerprint of the BibTeX or Biber input behind the `.bbl`.
    pub bibliography: String,
}

impl Seed {
    pub fn write(&self, directory: &Path) -> io::Result<()> {
        for (name, data) in &self.files {
            let path = directory.join(name);
            if let Some(folder) = path.parent() {
                std::fs::create_dir_all(folder)?;
            }
            std::fs::write(path, data)?;
        }
        Ok(())
    }
}

pub fn read_auxiliary(directory: &Path) -> io::Result<AuxiliaryFiles> {
    let mut files = AuxiliaryFiles::new();
    walk(directory, &mut |name, path| {
        let kind = extension(&name).to_ascii_lowercase();
        if AUXILIARY.contains(&kind.as_str()) {
            files.insert(name, std::fs::read(path)?);
        }
        Ok(())
    })?;
    Ok(files)
}

/// Visits the regular files below `directory` in order of their names, and
/// never follows a link out of it.
pub fn walk(
    directory: &Path,
    visit: &mut dyn FnMut(String, &Path) -> io::Result<()>,
) -> io::Result<()> {
    fn enter(
        folder: &Path,
        prefix: &str,
        visit: &mut dyn FnMut(String, &Path) -> io::Result<()>,
    ) -> io::Result<()> {
        let mut entries = std::fs::read_dir(folder)?.collect::<io::Result<Vec<_>>>()?;
        entries.sort_unstable_by_key(std::fs::DirEntry::file_name);
        for entry in entries {
            let kind = entry.file_type()?;
            if !kind.is_dir() && !kind.is_file() {
                continue;
            }
            let name = entry
                .file_name()
                .into_string()
                .map_err(|_| io::Error::other("a file name is not Unicode"))?;
            let name = format!("{prefix}{name}");
            if kind.is_dir() {
                enter(&entry.path(), &format!("{name}/"), visit)?;
            } else {
                visit(name, &entry.path())?;
            }
        }
        Ok(())
    }
    enter(directory, "", visit)
}

/// What follows the last dot of the file name, also when it starts with one.
pub fn extension(path: &str) -> &str {
    let name = path.rsplit(['/', '\\']).next().unwrap_or(path);
    name.rsplit_once('.').map_or("", |(_, extension)| extension)
}

/// Groups edits of one document: files are only reused under the same
/// preamble, classes, packages and asset names. Two documents may share a key;
/// a wrong seed costs a pass but cannot change the result.
pub fn key(latex: &str, files: &[FileAsset]) -> [u8; 32] {
    let mut hash = Sha256::new();
    let preamble = latex
        .split_once(r"\begin{document}")
        .map_or(latex, |(preamble, _)| preamble);
    hash_field(&mut hash, preamble.as_bytes());
    let mut files: Vec<_> = files.iter().collect();
    files.sort_by_key(|file| &file.filename);
    for file in files {
        hash_field(&mut hash, file.filename.as_bytes());
        let kind = extension(&file.filename).to_ascii_lowercase();
        if matches!(kind.as_str(), "sty" | "cls" | "bst") {
            match &file.data {
                Data::Bytes(data) => hash_field(&mut hash, data),
                Data::Stored(file) => hash_field(&mut hash, file.hash.as_bytes()),
            }
        }
    }
    hash.finalize().into()
}

/// The length first, so that two fields never read as another pair.
pub fn hash_field(hash: &mut Sha256, value: &[u8]) {
    hash.update((value.len() as u64).to_be_bytes());
    hash.update(value);
}

/// The most recently used seeds, in memory only.
pub struct Seeds(Mutex<State>);

struct State {
    recent: Recent<[u8; 32], Arc<Seed>>,
    reused: u64,
}

impl Default for Seeds {
    fn default() -> Self {
        Self(Mutex::new(State {
            recent: Recent::new(MAX_SEEDS, MAX_SEEDS * MAX_SEED_BYTES),
            reused: 0,
        }))
    }
}

impl Seeds {
    pub fn get(&self, key: &[u8; 32]) -> Option<Arc<Seed>> {
        let mut state = self.0.lock().unwrap();
        let seed = state.recent.get(key)?;
        state.reused += 1;
        Some(seed)
    }

    /// Replaces the seed of `key`; one that is too large only forgets it.
    pub fn put(&self, key: [u8; 32], seed: Seed) {
        let size = seed.files.values().map(Vec::len).sum();
        if size > MAX_SEED_BYTES {
            return self.forget(&key);
        }
        let seed = Arc::new(seed);
        self.0.lock().unwrap().recent.put(key, seed, size);
    }

    pub fn forget(&self, key: &[u8; 32]) {
        self.0.lock().unwrap().recent.remove(key);
    }

    /// How many seeds there are, and how often one was used again.
    pub fn stats(&self) -> (usize, u64) {
        let state = self.0.lock().unwrap();
        (state.recent.len(), state.reused)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn asset(filename: &str, data: &str) -> FileAsset {
        FileAsset {
            filename: filename.into(),
            data: Data::Bytes(data.into()),
        }
    }

    fn seed(size: usize) -> Seed {
        Seed {
            files: [("document.aux".to_string(), vec![0; size])].into(),
            bibliography: String::new(),
        }
    }

    #[test]
    fn only_the_preamble_and_what_it_loads_change_the_key() {
        let files = [asset("a.sty", "1"), asset("b.png", "2")];
        let first = key(r"\x\begin{document}one", &files);
        assert_eq!(first, key(r"\x\begin{document}two\begin{document}", &files));
        let swapped = [asset("b.png", "other pixels"), asset("a.sty", "1")];
        assert_eq!(first, key(r"\x\begin{document}", &swapped));
        for (latex, files) in [
            (r"\y\begin{document}one", files.to_vec()),
            (r"\x", vec![asset("a.sty", "2"), asset("b.png", "2")]),
            (r"\x", vec![asset("a.sty", "1"), asset("c.png", "2")]),
            (r"\x", vec![asset("a.sty", "1")]),
            (r"\x", vec![asset("a.STY", "1"), asset("b.png", "2")]),
        ] {
            assert_ne!(first, key(latex, &files), "{latex} {files:?}");
        }
        assert_ne!(
            key("", &[asset("a.CLS", "1")]),
            key("", &[asset("a.CLS", "2")])
        );
        assert_ne!(key("ab", &[asset("c", "")]), key("a", &[asset("bc", "")]));
    }

    #[test]
    fn finds_the_extension_of_a_path() {
        for (path, expected) in [
            ("a.aux", "aux"),
            ("a.b.toc", "toc"),
            (".aux", "aux"),
            ("a.aux/b", ""),
            (r"a.aux\b", ""),
            ("a", ""),
            ("a.", ""),
            ("", ""),
        ] {
            assert_eq!(extension(path), expected, "{path:?}");
        }
    }

    #[test]
    fn reads_what_it_wrote_and_nothing_else() {
        let folder = tempfile::tempdir().unwrap();
        let mut wanted = seed(3);
        for name in ["chương 1/mục.AUX", "a/b/c.toc", "document.bbl", ".out"] {
            wanted.files.insert(name.into(), name.into());
        }
        wanted.write(folder.path()).unwrap();
        for name in ["document.log", "document.pdf", "aux", "a/aux.tex"] {
            std::fs::write(folder.path().join(name), "x").unwrap();
        }
        std::fs::create_dir(folder.path().join("folder.aux")).unwrap();
        assert_eq!(read_auxiliary(folder.path()).unwrap(), wanted.files);
        let mut names = Vec::new();
        walk(folder.path(), &mut |name, _| {
            names.push(name);
            Ok(())
        })
        .unwrap();
        assert_eq!(names.len(), 9);
        assert!(names.starts_with(&[".out".into(), "a/aux.tex".into(), "a/b/c.toc".into()]));
    }

    #[test]
    fn a_link_out_of_the_folder_is_not_followed() {
        let outside = tempfile::tempdir().unwrap();
        std::fs::write(outside.path().join("secret.aux"), "secret").unwrap();
        let folder = tempfile::tempdir().unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::symlink;
            symlink(outside.path(), folder.path().join("link")).unwrap();
            let secret = outside.path().join("secret.aux");
            symlink(secret, folder.path().join("document.aux")).unwrap();
        }
        // A junction needs no administrator, unlike a symbolic link.
        #[cfg(windows)]
        assert!(
            std::process::Command::new("cmd")
                .args(["/c", "mklink", "/J"])
                .args([&folder.path().join("link"), outside.path()])
                .stdout(std::process::Stdio::null())
                .status()
                .unwrap()
                .success()
        );
        assert!(folder.path().join("link/secret.aux").exists());
        assert!(read_auxiliary(folder.path()).unwrap().is_empty());
    }

    #[test]
    fn errors_reach_the_caller() {
        let folder = tempfile::tempdir().unwrap();
        assert!(read_auxiliary(&folder.path().join("missing")).is_err());
        // A file that goes away after it was listed.
        seed(1).write(folder.path()).unwrap();
        let gone = walk(folder.path(), &mut |_, path| {
            std::fs::remove_file(path)?;
            std::fs::read(path).map(drop)
        });
        assert_eq!(gone.unwrap_err().kind(), io::ErrorKind::NotFound);
        // A folder in the place of a file, and a file in the place of a folder.
        std::fs::create_dir(folder.path().join("document.aux")).unwrap();
        assert!(seed(1).write(folder.path()).is_err());
        std::fs::write(folder.path().join("a"), "").unwrap();
        let nested = Seed {
            files: [("a/b.aux".to_string(), Vec::new())].into(),
            ..Seed::default()
        };
        assert!(nested.write(folder.path()).is_err());
    }

    #[test]
    fn keeps_eight_seeds_of_four_mebibytes() {
        let seeds = Seeds::default();
        for index in 0..=MAX_SEEDS as u8 {
            seeds.put([index; 32], seed(MAX_SEED_BYTES));
        }
        assert!(seeds.get(&[0; 32]).is_none());
        assert_eq!(*seeds.get(&[1; 32]).unwrap(), seed(MAX_SEED_BYTES));
        assert_eq!(seeds.stats(), (MAX_SEEDS, 1));
        seeds.put([1; 32], seed(MAX_SEED_BYTES + 1));
        assert!(seeds.get(&[1; 32]).is_none());
        seeds.forget(&[2; 32]);
        assert_eq!(seeds.stats(), (MAX_SEEDS - 2, 1));
    }
}
