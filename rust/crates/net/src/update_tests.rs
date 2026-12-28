use std::fs as files;

use serde_json::json;

use super::*;
use crate::test_server::{Server, answer, ok, stuck};

const NAME: &str = "Viet-Latex-Studio-1.0.0-Setup.exe";

fn contents() -> Vec<u8> {
    (0..9_000_000_u32)
        .map(|number| (number % 251) as u8)
        .collect()
}

fn sum(bytes: &[u8]) -> String {
    hex(&Sha256::digest(bytes))
}

fn installer(server: &Server, size: usize) -> Installer {
    Installer {
        name: NAME.into(),
        url: format!("{}/setup", server.address),
        size: size as u64,
        checksum_url: format!("{}/sum", server.address),
    }
}

fn updates() -> Updates {
    let mut updates = Updates::new(Version::parse("0.9.0").unwrap());
    updates.stall = Duration::from_millis(500);
    updates
}

/// Serves the checksum of the right contents, and `setup` as the installer.
async fn serve(setup: Vec<u8>) -> Server {
    let list = format!("{}  {NAME}\n", sum(&contents()));
    Server::start(move |path| {
        if path == "/sum" {
            ok(&list)
        } else {
            setup.clone()
        }
    })
    .await
}

fn names(folder: &Path) -> Vec<String> {
    let entries = files::read_dir(folder).unwrap();
    entries
        .map(|entry| entry.unwrap().file_name().into_string().unwrap())
        .collect()
}

#[tokio::test]
async fn downloads_once_and_removes_older_ones() {
    let folder = tempfile::tempdir().unwrap();
    let folder = folder.path().join("tải về");
    files::create_dir_all(folder.join("old")).unwrap();
    files::write(folder.join("older.exe"), "x").unwrap();
    files::write(folder.join(format!("{NAME}.part")), "x").unwrap();
    let server = serve(answer("200 OK", "", &contents())).await;
    let installer = installer(&server, contents().len());
    let mut seen = Vec::new();
    let (path, hash) = updates()
        .download(&installer, &folder, |part| seen.push(part))
        .await
        .unwrap();
    assert_eq!(names(&folder), [NAME]);
    assert!(files::read(&path).unwrap() == contents());
    assert_eq!(seen.len(), 3);
    assert!(seen.is_sorted() && seen[2] == 1.0);
    assert!(is_unchanged(&path, &hash).await);

    updates()
        .download(&installer, &folder, |_| {})
        .await
        .unwrap();
    assert_eq!(server.paths(), ["/sum", "/setup", "/sum"]);

    // Changed on the disk, with the same size.
    let mut changed = contents();
    changed[5] ^= 1;
    files::write(&path, changed).unwrap();
    assert!(!is_unchanged(&path, &hash).await);
    updates()
        .download(&installer, &folder, |_| {})
        .await
        .unwrap();
    assert!(is_unchanged(&path, &hash).await);
    files::remove_file(&path).unwrap();
    assert!(!is_unchanged(&path, &hash).await);
}

#[tokio::test]
async fn a_bad_download_leaves_nothing() {
    let good = contents();
    let mut wrong = good.clone();
    wrong[100] ^= 1;
    let head = |length: usize| format!("HTTP/1.1 200 OK\r\nContent-Length: {length}\r\n\r\n");
    let open = b"HTTP/1.1 200 OK\r\nConnection: close\r\n\r\n".to_vec();
    let longer = [&open[..], &good, b"x"].concat();
    let shorter = [&open[..], &good[1..]].concat();
    let cut = [head(good.len()).as_bytes(), &good[..50]].concat();
    for (setup, message) in [
        (answer("200 OK", "", &wrong), "SHA-256"),
        (answer("200 OK", "", &good[1..]), "Kích thước bộ cài"),
        (longer, "lớn hơn kích thước"),
        (shorter, "chưa đầy đủ"),
        (cut, "Không kết nối được máy chủ"),
        (stuck(&(head(good.len()) + "abc")), "không phản hồi"),
        (stuck(""), "không phản hồi"),
        (answer("404 x", "", b""), "HTTP 404"),
    ] {
        let folder = tempfile::tempdir().unwrap();
        let server = serve(setup).await;
        let (updates, installer) = (updates(), installer(&server, good.len()));
        let result = updates.download(&installer, folder.path(), |_| {}).await;
        let error = result.unwrap_err();
        assert!(error.contains(message), "{error}");
        assert!(names(folder.path()).is_empty(), "{message}");
    }
    for list in ["", "0123  x", &"x".repeat(MAX_CHECKSUM + 1)] {
        let list = list.to_owned();
        let folder = tempfile::tempdir().unwrap();
        let server = Server::start(move |_| ok(&list)).await;
        assert!(
            updates()
                .download(&installer(&server, 5), folder.path(), |_| {})
                .await
                .is_err()
        );
        assert_eq!(server.paths(), ["/sum"]);
    }
}

#[tokio::test]
async fn a_folder_that_cannot_be_written_is_reported() {
    let folder = tempfile::tempdir().unwrap();
    let file = folder.path().join("file");
    files::write(&file, "x").unwrap();
    let server = serve(Vec::new()).await;
    let error = updates()
        .download(&installer(&server, 5), &file, |_| {})
        .await
        .unwrap_err();
    assert!(error.starts_with("Không ghi được bộ cài"), "{error}");
}

#[tokio::test]
async fn checks_for_a_newer_release() {
    let current = Version::parse("0.9.0").unwrap();
    let check = async |reply: Vec<u8>| {
        let server = Server::start(move |_| reply.clone()).await;
        let result = updates()
            .check(&server.address, current, Platform::Mac)
            .await;
        let head = server.requests.lock().unwrap()[0].0.to_lowercase();
        assert!(head.contains("user-agent: vietlatexstudio/0.9.0"));
        result
    };
    let found = check(ok(json!({"tag_name": "v1.0.0"})))
        .await
        .unwrap()
        .unwrap();
    assert_eq!(
        (found.name.as_str(), found.installer),
        ("Viet Latex Studio 1.0.0", None)
    );
    assert_eq!(check(ok(json!({"tag_name": "v0.9.0"}))).await, Ok(None));
    assert_eq!(check(answer("404 x", "", b"")).await, Ok(None));
    assert_eq!(
        check(answer("500 x", "", b"")).await,
        Err("Máy chủ cập nhật trả về HTTP 500.".into())
    );
    assert!(
        check(ok("<html>"))
            .await
            .unwrap_err()
            .contains("không hợp lệ")
    );
    assert!(
        check(ok(" ".repeat(MAX_FEED + 1)))
            .await
            .unwrap_err()
            .contains("quá lớn")
    );
}

#[tokio::test]
async fn follows_a_limited_number_of_redirects() {
    let server = Server::start(|path| match path.trim_start_matches('/').parse() {
        Ok(0) => ok(json!({"tag_name": "v1.0.0"})),
        Ok(left) => {
            let left: usize = left;
            answer("302 x", &format!("Location: /{}\r\n", left - 1), b"")
        }
        Err(_) => unreachable!(),
    })
    .await;
    let current = Version::parse("0.9.0").unwrap();
    for (count, is_ok) in [(1, true), (MAX_REDIRECTS, true), (MAX_REDIRECTS + 1, false)] {
        let feed = format!("{}/{count}", server.address);
        let result = updates().check(&feed, current, Platform::Mac).await;
        assert_eq!(result.is_ok(), is_ok, "{count}");
    }
}
