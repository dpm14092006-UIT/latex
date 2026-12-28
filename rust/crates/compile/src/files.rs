//! Pictures and attached files on disk by their SHA-256, so that a request can
//! name a file instead of carrying it again for every edit.

use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use hyper::StatusCode;
use sha2::{Digest, Sha256};
use tempfile::TempPath;
use vietlatex_platform::directory;

use crate::error::ServiceError;
use crate::recent::Recent;
use crate::request::EncodedFile;

/// More than one document of the largest allowed size.
const MAX_BYTES: usize = 96 << 20;
/// Enough to recognise a picture.
const HEAD: usize = 8;

/// One file that was sent. It leaves the disk when neither the store nor a
/// compile needs it any more.
#[derive(Debug)]
pub struct StoredFile {
    pub hash: String,
    pub size: usize,
    pub head: Vec<u8>,
    path: TempPath,
}

impl PartialEq for StoredFile {
    fn eq(&self, other: &Self) -> bool {
        self.hash == other.hash
    }
}

impl Eq for StoredFile {}

impl StoredFile {
    /// Writes a copy: TeX may write to the files of its own directory.
    pub fn copy_to(&self, target: &Path) -> io::Result<()> {
        std::fs::copy(&self.path, target).map(|_| ())
    }

    /// A cleaner of temporary files may have been here.
    fn is_whole(&self) -> bool {
        std::fs::metadata(&self.path).is_ok_and(|file| file.len() == self.size as u64)
    }
}

pub struct Files(Mutex<State>);

struct State {
    directory: Option<PathBuf>,
    recent: Recent<String, Arc<StoredFile>>,
    closed: bool,
}

impl Default for Files {
    fn default() -> Self {
        Self::new(MAX_BYTES)
    }
}

impl Files {
    fn new(max_bytes: usize) -> Self {
        Self(Mutex::new(State {
            directory: None,
            recent: Recent::new(usize::MAX, max_bytes),
            closed: false,
        }))
    }

    /// Writes the pieces of one file and keeps it only if they have this hash.
    /// Blocks, so call it from a thread that may.
    pub fn put(
        &self,
        hash: &str,
        pieces: impl Iterator<Item = impl AsRef<[u8]>>,
    ) -> Result<(), ServiceError> {
        let failed = |_| {
            ServiceError::new(
                StatusCode::INTERNAL_SERVER_ERROR,
                "Không thể xử lý yêu cầu.",
            )
        };
        let folder = self.folder()?.map_err(failed)?;
        let mut file = tempfile::NamedTempFile::new_in(folder).map_err(failed)?;
        let (mut digest, mut head, mut size) = (Sha256::new(), Vec::new(), 0);
        for piece in pieces {
            let piece = piece.as_ref();
            head.extend(piece.iter().take(HEAD - head.len()));
            digest.update(piece);
            size += piece.len();
            file.write_all(piece).map_err(failed)?;
        }
        if hex(&digest.finalize()) != hash {
            return Err(ServiceError::new(
                StatusCode::BAD_REQUEST,
                "Tệp gửi tới bộ biên dịch bị hỏng trên đường đi.",
            ));
        }
        let file = Arc::new(StoredFile {
            hash: hash.to_owned(),
            size,
            head,
            path: file.into_temp_path(),
        });
        let mut state = self.0.lock().unwrap();
        if state.closed {
            return Err(ServiceError::stopping());
        }
        state.recent.put(hash.to_owned(), file, size);
        Ok(())
    }

    /// Makes the folder again if a cleaner removed it.
    fn folder(&self) -> Result<io::Result<PathBuf>, ServiceError> {
        let mut state = self.0.lock().unwrap();
        if state.closed {
            return Err(ServiceError::stopping());
        }
        if let Some(folder) = &state.directory {
            return Ok(std::fs::create_dir_all(folder).map(|()| folder.clone()));
        }
        let created = tempfile::Builder::new()
            .prefix("viet-latex-files-")
            .tempdir();
        Ok(created.map(|folder| state.directory.insert(folder.keep()).clone()))
    }

    /// Finds the files that are named, and marks them as used. Fails with the
    /// hashes that have to be sent first, each once.
    pub fn attach<'a>(
        &self,
        files: impl Iterator<Item = &'a mut EncodedFile>,
    ) -> Result<(), ServiceError> {
        let mut missing = Vec::new();
        for file in files {
            let Some(hash) = stored_hash(&file.data) else {
                continue;
            };
            file.stored = self.get(hash);
            if file.stored.is_none() && !missing.iter().any(|known| known == hash) {
                missing.push(hash.to_owned());
            }
        }
        if missing.is_empty() {
            Ok(())
        } else {
            Err(missing_files(missing))
        }
    }

    fn get(&self, hash: &str) -> Option<Arc<StoredFile>> {
        let mut state = self.0.lock().unwrap();
        let hash = hash.to_owned();
        let file = state.recent.get(&hash)?;
        if !file.is_whole() {
            state.recent.remove(&hash);
            return None;
        }
        Some(file)
    }

    /// Bytes and number of the files.
    pub fn stats(&self) -> (usize, usize) {
        let state = self.0.lock().unwrap();
        (state.recent.bytes(), state.recent.len())
    }

    /// Removes everything and refuses new files.
    pub fn close(&self) {
        let mut state = self.0.lock().unwrap();
        state.closed = true;
        state.recent = Recent::new(0, 0);
        if let Some(folder) = state.directory.take() {
            let _ = directory::remove(&folder);
        }
    }
}

/// Tells the client which files to send before it asks again.
pub fn missing_files(hashes: Vec<String>) -> ServiceError {
    ServiceError {
        missing: hashes,
        ..ServiceError::new(
            StatusCode::CONFLICT,
            "Bộ biên dịch chưa có đủ ảnh và tệp kèm theo.",
        )
    }
}

/// The hash in a name such as `file:<sha256>`.
fn stored_hash(data: &str) -> Option<&str> {
    data.strip_prefix("file:").filter(|hash| is_hash(hash))
}

pub fn is_hash(text: &str) -> bool {
    text.len() == 64 && text.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn hash(data: &[u8]) -> String {
        hex(&Sha256::digest(data))
    }

    fn put(files: &Files, data: &[u8]) -> Result<(), ServiceError> {
        files.put(&hash(data), data.chunks(3))
    }

    fn named(data: &[u8]) -> EncodedFile {
        EncodedFile {
            data: format!("file:{}", hash(data)),
            ..EncodedFile::default()
        }
    }

    fn folder(files: &Files) -> PathBuf {
        files.0.lock().unwrap().directory.clone().unwrap()
    }

    fn on_disk(files: &Files) -> usize {
        std::fs::read_dir(folder(files)).unwrap().count()
    }

    #[test]
    fn drops_the_least_used_once_nobody_needs_it() {
        let files = Files::new(10);
        put(&files, b"aaaa").unwrap();
        put(&files, b"bbbb").unwrap();
        let used = files.get(&hash(b"bbbb")).unwrap();
        files.get(&hash(b"aaaa")).unwrap();
        put(&files, b"cccc").unwrap();
        let mut request = [b"aaaa", b"bbbb", b"cccc", b"bbbb"].map(|data| named(data));
        let error = files.attach(request.iter_mut()).unwrap_err();
        assert_eq!(error.status, StatusCode::CONFLICT);
        assert_eq!(error.missing, [hash(b"bbbb")]);
        assert_eq!(files.stats(), (8, 2));

        // A compile that already has the file still finds its bytes.
        let copy = tempfile::tempdir().unwrap();
        used.copy_to(&copy.path().join("b")).unwrap();
        assert_eq!(std::fs::read(copy.path().join("b")).unwrap(), b"bbbb");
        // Sent again meanwhile, it does not go with the old copy.
        put(&files, b"bbbb").unwrap();
        drop(used);
        assert!(files.get(&hash(b"bbbb")).is_some());
        drop(request);
        assert_eq!((files.stats(), on_disk(&files)), ((8, 2), 2));
    }

    #[test]
    fn keeps_only_what_has_the_hash() {
        let files = Files::default();
        let refused = files.put(&hash(b"right"), [b"wrong"].iter());
        assert_eq!(refused.unwrap_err().status, StatusCode::BAD_REQUEST);
        assert_eq!((files.stats(), on_disk(&files)), ((0, 0), 0));
        put(&files, b"").unwrap();
        put(&files, b"0123456789").unwrap();
        put(&files, b"0123456789").unwrap();
        assert_eq!((files.stats(), on_disk(&files)), ((10, 2), 2));
        assert_eq!(files.get(&hash(b"0123456789")).unwrap().head, b"01234567");
    }

    #[test]
    fn asks_again_after_a_cleaner_and_stops_when_closed() {
        let files = Files::default();
        put(&files, b"picture").unwrap();
        let folder = folder(&files);
        std::fs::remove_dir_all(&folder).unwrap();
        assert!(files.get(&hash(b"picture")).is_none());
        assert_eq!(files.stats(), (0, 0));
        put(&files, b"picture").unwrap();
        assert!(files.get(&hash(b"picture")).is_some());

        files.close();
        assert!(!folder.exists());
        let refused = put(&files, b"picture").unwrap_err();
        assert_eq!(refused.status, StatusCode::SERVICE_UNAVAILABLE);
        assert!(!folder.exists());
    }

    #[test]
    fn only_a_whole_name_is_a_name() {
        let hash = hash(b"x");
        assert_eq!(stored_hash(&format!("file:{hash}")), Some(&*hash));
        for data in [
            hash.clone(),
            format!("file:{}", hash.to_uppercase()),
            format!("file:{hash}\n"),
            format!("file:{}", &hash[1..]),
            format!("picture:{hash}"),
            String::new(),
        ] {
            assert_eq!(stored_hash(&data), None, "{data:?}");
        }
    }
}
