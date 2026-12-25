//! Keeps the workspace, its pictures and its history in one SQLite file.

mod blob;
mod error;
mod export;
mod history;
mod import;
mod json;
mod light;
mod live;
mod profile;
mod rows;
mod save;
mod service;
mod store;

pub use blob::{FileInfo, Hash};
pub use error::{Result, StoreError};
pub use history::{HistoryEntry, SnapshotEntry};
pub use import::Imported;
pub use live::{Event, open_folder};
pub use profile::{
    BackupReport, DATABASE_NAME, ProfileReport, Source, import_backups, import_profile,
};
pub use service::serve;
pub use store::{DocumentRow, Store};
