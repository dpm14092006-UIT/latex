//! Removes the directories that commands work in.

use std::fs;
use std::io::{self, ErrorKind};
use std::path::Path;
use std::thread::sleep;
use std::time::Duration;

/// Blocks, so call it from a thread that may.
///
/// Tries again for a short while. On Windows virus scanners and the search
/// indexer open freshly written PDFs and logs, and an open file cannot be
/// deleted; on macOS a helper that was just stopped may still have written.
pub fn remove(path: &Path) -> io::Result<()> {
    let mut result = remove_once(path);
    // About 0.8 s in the worst case.
    for delay in [25, 50, 100, 200, 400] {
        if result.is_ok() {
            break;
        }
        sleep(Duration::from_millis(delay));
        result = remove_once(path);
    }
    result
}

/// Never follows links: a link is removed, not what it points to.
fn remove_once(path: &Path) -> io::Result<()> {
    let result = match fs::symlink_metadata(path) {
        Ok(entry) if entry.is_dir() => fs::remove_dir_all(path),
        // A link to a directory needs remove_dir on Windows.
        Ok(_) => fs::remove_file(path).or_else(|error| fs::remove_dir(path).map_err(|_| error)),
        Err(error) => Err(error),
    };
    match result {
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(()),
        result => result,
    }
}

#[cfg(test)]
mod tests {
    use std::time::Instant;

    use super::*;

    #[test]
    fn removes_everything_inside() {
        let root = tempfile::tempdir().unwrap();
        let work = root.path().join("viet latex ế");
        fs::create_dir_all(work.join("a/b")).unwrap();
        fs::write(work.join("a/b/bài.pdf"), "x").unwrap();
        let locked = work.join("read-only");
        fs::write(&locked, "x").unwrap();
        let mut permissions = fs::metadata(&locked).unwrap().permissions();
        permissions.set_readonly(true);
        fs::set_permissions(&locked, permissions).unwrap();
        remove(&work).unwrap();
        assert!(!work.exists());
    }

    #[test]
    fn accepts_what_is_already_gone_and_single_files() {
        let root = tempfile::tempdir().unwrap();
        let started = Instant::now();
        remove(&root.path().join("missing")).unwrap();
        remove(&root.path().join("missing/inside")).unwrap();
        // Trying again would take 775 ms for each.
        assert!(started.elapsed() < Duration::from_millis(700));
        let file = root.path().join("file");
        fs::write(&file, "x").unwrap();
        remove(&file).unwrap();
        assert!(!file.exists());
    }

    /// Windows needs no special right for a junction, as it does for a link.
    fn link(target: &Path, link: &Path) {
        #[cfg(unix)]
        std::os::unix::fs::symlink(target, link).unwrap();
        #[cfg(windows)]
        assert!(
            std::process::Command::new("cmd")
                .args(["/d", "/c", "mklink", "/J"])
                .args([link, target])
                .output()
                .unwrap()
                .status
                .success()
        );
    }

    #[test]
    fn links_are_removed_but_not_followed() {
        let root = tempfile::tempdir().unwrap();
        let outside = root.path().join("outside");
        fs::create_dir(&outside).unwrap();
        fs::write(outside.join("keep"), "x").unwrap();
        let work = root.path().join("work");
        fs::create_dir(&work).unwrap();
        link(&outside, &work.join("link"));
        remove(&work).unwrap();
        assert!(!work.exists() && outside.join("keep").exists());

        link(&outside, &work);
        remove(&work).unwrap();
        assert!(fs::symlink_metadata(&work).is_err() && outside.join("keep").exists());
    }

    #[cfg(windows)]
    #[test]
    fn waits_for_a_file_that_is_still_open() {
        use std::os::windows::fs::OpenOptionsExt;

        let root = tempfile::tempdir().unwrap();
        let hold = |name: &str| {
            let work = root.path().join(name);
            fs::create_dir(&work).unwrap();
            // Sharing nothing, as a scanner does, forbids deletion.
            let file = fs::OpenOptions::new()
                .write(true)
                .create(true)
                .truncate(true)
                .share_mode(0)
                .open(work.join("document.pdf"))
                .unwrap();
            (work, file)
        };

        let (work, file) = hold("released");
        let holder = std::thread::spawn(move || {
            sleep(Duration::from_millis(200));
            drop(file);
        });
        remove(&work).unwrap();
        assert!(!work.exists());
        holder.join().unwrap();

        let (work, file) = hold("kept");
        let started = Instant::now();
        assert!(remove(&work).is_err());
        let waited = started.elapsed();
        assert!(waited >= Duration::from_millis(775), "{waited:?}");
        assert!(waited < Duration::from_secs(3), "{waited:?}");
        drop(file);
        remove(&work).unwrap();
    }
}
