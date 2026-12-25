//! The date on the user's clock.

/// Today as `2026-12-26`, in the local time zone.
pub fn today() -> String {
    let (year, month, day) = system::today();
    format!("{year:04}-{month:02}-{day:02}")
}

#[cfg(windows)]
mod system {
    use windows_sys::Win32::Foundation::SYSTEMTIME;
    use windows_sys::Win32::System::SystemInformation::GetLocalTime;

    pub fn today() -> (i32, i32, i32) {
        let mut now = SYSTEMTIME::default();
        // SAFETY: the structure is writable.
        unsafe { GetLocalTime(&raw mut now) };
        (now.wYear.into(), now.wMonth.into(), now.wDay.into())
    }
}

#[cfg(unix)]
mod system {
    pub fn today() -> (i32, i32, i32) {
        // SAFETY: a null argument asks only for the result, and an all-zero
        // `tm` is valid and writable.
        let now = unsafe {
            let seconds = libc::time(std::ptr::null_mut());
            let mut now: libc::tm = std::mem::zeroed();
            libc::localtime_r(&raw const seconds, &raw mut now);
            now
        };
        (now.tm_year + 1900, now.tm_mon + 1, now.tm_mday)
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn looks_like_a_date() {
        let today = super::today();
        let parts: Vec<u32> = today.split('-').map(|part| part.parse().unwrap()).collect();
        assert_eq!(today.len(), 10);
        assert!((2026..2200).contains(&parts[0]), "{today}");
        assert!((1..=12).contains(&parts[1]) && (1..=31).contains(&parts[2]));
    }
}
