use std::{fmt, io};

use rusqlite::ErrorCode;

pub type Result<T> = std::result::Result<T, StoreError>;

/// Split by what the app must do next: wait, tell the user, or recover.
#[derive(Debug)]
pub enum StoreError {
    /// Another program holds the file. Its content is not in doubt.
    Locked(String),
    DiskFull,
    /// The content cannot be read as what it should be.
    Damaged(String),
    /// Written by a newer version of the app.
    TooNew {
        found: i64,
    },
    /// What was stored does not read back as what was given.
    Mismatch(String),
    /// A save named something the store does not have. Sending everything helps.
    Incomplete(String),
    Database(rusqlite::Error),
    Io(io::Error),
}

impl fmt::Display for StoreError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Locked(what) => write!(formatter, "Tệp đang bị phần mềm khác giữ: {what}"),
            Self::DiskFull => formatter.write_str("Ổ đĩa đã đầy."),
            Self::Damaged(what) => write!(formatter, "Dữ liệu bị hỏng: {what}"),
            Self::TooNew { found } => write!(
                formatter,
                "Dữ liệu do bản app mới hơn tạo (phiên bản {found}). Hãy cập nhật app."
            ),
            Self::Mismatch(what) => write!(formatter, "Dữ liệu đọc lại không khớp: {what}"),
            Self::Incomplete(what) => {
                write!(formatter, "Lần lưu nhắc tới thứ chưa có trong kho: {what}")
            }
            Self::Database(error) => write!(formatter, "Lỗi cơ sở dữ liệu: {error}"),
            Self::Io(error) => write!(formatter, "Lỗi đọc ghi tệp: {error}"),
        }
    }
}

impl std::error::Error for StoreError {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            Self::Database(error) => Some(error),
            Self::Io(error) => Some(error),
            _ => None,
        }
    }
}

impl From<rusqlite::Error> for StoreError {
    fn from(error: rusqlite::Error) -> Self {
        match error.sqlite_error_code() {
            Some(ErrorCode::DatabaseBusy | ErrorCode::DatabaseLocked) => {
                Self::Locked(error.to_string())
            }
            Some(ErrorCode::DiskFull) => Self::DiskFull,
            Some(ErrorCode::DatabaseCorrupt | ErrorCode::NotADatabase) => {
                Self::Damaged(error.to_string())
            }
            // Only text that is valid was ever written.
            None if matches!(
                error,
                rusqlite::Error::Utf8Error(..) | rusqlite::Error::FromSqlConversionFailure(..)
            ) =>
            {
                Self::Damaged(error.to_string())
            }
            _ => Self::Database(error),
        }
    }
}

impl From<io::Error> for StoreError {
    fn from(error: io::Error) -> Self {
        use io::ErrorKind::{PermissionDenied, ResourceBusy, StorageFull, WouldBlock};
        // Windows: 32 and 33 are "in use by another process" and "locked".
        let held = cfg!(windows) && matches!(error.raw_os_error(), Some(32 | 33));
        match error.kind() {
            StorageFull => Self::DiskFull,
            PermissionDenied | ResourceBusy | WouldBlock => Self::Locked(error.to_string()),
            _ if held => Self::Locked(error.to_string()),
            _ => Self::Io(error),
        }
    }
}

impl From<serde_json::Error> for StoreError {
    fn from(error: serde_json::Error) -> Self {
        if error.is_io() {
            Self::Io(error.into())
        } else {
            Self::Damaged(error.to_string())
        }
    }
}
