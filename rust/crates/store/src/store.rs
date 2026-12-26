//! Opens the database and answers what the app asks most often.

use std::io::Write;
use std::path::Path;
use std::time::Duration;

use rusqlite::{Connection, OpenFlags, OptionalExtension};

use crate::blob::{self, Hash};
use crate::edits;
use crate::error::{Result, StoreError};
use crate::json::{self, decompress};

/// "VLS1" in the file header, so another program's database is never touched.
const APPLICATION_ID: i64 = 0x564C_5331;
const MIGRATIONS: [&str; 1] = [include_str!("../migrations/0001_initial.sql")];

pub struct Store {
    pub(crate) db: Connection,
}

#[derive(Debug, PartialEq, Eq)]
pub struct DocumentRow {
    pub id: String,
    pub folder_id: String,
    pub title: String,
    pub revision: i64,
    pub updated_at: i64,
}

impl Store {
    /// Opens the file, creating or upgrading it when needed.
    pub fn open(path: &Path) -> Result<Self> {
        let flags = OpenFlags::SQLITE_OPEN_READ_WRITE
            | OpenFlags::SQLITE_OPEN_CREATE
            | OpenFlags::SQLITE_OPEN_NO_MUTEX;
        Self::prepare(Connection::open_with_flags(path, flags)?)
    }

    #[cfg(test)]
    pub(crate) fn in_memory() -> Self {
        Self::prepare(Connection::open_in_memory().unwrap()).unwrap()
    }

    fn prepare(mut db: Connection) -> Result<Self> {
        db.busy_timeout(Duration::from_secs(5))?;
        // Before anything is read: the log then needs no memory shared through a
        // -shm file, which does not work on a network drive. It also keeps a
        // second program, or a second computer, away from the file.
        db.execute_batch("PRAGMA locking_mode = EXCLUSIVE;")?;
        let number = |name: &str| db.pragma_query_value(None, name, |row| row.get::<_, i64>(0));
        let version = number("user_version")?;
        let empty = version == 0 && number("schema_version")? == 0;
        if !empty && number("application_id")? != APPLICATION_ID {
            return Err(StoreError::Damaged("tệp không phải dữ liệu của app".into()));
        }
        if version as usize > MIGRATIONS.len() {
            return Err(StoreError::TooNew { found: version });
        }
        if empty {
            // SQLite ignores these two, silently, once the first page exists.
            db.execute_batch("PRAGMA page_size = 8192; PRAGMA auto_vacuum = INCREMENTAL;")?;
        }
        // A cache of 256 KiB instead of 2 MiB measured just as fast here: every
        // query is short, and the system already caches the file. The log is
        // folded in every 2 MiB.
        db.execute_batch(
            "PRAGMA journal_mode = WAL;
             PRAGMA synchronous = FULL;
             PRAGMA fullfsync = ON;
             PRAGMA checkpoint_fullfsync = ON;
             PRAGMA cache_size = -256;
             PRAGMA wal_autocheckpoint = 256;
             PRAGMA journal_size_limit = 4194304;",
        )?;
        for (index, sql) in MIGRATIONS.iter().enumerate().skip(version as usize) {
            db.pragma_update(None, "foreign_keys", false)?;
            let step = db.transaction()?;
            step.execute_batch(sql)?;
            step.pragma_update(None, "application_id", APPLICATION_ID)?;
            step.pragma_update(None, "user_version", index as i64 + 1)?;
            step.commit()?;
        }
        db.pragma_update(None, "foreign_keys", true)?;
        Ok(Self { db })
    }

    /// Reads the whole file: every page, index, and link between tables. A name
    /// in the definition of a table can be damaged while its page is whole, and
    /// then every query fails, so the definitions are compared with new ones.
    pub fn check(&self) -> Result<()> {
        let new = Self::prepare(Connection::open_in_memory()?)?;
        if definitions(&self.db)? != definitions(&new.db)? {
            return Err(StoreError::Damaged("định nghĩa bảng bị đổi".into()));
        }
        let answer: String = self
            .db
            .query_row("PRAGMA integrity_check(1)", [], |row| row.get(0))?;
        if answer != "ok" {
            return Err(StoreError::Damaged(answer));
        }
        if self.db.prepare("PRAGMA foreign_key_check")?.exists([])? {
            return Err(StoreError::Damaged(
                "liên kết giữa các bảng bị thiếu".into(),
            ));
        }
        Ok(())
    }

    /// Like `check`, and makes the indexes again if that is all that is wrong:
    /// they hold nothing that the tables do not.
    pub(crate) fn repair(&self) -> Result<()> {
        match self.check() {
            Err(StoreError::Damaged(what)) => {
                let again = self.db.execute_batch("REINDEX;");
                again.map_err(|_| StoreError::Damaged(what))?;
                self.check()
            }
            result => result,
        }
    }

    /// Gives cached pages back to the system, for when the app is idle.
    pub fn release_memory(&self) -> Result<()> {
        self.db.flush_prepared_statement_cache();
        Ok(self.db.execute_batch("PRAGMA shrink_memory;")?)
    }

    /// Writes a complete, compact copy to `path`, where no file may be yet.
    pub(crate) fn copy_to(&self, path: &Path) -> Result<()> {
        let name = path
            .to_str()
            .ok_or_else(|| StoreError::Mismatch("đường dẫn không phải Unicode".into()))?;
        self.db.execute("VACUUM INTO ?1", [name])?;
        quick_check(&Connection::open_with_flags(
            path,
            OpenFlags::SQLITE_OPEN_READ_ONLY,
        )?)?;
        Ok(std::fs::File::options()
            .write(true)
            .open(path)?
            .sync_all()?)
    }

    /// Folds the log into the file, so that one file holds everything.
    pub fn close(mut self) -> Result<()> {
        edits::merge_all(&mut self.db)?;
        self.db
            .execute_batch("PRAGMA optimize; PRAGMA wal_checkpoint(TRUNCATE);")?;
        self.db.close().map_err(|(_, error)| error.into())
    }

    /// The colour theme as saved, and the id of every document.
    pub fn overview(&self) -> Result<(Option<String>, Vec<String>)> {
        let theme: Option<String> = self
            .db
            .query_row(
                "SELECT value FROM setting WHERE key = 'workspace.theme'",
                [],
                |row| row.get(0),
            )
            .optional()?;
        let documents = self
            .db
            .prepare_cached("SELECT id FROM document")?
            .query_map([], |row| row.get(0))?
            .collect::<std::result::Result<_, _>>()?;
        Ok((theme.and_then(|raw| json::text(&raw)), documents))
    }

    pub fn documents(&self) -> Result<Vec<DocumentRow>> {
        let mut query = self.db.prepare_cached(sql::DOCUMENTS)?;
        let rows = query.query_map([], |row| {
            Ok(DocumentRow {
                id: row.get(0)?,
                folder_id: row.get(1)?,
                title: row.get(2)?,
                revision: row.get(3)?,
                updated_at: row.get(4)?,
            })
        })?;
        Ok(rows.collect::<std::result::Result<_, _>>()?)
    }

    /// The JSON of one part of a document: `body`, `source`, `settings` or `notes`.
    pub fn part(&self, document: &str, kind: &str) -> Result<Option<String>> {
        if kind == "body" {
            return edits::body(&self.db, document);
        }
        let content = self
            .db
            .prepare_cached(sql::PART)?
            .query_row([document, kind], |row| {
                Ok(decompress(row.get_ref(0)?.as_blob()?))
            })
            .optional()?;
        content.transpose()
    }

    /// Writes the bytes of one picture or file, a small piece at a time.
    pub fn copy_blob(&self, hash: Hash, output: &mut impl Write) -> Result<()> {
        blob::copy(&self.db, hash, output)
    }
}

fn quick_check(db: &Connection) -> Result<()> {
    let answer: String = db.query_row("PRAGMA quick_check(1)", [], |row| row.get(0))?;
    if answer == "ok" {
        Ok(())
    } else {
        Err(StoreError::Damaged(answer))
    }
}

fn definitions(db: &Connection) -> Result<Vec<String>> {
    let mut query = db.prepare(
        "SELECT sql FROM sqlite_schema WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY sql",
    )?;
    let rows = query.query_map([], |row| row.get(0))?;
    Ok(rows.collect::<std::result::Result<_, _>>()?)
}

pub(crate) mod sql {
    pub const DOCUMENTS: &str = "SELECT d.id, d.folder_id, d.title, d.revision, d.updated_at \
        FROM folder f CROSS JOIN document d ON d.folder_id = f.id ORDER BY f.position, f.id, d.position";
    pub const PART: &str = "SELECT content FROM part WHERE document_id = ?1 AND kind = ?2";
    pub const EDITS: &str = "SELECT patch FROM edit WHERE document_id = ?1 ORDER BY revision";
    pub const HISTORY: &str = "SELECT v.id, v.title, v.updated_at, max(s.created_at) \
        FROM version v JOIN snapshot_version sv ON sv.version_id = v.id JOIN snapshot s ON s.id = sv.snapshot_id \
        WHERE v.document_id = ?1 GROUP BY v.id ORDER BY 4 DESC";
    pub const SNAPSHOTS: &str =
        "SELECT id, created_at, pinned, label FROM snapshot ORDER BY created_at DESC";
    pub const SNAPSHOTS_OF_DOCUMENT: &str = "SELECT sv.snapshot_id, v.id FROM version v \
        JOIN snapshot_version sv ON sv.version_id = v.id WHERE v.document_id = ?1";
    pub const VERSION: &str = "SELECT content FROM version WHERE id = ?1";
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_new_file_gets_every_setting() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("dữ liệu.db");
        Store::open(&path).unwrap().close().unwrap();
        let store = Store::open(&path).unwrap();
        let read = |name: &str| {
            store
                .db
                .pragma_query_value(None, name, |row| row.get::<_, rusqlite::types::Value>(0))
                .unwrap()
        };
        assert_eq!(read("journal_mode"), "wal".to_string().into());
        for (name, value) in [
            ("page_size", 8192),
            ("auto_vacuum", 2),
            ("synchronous", 2),
            ("foreign_keys", 1),
            ("fullfsync", 1),
            ("user_version", MIGRATIONS.len() as i64),
        ] {
            assert_eq!(read(name), value.into(), "{name}");
        }
        // Older versions can damage a file in WAL mode.
        assert!(rusqlite::version_number() >= 3_051_003);
        store.check().unwrap();
    }

    #[test]
    fn one_program_at_a_time_and_no_shared_memory() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("studio.db");
        let store = Store::open(&path).unwrap();
        assert!(!folder.path().join("studio.db-shm").exists());
        let second = Connection::open(&path).unwrap();
        let answer = second.query_row("SELECT count(*) FROM document", [], |row| {
            row.get::<_, i64>(0)
        });
        assert!(matches!(
            StoreError::from(answer.unwrap_err()),
            StoreError::Locked(_)
        ));
        store.close().unwrap();
        Store::open(&path).unwrap();
    }

    #[test]
    fn files_of_others_are_refused_untouched() {
        let folder = tempfile::tempdir().unwrap();
        let foreign = folder.path().join("khác.db");
        let db = Connection::open(&foreign).unwrap();
        db.execute_batch("CREATE TABLE note(text)").unwrap();
        drop(db);
        let before = std::fs::read(&foreign).unwrap();
        assert!(matches!(Store::open(&foreign), Err(StoreError::Damaged(_))));
        assert_eq!(std::fs::read(&foreign).unwrap(), before);

        let text = folder.path().join("văn bản.db");
        std::fs::write(&text, "đây không phải cơ sở dữ liệu".repeat(100)).unwrap();
        assert!(matches!(Store::open(&text), Err(StoreError::Damaged(_))));

        let newer = folder.path().join("mới.db");
        let store = Store::open(&newer).unwrap();
        store.db.pragma_update(None, "user_version", 99).unwrap();
        drop(store);
        assert!(matches!(
            Store::open(&newer),
            Err(StoreError::TooNew { found: 99 })
        ));
    }

    /// No query of the app may read a table from end to end.
    #[test]
    fn every_query_uses_an_index() {
        let store = Store::in_memory();
        for query in [
            sql::PART,
            sql::EDITS,
            sql::HISTORY,
            sql::VERSION,
            sql::SNAPSHOTS,
            sql::SNAPSHOTS_OF_DOCUMENT,
        ] {
            let mut plan = store
                .db
                .prepare(&format!("EXPLAIN QUERY PLAN {query}"))
                .unwrap();
            let unbound = vec![rusqlite::types::Null; plan.parameter_count()];
            let steps: Vec<String> = plan
                .query_map(rusqlite::params_from_iter(unbound), |row| row.get(3))
                .unwrap()
                .map(std::result::Result::unwrap)
                .collect();
            for step in steps {
                assert!(
                    !step.starts_with("SCAN") || step.contains("USING COVERING INDEX"),
                    "{query}\n{step}"
                );
            }
        }
    }

    #[test]
    fn a_full_disk_keeps_what_was_saved_and_saving_goes_on_after_it() {
        let folder = tempfile::tempdir().unwrap();
        let mut store = Store::open(&folder.path().join("studio.db")).unwrap();
        let pages = |store: &Store, limit: i64| {
            store
                .db
                .query_row(&format!("PRAGMA max_page_count = {limit}"), [], |_| Ok(()))
                .unwrap();
            store
                .db
                .query_row("PRAGMA page_count", [], |row| row.get::<_, i64>(0))
                .unwrap()
        };
        let text = |store: &Store| {
            let mut text = Vec::new();
            store.export_workspace(&mut text).unwrap();
            text
        };
        // Text and a file that do not compress, so each takes many pages.
        let noise = |seed: u64| -> String {
            let mut state = seed;
            (0..4000)
                .map(|_| {
                    state = state
                        .wrapping_mul(6_364_136_223_846_793_005)
                        .wrapping_add(1);
                    format!("{:08x}", state >> 32)
                })
                .collect()
        };
        let workspace = |seed: u64| {
            format!(
                r#"{{"savedAt":"2026-12-26T01:00:00.000Z","version":1,"projects":[{{"id":"p","name":"P","tasks":[{{"id":"a","title":"a","document":{{"type":"doc","content":[{{"type":"paragraph","text":"{}"}}]}},"sourceDraft":"","assets":[{{"filename":"f.bin","data":"{}"}}],"updatedAt":5}}]}}]}}"#,
                noise(seed),
                noise(seed + 100),
            )
        };
        store.save(workspace(1).as_bytes(), true, 1).unwrap();
        let before = text(&store);
        let used = pages(&store, 1);
        let mut refused = 0;
        for limit in used.. {
            pages(&store, limit);
            match store.save(workspace(2).as_bytes(), true, 2) {
                Ok(_) => break,
                Err(error) => assert!(matches!(error, StoreError::DiskFull), "{error}"),
            }
            assert_eq!(text(&store), before, "at {limit} pages");
            refused += 1;
        }
        assert!(refused > 5, "{refused}");
        let after = String::from_utf8(text(&store)).unwrap();
        assert!(after.contains(&noise(2)) && after.contains(&noise(102)));
    }
}
