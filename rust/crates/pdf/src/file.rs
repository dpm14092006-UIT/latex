//! Writes a file so that a failure leaves the one it replaces as it was.

use std::fs::{self, File, OpenOptions};
use std::hash::{BuildHasher, RandomState};
use std::io::{self, ErrorKind, Write};
use std::path::Path;
use std::thread::sleep;
use std::time::Duration;

const ATTEMPTS: u64 = 12;
const PIECE: usize = 1 << 20;

/// Writes beside the target, then puts the new file in its place.
/// The error is a message for the user.
pub fn write(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let result = replace(path, bytes);
    result.map_err(|error| {
        let name = path.file_name().unwrap_or_default().to_string_lossy();
        if is_locked(&error) {
            // Acrobat, above all, locks the file it shows.
            format!("Không ghi được {name}: tệp đang mở trong ứng dụng khác hoặc thư mục không cho phép ghi. Hãy đóng tệp rồi lưu lại, hoặc chọn tên khác.")
        } else {
            format!("Không ghi được {name}: {error}")
        }
    })
}

/// Like [`write`], with the system's own error.
pub fn replace(path: &Path, bytes: &[u8]) -> io::Result<()> {
    let mut temporary = path.as_os_str().to_owned();
    temporary.push(format!(".{}.{}.tmp", std::process::id(), unique()));
    let temporary = Path::new(&temporary);
    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(temporary)?;
    let written = write_pieces(&mut file, bytes);
    // Windows cannot rename a file that is still open.
    drop(file);
    let result = written.and_then(|()| rename(temporary, path));
    if result.is_err() {
        let _ = fs::remove_file(temporary);
    }
    result
}

/// Windows takes five times as long for 50 MB in one piece.
pub(crate) fn write_pieces(file: &mut File, bytes: &[u8]) -> io::Result<()> {
    bytes
        .chunks(PIECE)
        .try_for_each(|piece| file.write_all(piece))
}

/// Virus scanners hold new files for a moment on Windows.
fn rename(from: &Path, to: &Path) -> io::Result<()> {
    for attempt in 1..ATTEMPTS {
        match fs::rename(from, to) {
            Err(error) if cfg!(windows) && is_locked(&error) => {
                sleep(Duration::from_millis((attempt * 25).min(250)));
            }
            result => return result,
        }
    }
    fs::rename(from, to)
}

fn is_locked(error: &io::Error) -> bool {
    // ERROR_SHARING_VIOLATION and ERROR_LOCK_VIOLATION have no kind.
    let is_shared = cfg!(windows) && matches!(error.raw_os_error(), Some(32 | 33));
    is_shared
        || matches!(
            error.kind(),
            ErrorKind::PermissionDenied | ErrorKind::ResourceBusy
        )
}

/// Eight letters or digits that nothing else uses.
pub(crate) fn unique() -> String {
    let number = RandomState::new().hash_one(0);
    format!("{:08x}", number as u32)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn replaces_a_file_and_leaves_nothing_else() {
        let folder = tempfile::tempdir().unwrap();
        let folder = folder.path().join("luận văn 😀");
        fs::create_dir(&folder).unwrap();
        let path = folder.join("bài.pdf");
        let large: Vec<u8> = (0..PIECE as u32 * 2 + 5)
            .map(|number| (number % 251) as u8)
            .collect();
        for contents in [&b"one"[..], b"", &large, b"three"] {
            write(&path, contents).unwrap();
            assert!(fs::read(&path).unwrap() == contents);
        }
        assert_eq!(fs::read_dir(&folder).unwrap().count(), 1);
    }

    #[test]
    fn a_failure_keeps_the_old_file() {
        let folder = tempfile::tempdir().unwrap();
        // A folder cannot be replaced by a file.
        let path = folder.path().join("a.pdf");
        fs::create_dir(&path).unwrap();
        fs::write(path.join("inside"), "x").unwrap();
        assert!(
            write(&path, b"new")
                .unwrap_err()
                .starts_with("Không ghi được a.pdf: ")
        );
        assert!(path.join("inside").exists());
        assert_eq!(fs::read_dir(folder.path()).unwrap().count(), 1);
        let missing = folder.path().join("missing/a.pdf");
        assert!(write(&missing, b"new").is_err());
        assert!(!missing.parent().unwrap().exists());
    }

    #[cfg(windows)]
    #[test]
    fn waits_for_a_file_that_another_program_holds() {
        use std::os::windows::fs::OpenOptionsExt;

        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("a.pdf");
        fs::write(&path, "old").unwrap();
        // Shared with nobody.
        let hold = || {
            OpenOptions::new()
                .read(true)
                .share_mode(0)
                .open(&path)
                .unwrap()
        };
        let held = hold();
        let error = write(&path, b"new").unwrap_err();
        assert!(error.contains("đang mở trong ứng dụng khác"), "{error}");
        drop(held);
        assert_eq!(fs::read(&path).unwrap(), b"old");
        assert_eq!(fs::read_dir(folder.path()).unwrap().count(), 1);

        let held = hold();
        let release = std::thread::spawn(move || {
            sleep(Duration::from_millis(200));
            drop(held);
        });
        write(&path, b"new").unwrap();
        release.join().unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"new");
    }

    #[test]
    fn names_differ() {
        assert_ne!(unique(), unique());
        assert_eq!(unique().len(), 8);
    }
}
