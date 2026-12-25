-- The live workspace ------------------------------------------------------
CREATE TABLE folder (
  id                 TEXT PRIMARY KEY,
  position           INTEGER NOT NULL,
  name               TEXT NOT NULL,
  kind               TEXT NOT NULL DEFAULT 'documents' CHECK (kind IN ('documents', 'cv')),
  active_document_id TEXT REFERENCES document(id) ON DELETE SET NULL DEFERRABLE INITIALLY DEFERRED,
  spelling_words     TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(spelling_words)),
  symbol_meanings    TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(symbol_meanings)),
  extra              TEXT CHECK (json_valid(extra))      -- fields with no column, as they were
) STRICT, WITHOUT ROWID;

CREATE TABLE document (
  id                TEXT PRIMARY KEY,
  folder_id         TEXT NOT NULL REFERENCES folder(id) ON DELETE CASCADE,
  position          INTEGER NOT NULL,
  title             TEXT NOT NULL,
  revision          INTEGER NOT NULL DEFAULT 0,
  edits             INTEGER NOT NULL DEFAULT 0,   -- rows in 'edit', so that a lost one is noticed
  updated_at        INTEGER NOT NULL,
  cv_master_id      TEXT REFERENCES document(id) ON DELETE SET NULL DEFERRABLE INITIALLY DEFERRED,
  template_id       TEXT NOT NULL DEFAULT '',
  uses_source       INTEGER NOT NULL DEFAULT 0 CHECK (uses_source IN (0, 1)),
  has_source_backup INTEGER NOT NULL DEFAULT 0 CHECK (has_source_backup IN (0, 1)),
  source_trusted    INTEGER NOT NULL DEFAULT 1 CHECK (source_trusted IN (0, 1)),
  in_compilation    INTEGER NOT NULL DEFAULT 1 CHECK (in_compilation IN (0, 1)),
  page_break_before INTEGER NOT NULL DEFAULT 0 CHECK (page_break_before IN (0, 1)),
  is_placeholder    INTEGER NOT NULL DEFAULT 0 CHECK (is_placeholder IN (0, 1)),
  extra             TEXT CHECK (json_valid(extra))
) STRICT, WITHOUT ROWID;
CREATE INDEX document_by_folder ON document(folder_id, position);
CREATE INDEX document_by_master ON document(cv_master_id) WHERE cv_master_id IS NOT NULL;
CREATE INDEX folder_by_active ON folder(active_document_id) WHERE active_document_id IS NOT NULL;

CREATE TABLE part (                    -- one piece of a document, written only when it changes
  id          INTEGER PRIMARY KEY,
  document_id TEXT NOT NULL REFERENCES document(id) ON DELETE CASCADE,
  kind        TEXT NOT NULL CHECK (kind IN ('body', 'source', 'settings', 'notes')),
  revision    INTEGER NOT NULL,        -- 'body': the edits up to this one are merged
  content     BLOB NOT NULL,           -- JSON, compressed with zstd
  UNIQUE (document_id, kind)
) STRICT;

CREATE TABLE edit (                    -- changes to 'body' since the last merge
  document_id TEXT NOT NULL REFERENCES document(id) ON DELETE CASCADE,
  revision    INTEGER NOT NULL,
  patch       BLOB NOT NULL,           -- {"from":3,"remove":1,"insert":[…]}, zstd
  PRIMARY KEY (document_id, revision)
) STRICT, WITHOUT ROWID;

-- Pictures and attached files ---------------------------------------------
CREATE TABLE blob (
  id         INTEGER PRIMARY KEY,
  hash       BLOB NOT NULL UNIQUE CHECK (length(hash) = 32),   -- SHA-256
  media_type TEXT NOT NULL,                                    -- read from the bytes themselves
  width      INTEGER,
  height     INTEGER,
  created_at INTEGER NOT NULL,
  bytes      BLOB NOT NULL             -- last, so reading the other columns never touches it
) STRICT;

CREATE TABLE file (
  document_id TEXT NOT NULL REFERENCES document(id) ON DELETE CASCADE,
  filename    TEXT NOT NULL COLLATE NOCASE,
  position    INTEGER NOT NULL,
  blob_hash   BLOB NOT NULL REFERENCES blob(hash),
  PRIMARY KEY (document_id, filename)
) STRICT, WITHOUT ROWID;
CREATE INDEX file_by_blob ON file(blob_hash);

-- History -----------------------------------------------------------------
CREATE TABLE version (                 -- one complete state of one document
  id           INTEGER PRIMARY KEY,
  document_id  TEXT NOT NULL,          -- no foreign key: a deleted document can still be restored
  content_hash BLOB NOT NULL CHECK (length(content_hash) = 32),
  updated_at   INTEGER NOT NULL,
  title        TEXT NOT NULL,
  content      BLOB NOT NULL,          -- JSON, compressed with zstd; pictures are hashes
  UNIQUE (document_id, content_hash)
) STRICT;

CREATE TABLE snapshot (                -- replaces one file in backups/
  id         TEXT PRIMARY KEY,         -- the old file name, so old pins and labels still match
  created_at INTEGER NOT NULL,
  reason     TEXT NOT NULL CHECK (reason IN ('auto', 'manual', 'before_restore', 'before_update', 'imported')),
  pinned     INTEGER NOT NULL DEFAULT 0 CHECK (pinned IN (0, 1)),
  label      TEXT NOT NULL DEFAULT '',
  outline    BLOB NOT NULL             -- the workspace with {"version":n} in place of each document
) STRICT;
CREATE INDEX snapshot_by_time ON snapshot(created_at DESC, id, pinned, label);

CREATE TABLE snapshot_version (
  snapshot_id TEXT NOT NULL REFERENCES snapshot(id) ON DELETE CASCADE,
  version_id  INTEGER NOT NULL REFERENCES version(id),
  PRIMARY KEY (snapshot_id, version_id)
) STRICT, WITHOUT ROWID;
CREATE INDEX snapshot_by_version ON snapshot_version(version_id, snapshot_id);

-- Settings ----------------------------------------------------------------
CREATE TABLE setting (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL CHECK (json_valid(value))
) STRICT, WITHOUT ROWID;

CREATE TABLE personal_word (word TEXT PRIMARY KEY) STRICT, WITHOUT ROWID;
