//! How much memory is free, which decides how many compilers may run.

/// Bytes programs can still use, or `None` when that cannot be told.
pub async fn available() -> Option<u64> {
    system::available().await
}

#[cfg(windows)]
mod system {
    use windows_sys::Win32::System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX};

    pub async fn available() -> Option<u64> {
        let mut status = MEMORYSTATUSEX {
            dwLength: size_of::<MEMORYSTATUSEX>() as u32,
            ..Default::default()
        };
        // SAFETY: the structure is writable and names its own size.
        let known = unsafe { GlobalMemoryStatusEx(&raw mut status) } != 0;
        known.then_some(status.ullAvailPhys)
    }
}

#[cfg(target_os = "macos")]
mod system {
    use std::ffi::OsStr;
    use std::time::Duration;

    use crate::process;

    pub async fn available() -> Option<u64> {
        let output = process::run(
            std::future::pending(),
            OsStr::new("/usr/bin/vm_stat"),
            &[],
            None,
            &[],
            Duration::from_secs(1),
            process::OUTPUT_LIMIT,
        );
        super::parse_vm_stat(&String::from_utf8_lossy(&output.await.ok()?))
    }
}

#[cfg(target_os = "linux")]
mod system {
    pub async fn available() -> Option<u64> {
        super::parse_meminfo(&std::fs::read_to_string("/proc/meminfo").ok()?)
    }
}

#[cfg(any(target_os = "macos", test))]
fn parse_vm_stat(output: &str) -> Option<u64> {
    let (_, rest) = output.split_once("page size of ")?;
    let page: u64 = rest.split_whitespace().next()?.parse().ok()?;
    let pages = ["Pages free:", "Pages inactive:", "Pages speculative:"]
        .iter()
        .filter_map(|name| {
            let line = output.lines().find_map(|line| line.strip_prefix(name))?;
            line.trim().trim_end_matches('.').parse::<u64>().ok()
        })
        .reduce(u64::saturating_add)?;
    pages.checked_mul(page)
}

#[cfg(any(target_os = "linux", test))]
fn parse_meminfo(text: &str) -> Option<u64> {
    let line = text
        .lines()
        .find_map(|line| line.strip_prefix("MemAvailable:"))?;
    let kib: u64 = line.split_whitespace().next()?.parse().ok()?;
    kib.checked_mul(1024)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn this_machine_has_some_memory_left() {
        let bytes = available().await.unwrap();
        assert!((1 << 20..1 << 50).contains(&bytes), "{bytes}");
    }

    #[test]
    fn reads_vm_stat() {
        let output = |page: &str, free: &str| {
            format!(
                "Mach Virtual Memory Statistics: (page size of {page} bytes)\n\
                 Pages free:                 {free}\n\
                 Pages active:              500.\n\
                 Pages inactive:             20.\n\
                 Pages speculative:           3.\n\
                 Pages wired down:          999.\n"
            )
        };
        assert_eq!(parse_vm_stat(&output("4096", "10.")), Some(33 * 4096));
        assert_eq!(parse_vm_stat(&output("16384", "10.")), Some(33 * 16384));
        // A line that cannot be read counts as none, as in the Go version.
        assert_eq!(parse_vm_stat(&output("4096", "x")), Some(23 * 4096));
        assert_eq!(
            parse_vm_stat(&output("4096", "10.").replace("Pages free", "x")),
            Some(23 * 4096)
        );
        // Unknown must not look like "nothing left".
        assert_eq!(parse_vm_stat(""), None);
        assert_eq!(parse_vm_stat("invalid"), None);
        assert_eq!(parse_vm_stat("(page size of 4096 bytes)\n"), None);
        assert_eq!(parse_vm_stat(&output("big", "10.")), None);
        assert_eq!(
            parse_vm_stat(&output("4096", &format!("{}.", u64::MAX))),
            None
        );
    }

    #[test]
    fn reads_meminfo() {
        assert_eq!(
            parse_meminfo("MemFree: 1 kB\nMemAvailable:   2048 kB\n"),
            Some(2 << 20)
        );
        for text in [
            "",
            "MemFree: 1 kB\n",
            "MemAvailable:\n",
            "MemAvailable: x kB\n",
        ] {
            assert_eq!(parse_meminfo(text), None, "{text:?}");
        }
        assert_eq!(
            parse_meminfo(&format!("MemAvailable: {} kB", u64::MAX)),
            None
        );
    }
}
