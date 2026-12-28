//! Opens pages and files with the programs the user has for them.

use std::ffi::OsStr;
use std::path::Path;

use url::Url;

use crate::Result;

const TOPICS: [(&str, &str); 3] = [
    (
        "tex",
        if cfg!(windows) {
            "https://miktex.org/download"
        } else {
            "https://www.tug.org/mactex/"
        },
    ),
    ("word", "https://pandoc.org/installing.html"),
    ("gemini", "https://aistudio.google.com/app/apikey"),
];

pub fn help(topic: &str) -> Result<()> {
    let page = TOPICS.iter().find(|(name, _)| *name == topic);
    page.map_or(
        Err("Trang trợ giúp không hợp lệ.".into()),
        |(_, page)| page_in_browser(page),
    )
}

/// The address, if it is one a browser or a mail program opens.
fn safe(address: &str) -> Option<Url> {
    let url = Url::parse(address).ok()?;
    match url.scheme() {
        "http" | "https" => url.has_host().then_some(url),
        "mailto" => Some(url),
        _ => None,
    }
}

pub fn page_in_browser(address: &str) -> Result<()> {
    let url = safe(address).ok_or("Liên kết không hợp lệ.")?;
    open(url.as_str().as_ref())
}

pub fn file(path: &Path) -> Result<()> {
    open(path.as_os_str())
}

#[cfg(windows)]
fn open(target: &OsStr) -> Result<()> {
    use std::os::windows::ffi::OsStrExt;
    use std::ptr::{null, null_mut};
    use windows_sys::Win32::UI::Shell::ShellExecuteW;
    use windows_sys::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

    let target: Vec<u16> = target.encode_wide().chain([0]).collect();
    // SAFETY: `target` ends with a zero, and the call keeps no pointer.
    let result = unsafe {
        ShellExecuteW(
            null_mut(),
            null(),
            target.as_ptr(),
            null(),
            null(),
            SW_SHOWNORMAL,
        )
    };
    if result as usize > 32 {
        Ok(())
    } else {
        Err(format!("Windows không mở được (mã {}).", result as usize))
    }
}

#[cfg(not(windows))]
fn open(target: &OsStr) -> Result<()> {
    let status = std::process::Command::new("/usr/bin/open")
        .arg(target)
        .status();
    match status {
        Ok(status) if status.success() => Ok(()),
        Ok(status) => Err(format!("Không mở được ({status}).")),
        Err(error) => Err(format!("Không mở được: {error}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_web_and_mail_addresses_leave_the_app() {
        for address in ["https://doi.org/10.1/x", "http://a.b", "mailto:a@b.vn"] {
            assert!(safe(address).is_some(), "{address}");
        }
        for address in [
            "file:///C:/Windows/notepad.exe",
            "javascript:alert(1)",
            "ms-settings:",
            "calc.exe",
            "",
        ] {
            assert!(safe(address).is_none(), "{address}");
        }
    }
}
