//! Fetches a new version of the app and checks it before anything runs it.

use std::io::{self, Read};
use std::path::{Path, PathBuf};
use std::time::Duration;

use reqwest::header::ACCEPT;
use reqwest::{Client, Response, redirect::Policy};
use sha2::{Digest, Sha256};
use tokio::fs;
use tokio::io::AsyncWriteExt;
use tokio::time::timeout;

use crate::Result;
use crate::release::{self, Installer, Platform, Release, Version};

/// How long the network may stay silent.
const STALL: Duration = Duration::from_secs(60);
const MAX_REDIRECTS: usize = 10;
const MAX_FEED: usize = 8 << 20;
const MAX_CHECKSUM: usize = 64 << 10;
const REPORT_EVERY: u64 = 4 << 20;

pub struct Updates {
    client: Client,
    stall: Duration,
}

impl Updates {
    pub fn new(current: Version) -> Self {
        let redirects = Policy::custom(|attempt| {
            let is_downgrade = attempt.previous().iter().any(|url| url.scheme() == "https")
                && attempt.url().scheme() != "https";
            if attempt.previous().len() > MAX_REDIRECTS || is_downgrade {
                return attempt.error("too many redirects, or an unprotected address");
            }
            attempt.follow()
        });
        Self {
            client: Client::builder()
                .user_agent(format!("VietLatexStudio/{current}"))
                .redirect(redirects)
                .build()
                // Fails only where the system has no TLS at all.
                .unwrap_or_default(),
            stall: STALL,
        }
    }

    /// The latest release, if it is newer than `current`.
    pub async fn check(
        &self,
        feed: &str,
        current: Version,
        platform: Platform,
    ) -> Result<Option<Release>> {
        let response = self.send(feed, "application/vnd.github+json").await?;
        // GitHub answers this until the first release is published.
        if response.status() == 404 {
            return Ok(None);
        }
        let feed = self.read(accepted(response)?, MAX_FEED).await?;
        let feed = serde_json::from_slice(&feed)
            .map_err(|_| "Máy chủ cập nhật trả về dữ liệu không hợp lệ.")?;
        Ok(release::select(&feed, current, platform))
    }

    /// Downloads an installer into `folder`, which holds nothing else, unless
    /// it is already there. Gives its path and SHA-256.
    pub async fn download(
        &self,
        installer: &Installer,
        folder: &Path,
        mut progress: impl FnMut(f64),
    ) -> Result<(PathBuf, String)> {
        let target = folder.join(&installer.name);
        let partial = folder.join(format!("{}.part", installer.name));
        fs::create_dir_all(folder).await.map_err(unwritable)?;
        clear(folder, &installer.name).await.map_err(unwritable)?;

        let response = self
            .send(&installer.checksum_url, "text/plain, */*")
            .await?;
        let list = self.read(accepted(response)?, MAX_CHECKSUM).await?;
        let expected = release::checksum(&String::from_utf8_lossy(&list), &installer.name)?;

        let present = fs::metadata(&target).await;
        let has_size = present.is_ok_and(|file| file.is_file() && file.len() == installer.size);
        if !(has_size && is_unchanged(&target, &expected).await) {
            let received = self.receive(installer, &partial, &expected, &mut progress);
            let mut result = received.await;
            if result.is_ok() {
                result = fs::rename(&partial, &target).await.map_err(unwritable);
            }
            if let Err(error) = result {
                let _ = fs::remove_file(&partial).await;
                return Err(error);
            }
        }
        progress(1.0);
        Ok((target, expected))
    }

    async fn receive(
        &self,
        installer: &Installer,
        partial: &Path,
        expected: &str,
        progress: &mut impl FnMut(f64),
    ) -> Result<()> {
        let response = self
            .send(&installer.url, "application/octet-stream")
            .await?;
        let mut response = accepted(response)?;
        if response
            .content_length()
            .is_some_and(|length| length != installer.size)
        {
            return Err("Kích thước bộ cài không khớp với bản phát hành.".into());
        }
        let mut file = fs::File::create(partial).await.map_err(unwritable)?;
        let mut hash = Sha256::new();
        let (mut received, mut reported) = (0, 0);
        while let Some(piece) = self.wait(response.chunk()).await? {
            received += piece.len() as u64;
            if received > installer.size {
                return Err("Bộ cài lớn hơn kích thước đã công bố.".into());
            }
            hash.update(&piece);
            file.write_all(&piece).await.map_err(unwritable)?;
            if received - reported > REPORT_EVERY {
                reported = received;
                progress(received as f64 / installer.size as f64);
            }
        }
        if received != installer.size {
            return Err("Bộ cài tải về chưa đầy đủ.".into());
        }
        if hex(&hash.finalize()) != expected {
            return Err("SHA-256 của bộ cài không khớp; đã hủy bản tải về.".into());
        }
        file.sync_all().await.map_err(unwritable)
    }

    async fn send(&self, url: &str, accept: &str) -> Result<Response> {
        self.wait(self.client.get(url).header(ACCEPT, accept).send())
            .await
    }

    async fn read(&self, mut response: Response, limit: usize) -> Result<Vec<u8>> {
        let mut body = Vec::new();
        while let Some(piece) = self.wait(response.chunk()).await? {
            if body.len() + piece.len() > limit {
                return Err("Máy chủ cập nhật trả về dữ liệu quá lớn.".into());
            }
            body.extend_from_slice(&piece);
        }
        Ok(body)
    }

    async fn wait<T>(&self, step: impl Future<Output = reqwest::Result<T>>) -> Result<T> {
        timeout(self.stall, step)
            .await
            .map_err(|_| "Máy chủ cập nhật không phản hồi.")?
            .map_err(|_| "Không kết nối được máy chủ cập nhật. Kiểm tra mạng rồi thử lại.".into())
    }
}

/// Whether a file still has the SHA-256 it was downloaded with. An installer
/// may wait on the disk for days before it is used.
pub async fn is_unchanged(file: &Path, expected: &str) -> bool {
    let file = file.to_owned();
    let hash = tokio::task::spawn_blocking(move || {
        let mut file = std::fs::File::open(file)?;
        let mut hash = Sha256::new();
        let mut buffer = vec![0; 256 << 10];
        loop {
            match file.read(&mut buffer)? {
                0 => return io::Result::Ok(hex(&hash.finalize())),
                count => hash.update(&buffer[..count]),
            }
        }
    });
    matches!(hash.await, Ok(Ok(hash)) if hash == expected)
}

/// Removes installers of other versions and unfinished downloads.
async fn clear(folder: &Path, keep: &str) -> io::Result<()> {
    let mut entries = fs::read_dir(folder).await?;
    while let Some(entry) = entries.next_entry().await? {
        if entry.file_name() == keep {
            continue;
        }
        if entry.file_type().await?.is_dir() {
            fs::remove_dir_all(entry.path()).await?;
        } else {
            fs::remove_file(entry.path()).await?;
        }
    }
    Ok(())
}

fn accepted(response: Response) -> Result<Response> {
    let status = response.status();
    if status.is_success() {
        return Ok(response);
    }
    let status = status.as_u16();
    Err(format!("Máy chủ cập nhật trả về HTTP {status}."))
}

fn unwritable(error: io::Error) -> String {
    format!("Không ghi được bộ cài vào máy: {error}")
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

#[cfg(test)]
#[path = "update_tests.rs"]
mod tests;
