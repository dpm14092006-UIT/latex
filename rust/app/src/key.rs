//! Keeps the Gemini key so that only this user of this computer can read it.

use crate::Result;

/// What to write in the settings for `key`.
#[cfg(windows)]
pub fn protect(key: &str) -> Result<String> {
    use base64::prelude::{BASE64_STANDARD, Engine as _};
    Ok(BASE64_STANDARD.encode(system::convert(key.as_bytes(), true)?))
}

#[cfg(windows)]
pub fn reveal(kept: &str) -> Option<String> {
    use base64::prelude::{BASE64_STANDARD, Engine as _};
    let kept = BASE64_STANDARD.decode(kept).ok()?;
    String::from_utf8(system::convert(&kept, false).ok()?).ok()
}

#[cfg(windows)]
pub fn forget() {}

#[cfg(windows)]
mod system {
    use std::ptr::{null, null_mut};

    use windows_sys::Win32::Foundation::LocalFree;
    use windows_sys::Win32::Security::Cryptography::{
        CRYPT_INTEGER_BLOB, CRYPTPROTECT_UI_FORBIDDEN, CryptProtectData, CryptUnprotectData,
    };

    use crate::Result;

    pub fn convert(bytes: &[u8], protect: bool) -> Result<Vec<u8>> {
        let input = CRYPT_INTEGER_BLOB {
            cbData: bytes.len() as u32,
            pbData: bytes.as_ptr().cast_mut(),
        };
        let mut output = CRYPT_INTEGER_BLOB {
            cbData: 0,
            pbData: null_mut(),
        };
        let quiet = CRYPTPROTECT_UI_FORBIDDEN;
        // SAFETY: `input` is only read, and `output` is filled on success.
        let is_done = unsafe {
            if protect {
                CryptProtectData(&input, null(), null(), null(), null(), quiet, &mut output)
            } else {
                CryptUnprotectData(
                    &input,
                    null_mut(),
                    null(),
                    null(),
                    null(),
                    quiet,
                    &mut output,
                )
            }
        };
        if is_done == 0 {
            return Err(
                "Hệ điều hành không cung cấp kho mã hóa; không thể lưu key an toàn.".into(),
            );
        }
        // SAFETY: Windows gives this memory, of this size, to be freed here.
        unsafe {
            let result = std::slice::from_raw_parts(output.pbData, output.cbData as usize).to_vec();
            LocalFree(output.pbData.cast());
            Ok(result)
        }
    }
}

#[cfg(target_os = "macos")]
const ENTRY: (&str, &str) = ("vn.vietlatex.studio", "gemini");

#[cfg(target_os = "macos")]
pub fn protect(key: &str) -> Result<String> {
    security_framework::passwords::set_generic_password(ENTRY.0, ENTRY.1, key.as_bytes())
        .map_err(|error| format!("Không lưu được key vào Keychain: {error}"))?;
    Ok("keychain".into())
}

#[cfg(target_os = "macos")]
pub fn reveal(_: &str) -> Option<String> {
    let key = security_framework::passwords::get_generic_password(ENTRY.0, ENTRY.1).ok()?;
    String::from_utf8(key).ok()
}

#[cfg(target_os = "macos")]
pub fn forget() {
    let _ = security_framework::passwords::delete_generic_password(ENTRY.0, ENTRY.1);
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;

    #[test]
    fn a_kept_key_is_unreadable_but_comes_back() {
        let kept = protect("a-secret-key-of-24-bytes").unwrap();
        assert!(!kept.contains("secret"));
        assert_eq!(reveal(&kept).unwrap(), "a-secret-key-of-24-bytes");
        assert_eq!(reveal("AAAA"), None);
        assert_eq!(reveal("?"), None);
    }
}
