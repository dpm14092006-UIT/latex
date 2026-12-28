//! Reads what GitHub says about the latest release.

use std::fmt;

use reqwest::Url;
use serde_json::Value;

use crate::Result;
use crate::script::{is_space, is_truthy, start, trim};

const REPOSITORY: &str = "dpm14092006-UIT/latex";
pub const FEED: &str = "https://api.github.com/repos/dpm14092006-UIT/latex/releases/latest";
const MAX_INSTALLER: u64 = 2 << 30;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Platform {
    Windows,
    Mac,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub struct Version([u32; 3]);

impl Version {
    /// Three numbers, with or without a `v`. Test releases have no version.
    pub fn parse(text: &str) -> Option<Self> {
        let text = trim(text);
        let mut parts = text.strip_prefix('v').unwrap_or(text).split('.');
        let mut number = || {
            let part = parts.next()?;
            let is_number = part.len() <= 6 && part.bytes().all(|byte| byte.is_ascii_digit());
            part.parse().ok().filter(|_| is_number)
        };
        let version = [number()?, number()?, number()?];
        parts.next().is_none().then_some(Self(version))
    }
}

impl fmt::Display for Version {
    fn fmt(&self, formatter: &mut fmt::Formatter) -> fmt::Result {
        let [major, minor, patch] = self.0;
        write!(formatter, "{major}.{minor}.{patch}")
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Release {
    pub version: Version,
    pub name: String,
    pub notes: String,
    pub published_at: Option<String>,
    pub page: String,
    /// Missing until both the installer and its checksum are uploaded.
    pub installer: Option<Installer>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Installer {
    pub name: String,
    pub url: String,
    pub size: u64,
    pub checksum_url: String,
}

pub fn installer_name(version: Version, platform: Platform) -> String {
    let ending = match platform {
        Platform::Windows => "Setup.exe",
        Platform::Mac => "universal.dmg",
    };
    format!("Viet-Latex-Studio-{version}-{ending}")
}

/// The release, if it is newer than `current`.
pub fn select(release: &Value, current: Version, platform: Platform) -> Option<Release> {
    if is_truthy(&release["draft"]) || is_truthy(&release["prerelease"]) {
        return None;
    }
    let tag = release["tag_name"].as_str()?;
    let version = Version::parse(tag).filter(|version| *version > current)?;
    let asset = |name: &str| {
        let assets = release["assets"].as_array()?;
        assets.iter().find_map(|asset| {
            let url = asset["browser_download_url"].as_str()?;
            (asset["name"] == name && is_download_url(url)).then_some((asset, url))
        })
    };
    let name = installer_name(version, platform);
    let installer = asset(&name).zip(asset(&format!("{name}.sha256"))).and_then(
        |((asset, url), (_, checksum_url))| {
            let size = asset["size"].as_u64()?;
            (1..=MAX_INSTALLER).contains(&size).then(|| Installer {
                name: name.clone(),
                url: url.into(),
                size,
                checksum_url: checksum_url.into(),
            })
        },
    );
    let title = trim(release["name"].as_str().unwrap_or_default());
    Some(Release {
        version,
        name: if title.is_empty() {
            format!("Viet Latex Studio {version}")
        } else {
            start(title, 200).into()
        },
        notes: start(release["body"].as_str().unwrap_or_default(), 4000).into(),
        published_at: release["published_at"].as_str().map(Into::into),
        // Only digits, dots and a `v` are left after the spaces.
        page: format!("https://github.com/{REPOSITORY}/releases/tag/{}", trim(tag)),
        installer,
    })
}

/// Whether this is a file of one of the app's own releases.
pub fn is_download_url(url: &str) -> bool {
    Url::parse(url).is_ok_and(|url| {
        url.scheme() == "https"
            && url.host_str() == Some("github.com")
            && url
                .path()
                .starts_with(&format!("/{REPOSITORY}/releases/download/"))
    })
}

/// The SHA-256 of a file, in lower case, from the output of `shasum`.
pub fn checksum(text: &str, file: &str) -> Result<String> {
    let line = |line: &str| {
        let (hash, rest) = trim(line).split_at_checked(64)?;
        let name = rest.trim_start_matches(is_space);
        let is_hash = hash.bytes().all(|byte| byte.is_ascii_hexdigit());
        let is_name = name.len() < rest.len() && name.strip_prefix('*').unwrap_or(name) == file;
        (is_hash && is_name).then(|| hash.to_ascii_lowercase())
    };
    text.split('\n')
        .find_map(line)
        .ok_or_else(|| format!("Tệp checksum không có dòng cho {file}."))
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn version(text: &str) -> Version {
        Version::parse(text).unwrap()
    }

    #[test]
    fn versions_have_three_numbers() {
        for (text, expected) in [
            ("1.2.3", "1.2.3"),
            (" v0.10.0\n", "0.10.0"),
            ("01.2.999999", "1.2.999999"),
        ] {
            assert_eq!(version(text).to_string(), expected);
        }
        for text in [
            "",
            "1.2",
            "1.2.3.4",
            "1.2.3-beta",
            "vv1.2.3",
            "V1.2.3",
            "1..3",
            "+1.2.3",
            "1234567.0.0",
            "١.2.3",
        ] {
            assert_eq!(Version::parse(text), None, "{text}");
        }
        assert!(version("0.10.0") > version("0.9.9"));
        assert!(version("1.0.0") > version("0.99.99"));
    }

    fn release(tag: &str) -> Value {
        let base = format!("https://github.com/{REPOSITORY}/releases/download/{tag}");
        let asset = |name: &str| json!({"name": name, "size": 5, "browser_download_url": format!("{base}/{name}")});
        let names = [Platform::Windows, Platform::Mac]
            .map(|platform| installer_name(version(tag), platform));
        let assets: Vec<Value> = names
            .iter()
            .flat_map(|name| [asset(name), asset(&format!("{name}.sha256"))])
            .collect();
        json!({"tag_name": tag, "name": " Bản mới ", "body": "ghi chú", "published_at": "2026-12-26T00:00:00Z", "assets": assets})
    }

    #[test]
    fn selects_only_a_newer_release() {
        let current = version("0.10.0");
        let found = select(&release("v0.10.1"), current, Platform::Windows).unwrap();
        assert_eq!(found.name, "Bản mới");
        assert!(found.page.ends_with("/releases/tag/v0.10.1"));
        assert_eq!(
            found.installer.unwrap().name,
            "Viet-Latex-Studio-0.10.1-Setup.exe"
        );
        let mac = select(&release("v0.10.1"), current, Platform::Mac).unwrap();
        assert_eq!(
            mac.installer.unwrap().name,
            "Viet-Latex-Studio-0.10.1-universal.dmg"
        );
        for tag in ["v0.10.0", "v0.9.12"] {
            assert_eq!(select(&release(tag), current, Platform::Mac), None);
        }
        for (field, value) in [
            ("draft", json!(true)),
            ("prerelease", json!(true)),
            ("tag_name", json!("v1.0.0-beta")),
            ("tag_name", json!(null)),
        ] {
            let mut release = release("v0.10.1");
            release[field] = value;
            assert_eq!(select(&release, current, Platform::Mac), None, "{field}");
        }
        for odd in [json!(null), json!([]), json!("v9.9.9"), json!(404)] {
            assert_eq!(select(&odd, current, Platform::Mac), None);
        }
    }

    #[test]
    fn an_incomplete_release_has_no_installer() {
        let installer = |change: &dyn Fn(&mut Value)| {
            let mut release = release("v0.10.1");
            change(&mut release);
            select(&release, version("0.10.0"), Platform::Windows)
                .unwrap()
                .installer
        };
        assert!(installer(&|_| {}).is_some());
        assert!(
            installer(&|release| release["assets"][0]["size"] = json!(MAX_INSTALLER)).is_some()
        );
        for size in [
            json!(0),
            json!(-1),
            json!("5"),
            json!(1.5),
            json!(null),
            json!(MAX_INSTALLER + 1),
        ] {
            assert_eq!(
                installer(&|release| release["assets"][0]["size"] = size.clone()),
                None
            );
        }
        for asset in [0, 1] {
            assert_eq!(
                installer(&|release| release["assets"][asset]["name"] = json!("x")),
                None
            );
            let elsewhere = json!("https://example.com/setup.exe");
            assert_eq!(
                installer(
                    &|release| release["assets"][asset]["browser_download_url"] = elsewhere.clone()
                ),
                None
            );
        }
        assert_eq!(installer(&|release| release["assets"] = json!({})), None);
    }

    #[test]
    fn downloads_come_only_from_the_releases() {
        let path = format!("/{REPOSITORY}/releases/download/v1/a.exe");
        assert!(is_download_url(&format!("https://github.com{path}")));
        for url in [
            format!("http://github.com{path}"),
            format!("https://github.com.example.com{path}"),
            format!("https://example.com{path}"),
            format!("https://github.com@example.com{path}"),
            format!("https://github.com/{REPOSITORY}/releases/download/../../../../other/a.exe"),
            format!("https://github.com/{REPOSITORY}/archive/a.zip"),
            "file:///c:/a.exe".into(),
            String::new(),
        ] {
            assert!(!is_download_url(&url), "{url}");
        }
    }

    #[test]
    fn finds_the_checksum_of_a_file() {
        let hash = "0123456789ABCDEF".repeat(4);
        for text in [
            format!("{hash}  a.exe"),
            format!("{hash} *a.exe\r\n"),
            format!("x\n\n {hash}\ta.exe \n"),
        ] {
            assert_eq!(checksum(&text, "a.exe"), Ok(hash.to_lowercase()), "{text}");
        }
        for text in [
            String::new(),
            format!("{hash}a.exe"),
            format!("{hash}  b.exe"),
            format!("{hash}  a.exe.old"),
            format!("{}  a.exe", &hash[1..]),
            format!("{}g  a.exe", &hash[1..]),
            "ệ".repeat(40),
        ] {
            assert!(checksum(&text, "a.exe").is_err(), "{text}");
        }
    }
}
