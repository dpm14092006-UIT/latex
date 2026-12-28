//! Keeps the workspace, its pictures and its history in one SQLite file.

mod blob;
mod edits;
mod error;
mod export;
mod history;
mod import;
mod json;
mod light;
mod live;
mod profile;
mod retention;
mod rows;
mod salvage;
mod save;
mod service;
mod store;

pub use blob::{FileInfo, Hash};
pub use error::{Result, StoreError};
pub use history::{HistoryEntry, Reason, Snapshot, SnapshotEntry};
pub use import::Imported;
pub use live::{Event, copy_database, open_folder};
pub use profile::{
    BackupReport, DATABASE_NAME, ProfileReport, Source, import_backups, import_next_backup,
    import_profile, remove_backup_files,
};
pub use save::Saved;
pub use service::{Session, serve};
pub use store::{DocumentRow, Store};
