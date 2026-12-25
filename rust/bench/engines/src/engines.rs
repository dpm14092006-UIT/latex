//! The engines behind one interface. `ENGINE_CACHE_KIB` sets the cache of each.

use std::path::Path;

pub struct Row {
    pub table: usize,
    pub key: Vec<u8>,
    pub value: Vec<u8>,
}

pub trait Store {
    fn open(folder: &Path) -> Self;
    /// One transaction, on disk when this returns.
    fn write(&self, rows: Vec<Row>);
    fn get(&self, table: usize, key: &[u8]) -> Option<Vec<u8>>;
    fn scan(&self, table: usize, prefix: &[u8]) -> Vec<Vec<u8>>;
}

#[allow(dead_code)]
const TABLES: [&str; 5] = ["head", "body", "edit", "picture", "version"];

#[allow(dead_code)]
fn cache_kib() -> Option<usize> {
    std::env::var("ENGINE_CACHE_KIB").ok().map(|value| value.parse().unwrap())
}

/// The first key after every key with this prefix.
#[allow(dead_code)]
fn after(prefix: &[u8]) -> Vec<u8> {
    let mut end = prefix.to_vec();
    *end.last_mut().unwrap() += 1;
    end
}

/// Small rows live in the key's own tree; large ones in a rowid table.
#[cfg(any(feature = "sqlite", feature = "turso"))]
fn schema(without_rowid: bool) -> String {
    TABLES
        .iter()
        .map(|table| match *table {
            "head" | "edit" if without_rowid => format!("CREATE TABLE IF NOT EXISTS {table}(key BLOB PRIMARY KEY, value BLOB NOT NULL) WITHOUT ROWID;"),
            _ => format!("CREATE TABLE IF NOT EXISTS {table}(id INTEGER PRIMARY KEY, key BLOB NOT NULL UNIQUE, value BLOB NOT NULL);"),
        })
        .collect()
}

#[cfg(feature = "sqlite")]
mod chosen {
    use super::*;
    use rusqlite::{Connection, OptionalExtension};

    pub struct Engine(Connection);

    impl Store for Engine {
        fn open(folder: &Path) -> Self {
            let db = Connection::open(folder.join("bench.db")).unwrap();
            db.execute_batch("PRAGMA page_size=8192; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;").unwrap();
            if let Some(kib) = cache_kib() {
                db.execute_batch(&format!("PRAGMA cache_size=-{kib};")).unwrap();
            }
            db.execute_batch(&schema(true)).unwrap();
            Self(db)
        }
        fn write(&self, rows: Vec<Row>) {
            let transaction = self.0.unchecked_transaction().unwrap();
            for row in rows {
                let sql = format!("INSERT INTO {} (key,value) VALUES(?1,?2) ON CONFLICT(key) DO UPDATE SET value=excluded.value", TABLES[row.table]);
                transaction.prepare_cached(&sql).unwrap().execute((row.key, row.value)).unwrap();
            }
            transaction.commit().unwrap();
        }
        fn get(&self, table: usize, key: &[u8]) -> Option<Vec<u8>> {
            let sql = format!("SELECT value FROM {} WHERE key=?1", TABLES[table]);
            self.0.prepare_cached(&sql).unwrap().query_row([key], |row| row.get(0)).optional().unwrap()
        }
        fn scan(&self, table: usize, prefix: &[u8]) -> Vec<Vec<u8>> {
            let sql = format!("SELECT value FROM {} WHERE key>=?1 AND key<?2 ORDER BY key", TABLES[table]);
            let mut statement = self.0.prepare_cached(&sql).unwrap();
            let rows = statement.query_map([prefix, &after(prefix)], |row| row.get(0)).unwrap();
            rows.map(Result::unwrap).collect()
        }
    }
}

#[cfg(feature = "redb")]
mod chosen {
    use super::*;
    use redb::{Database, ReadableDatabase, ReadableTable, TableDefinition};

    pub struct Engine(Database);
    fn table(index: usize) -> TableDefinition<'static, &'static [u8], &'static [u8]> {
        TableDefinition::new(TABLES[index])
    }

    impl Store for Engine {
        fn open(folder: &Path) -> Self {
            let mut builder = Database::builder();
            if let Some(kib) = cache_kib() {
                builder.set_cache_size(kib * 1024);
            }
            let db = builder.create(folder.join("bench.redb")).unwrap();
            let transaction = db.begin_write().unwrap();
            for index in 0..TABLES.len() {
                transaction.open_table(table(index)).unwrap();
            }
            transaction.commit().unwrap();
            Self(db)
        }
        fn write(&self, rows: Vec<Row>) {
            let transaction = self.0.begin_write().unwrap();
            for row in rows {
                transaction.open_table(table(row.table)).unwrap().insert(row.key.as_slice(), row.value.as_slice()).unwrap();
            }
            transaction.commit().unwrap();
        }
        fn get(&self, index: usize, key: &[u8]) -> Option<Vec<u8>> {
            let opened = self.0.begin_read().unwrap().open_table(table(index)).unwrap();
            let found = opened.get(key).unwrap();
            found.map(|value| value.value().to_vec())
        }
        fn scan(&self, index: usize, prefix: &[u8]) -> Vec<Vec<u8>> {
            let opened = self.0.begin_read().unwrap().open_table(table(index)).unwrap();
            let end = after(prefix);
            opened.range(prefix..end.as_slice()).unwrap().map(|entry| entry.unwrap().1.value().to_vec()).collect()
        }
    }
}

#[cfg(feature = "fjall")]
mod chosen {
    use super::*;
    use fjall::{Database, Keyspace, KeyspaceCreateOptions, KvSeparationOptions, PersistMode};

    pub struct Engine(Database, Vec<Keyspace>);

    impl Store for Engine {
        fn open(folder: &Path) -> Self {
            let mut builder = Database::builder(folder.join("bench.fjall"));
            if let Some(kib) = cache_kib() {
                builder = builder.cache_size(kib as u64 * 1024).worker_threads(1).max_write_buffer_size(Some(4 << 20));
            }
            let db = builder.open().unwrap();
            let spaces = TABLES
                .iter()
                .enumerate()
                .map(|(index, name)| {
                    db.keyspace(name, || {
                        let options = KeyspaceCreateOptions::default();
                        let options = if cache_kib().is_some() { options.max_memtable_size(1 << 20) } else { options };
                        options.with_kv_separation((index == 3).then(KvSeparationOptions::default))
                    })
                    .unwrap()
                })
                .collect();
            Self(db, spaces)
        }
        fn write(&self, rows: Vec<Row>) {
            let mut batch = self.0.batch().durability(Some(PersistMode::SyncAll));
            for row in rows {
                batch.insert(&self.1[row.table], row.key, row.value);
            }
            batch.commit().unwrap();
        }
        fn get(&self, table: usize, key: &[u8]) -> Option<Vec<u8>> {
            self.1[table].get(key).unwrap().map(|value| value.to_vec())
        }
        fn scan(&self, table: usize, prefix: &[u8]) -> Vec<Vec<u8>> {
            self.1[table].prefix(prefix).map(|entry| entry.value().unwrap().to_vec()).collect()
        }
    }
}

#[cfg(feature = "lmdb")]
mod chosen {
    use super::*;
    use heed::types::Bytes;
    use heed::{CommitOrAbort, Database, Env, EnvOpenOptions};

    pub struct Engine(&'static Env, [Database<'static, Bytes, Bytes>; 5]);

    impl Store for Engine {
        fn open(folder: &Path) -> Self {
            // On Windows the file takes the whole map size at once.
            let env = unsafe { EnvOpenOptions::new().map_size(1 << 30).max_dbs(8).open(folder) }.unwrap();
            let env: &'static Env = Box::leak(Box::new(env));
            let tables = env
                .create_databases_and_commit(env.write_txn().unwrap(), |opener, transaction| {
                    let tables = TABLES.map(|name| opener.create_database(transaction, Some(name)).unwrap());
                    Ok::<_, heed::Error>(CommitOrAbort::<_, ()>::Commit(tables))
                })
                .unwrap()
                .unwrap_commit();
            Self(env, tables)
        }
        fn write(&self, rows: Vec<Row>) {
            let mut transaction = self.0.write_txn().unwrap();
            for row in rows {
                self.1[row.table].put(&mut transaction, &row.key, &row.value).unwrap();
            }
            transaction.commit().unwrap();
        }
        fn get(&self, table: usize, key: &[u8]) -> Option<Vec<u8>> {
            let transaction = self.0.read_txn().unwrap();
            self.1[table].get(&transaction, key).unwrap().map(<[u8]>::to_vec)
        }
        fn scan(&self, table: usize, prefix: &[u8]) -> Vec<Vec<u8>> {
            let transaction = self.0.read_txn().unwrap();
            self.1[table].prefix_iter(&transaction, prefix).unwrap().map(|entry| entry.unwrap().1.to_vec()).collect()
        }
    }
}

#[cfg(feature = "turso")]
mod chosen {
    use super::*;
    use tokio::runtime::{Builder, Runtime};
    use turso::Connection;

    pub struct Engine(Runtime, Connection);

    impl Store for Engine {
        fn open(folder: &Path) -> Self {
            let runtime = Builder::new_current_thread().enable_all().build().unwrap();
            let connection = runtime.block_on(async {
                let path = folder.join("bench.turso");
                let connection = turso::Builder::new_local(path.to_str().unwrap()).build().await.unwrap().connect().unwrap();
                connection.pragma_update("synchronous", "FULL").await.unwrap();
                if let Some(kib) = cache_kib() {
                    connection.pragma_update("cache_size", format!("-{kib}")).await.unwrap();
                }
                connection.execute_batch(schema(false)).await.unwrap();
                connection
            });
            Self(runtime, connection)
        }
        fn write(&self, rows: Vec<Row>) {
            self.0.block_on(async {
                self.1.execute("BEGIN IMMEDIATE", ()).await.unwrap();
                for row in rows {
                    let sql = format!("INSERT INTO {} (key,value) VALUES(?1,?2) ON CONFLICT(key) DO UPDATE SET value=excluded.value", TABLES[row.table]);
                    self.1.prepare_cached(sql).await.unwrap().execute((row.key, row.value)).await.unwrap();
                }
                self.1.execute("COMMIT", ()).await.unwrap();
            });
        }
        fn get(&self, table: usize, key: &[u8]) -> Option<Vec<u8>> {
            self.0.block_on(async {
                let sql = format!("SELECT value FROM {} WHERE key=?1", TABLES[table]);
                let mut rows = self.1.prepare_cached(sql).await.unwrap().query((key.to_vec(),)).await.unwrap();
                rows.next().await.unwrap().map(|row| row.get::<Vec<u8>>(0).unwrap())
            })
        }
        fn scan(&self, table: usize, prefix: &[u8]) -> Vec<Vec<u8>> {
            self.0.block_on(async {
                let sql = format!("SELECT value FROM {} WHERE key>=?1 AND key<?2 ORDER BY key", TABLES[table]);
                let mut rows = self.1.prepare_cached(sql).await.unwrap().query((prefix.to_vec(), after(prefix))).await.unwrap();
                let mut values = Vec::new();
                while let Some(row) = rows.next().await.unwrap() {
                    values.push(row.get::<Vec<u8>>(0).unwrap());
                }
                values
            })
        }
    }
}

pub use chosen::Engine;
