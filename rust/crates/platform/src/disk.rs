//! How much room a disk has.

use std::io;
use std::path::Path;

/// The bytes this user may still write on the disk of an existing folder.
#[cfg(windows)]
pub fn free(folder: &Path) -> io::Result<u64> {
    use std::os::windows::ffi::OsStrExt;

    use windows_sys::Win32::Storage::FileSystem::GetDiskFreeSpaceExW;

    let folder: Vec<u16> = folder.as_os_str().encode_wide().chain([0]).collect();
    let mut free = 0;
    // SAFETY: the path ends with a zero, and the two other results may be
    // left out.
    let is_known = unsafe {
        GetDiskFreeSpaceExW(
            folder.as_ptr(),
            &mut free,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
        )
    };
    if is_known == 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(free)
}

/// The bytes this user may still write on the disk of an existing folder.
#[cfg(unix)]
pub fn free(folder: &Path) -> io::Result<u64> {
    use std::ffi::CString;
    use std::os::unix::ffi::OsStrExt;

    let folder = CString::new(folder.as_os_str().as_bytes())?;
    // SAFETY: all zeros are valid for this plain structure.
    let mut disk: libc::statvfs = unsafe { std::mem::zeroed() };
    // SAFETY: the path ends with a zero, and `disk` outlives the call.
    if unsafe { libc::statvfs(folder.as_ptr(), &mut disk) } != 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(u64::from(disk.f_bavail) * disk.f_frsize as u64)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn knows_the_room_of_a_folder() {
        let folder = tempfile::tempdir().unwrap();
        assert!(free(folder.path()).unwrap() > 0);
        assert!(free(&folder.path().join("missing")).is_err());
    }
}
