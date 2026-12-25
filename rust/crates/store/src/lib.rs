//! Keeps the workspace, its pictures and its history in one SQLite file.
//! The app does not use this crate yet; it can already read every older file.

mod blob;
mod error;
mod export;
mod history;
mod import;
mod json;
mod light;
mod profile;
mod store;

pub use blob::Hash;
pub use error::{Result, StoreError};
pub use history::{HistoryEntry, SnapshotEntry};
pub use import::Imported;
pub use profile::{
    BackupReport, DATABASE_NAME, ProfileReport, Source, import_backups, import_profile,
};
pub use store::{DocumentRow, Store};
