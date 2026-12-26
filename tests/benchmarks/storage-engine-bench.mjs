// Compares today's whole-workspace JSON store with the SQLite design in
// docs/development/DATA-ARCHITECTURE-PLAN.md. Synthetic data, temporary folder.
//   ELECTRON_RUN_AS_NODE=1 node_modules/electron/dist/electron.exe tests/benchmarks/storage-engine-bench.mjs
// Running it with Electron measures the SQLite the app would really use.
import { createHash, randomBytes } from 'node:crypto'
import { closeSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, statSync, writeSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { zstdCompressSync, zstdDecompressSync } from 'node:zlib'
import { Schema } from 'prosemirror-model'
import { EditorState } from 'prosemirror-state'

const { createWorkspaceStore } = createRequire(import.meta.url)('../../electron/storage/workspace-store.cjs')
const root = await mkdtemp(join(tmpdir(), 'vietlatex-storage-bench-'))
const words = 'Phương trình vi phân mô tả sự thay đổi của hệ thống theo thời gian và được dùng rộng rãi trong đề tài vật lý'.split(' ')
const text = (seed, length = 40) => Array.from({ length }, (_, index) => words[(seed * 7 + index * (seed % 5 + 1)) % words.length]).join(' ') + ` ${seed}`
const paragraph = seed => ({ type: 'paragraph', content: [{ type: 'text', text: text(seed) }, { type: 'inlineMath', attrs: { latex: `x_{${seed}}^2+1` } }] })
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const summary = values => {
  const sorted = values.toSorted((a, b) => a - b), at = share => +sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))].toFixed(2)
  return { median: at(0.5), p95: at(0.95), max: at(1) }
}
async function time(runs, action) {
  const values = []
  for (let run = 0; run < runs; run += 1) {
    const started = performance.now()
    await action(run)
    values.push(performance.now() - started)
  }
  return summary(values)
}
const MB = bytes => +(bytes / 1048576).toFixed(2)

// Same shape as a real 16 MB workspace: 11 documents, 32 pictures of about 350 KB, under 1 MB of text.
const images = Array.from({ length: 32 }, () => randomBytes(350 * 1024))
const pictures = [11, 10, 6, 5, 0, 0, 0, 0, 0, 0, 0]
let nextImage = 0
function makeDocument(blocks, count, inline) {
  const content = Array.from({ length: blocks }, (_, index) => paragraph(index))
  for (let index = 0; index < count; index += 1) {
    const bytes = images[nextImage++ % images.length]
    content.splice(index * 20, 0, { type: 'imageBlock', attrs: { src: inline ? `data:image/png;base64,${bytes.toString('base64')}` : `blob:${sha(bytes)}`, caption: `Hình ${index}` } })
  }
  return { type: 'doc', content }
}
const makeWorkspace = (inline, blocks = 300) => {
  nextImage = 0
  const tasks = pictures.map((count, index) => ({ id: `task-${index}`, title: `Tài liệu ${index}`, document: makeDocument(index < 4 ? blocks : 20, count, inline), sourceDraft: '', settings: {}, assets: [], updatedAt: 1 }))
  return { version: 1, projects: [{ id: 'project-1', name: 'Đo', tasks, activeTaskId: 'task-0' }], activeProjectId: 'project-1', savedAt: new Date().toISOString() }
}

function openDatabase(path, { synchronous = 'FULL', pageSize = 8192 } = {}) {
  const db = new DatabaseSync(path)
  db.exec(`PRAGMA page_size=${pageSize}; PRAGMA journal_mode=WAL; PRAGMA synchronous=${synchronous}; PRAGMA foreign_keys=ON;
    CREATE TABLE IF NOT EXISTS document(id TEXT PRIMARY KEY, title TEXT NOT NULL, revision INTEGER NOT NULL, updated_at INTEGER NOT NULL) STRICT, WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS body(document_id TEXT PRIMARY KEY, revision INTEGER NOT NULL, content BLOB NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS edit(document_id TEXT NOT NULL, revision INTEGER NOT NULL, patch TEXT NOT NULL, PRIMARY KEY(document_id, revision)) STRICT, WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS version(id INTEGER PRIMARY KEY, document_id TEXT NOT NULL, created_at INTEGER NOT NULL, content BLOB NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS blob(hash TEXT PRIMARY KEY, bytes BLOB NOT NULL) STRICT;`)
  return db
}
function fill(db, workspace) {
  const document = db.prepare('INSERT INTO document VALUES(?,?,1,1)'), body = db.prepare('INSERT INTO body VALUES(?,1,?)')
  db.exec('BEGIN IMMEDIATE')
  for (const task of workspace.projects[0].tasks) { document.run(task.id, task.title); body.run(task.id, zstdCompressSync(JSON.stringify(task.document))) }
  db.exec('COMMIT')
}
// ProseMirror keeps the same object for every block an edit did not touch.
function blockPatch(before, after) {
  let from = 0, tail = 0
  while (from < before.childCount && from < after.childCount && before.child(from) === after.child(from)) from += 1
  while (tail < before.childCount - from && tail < after.childCount - from && before.child(before.childCount - 1 - tail) === after.child(after.childCount - 1 - tail)) tail += 1
  const insert = []
  for (let index = from; index < after.childCount - tail; index += 1) insert.push(after.child(index).toJSON())
  return { from, remove: before.childCount - tail - from, insert }
}
const transaction = (db, action) => { db.exec('BEGIN IMMEDIATE'); action(); db.exec('COMMIT') }

const result = { runtime: { node: process.versions.node, electron: process.versions.electron, sqlite: process.versions.sqlite, platform: process.platform } }
try {
  const inline = makeWorkspace(true), light = makeWorkspace(false)
  result.data = { workspaceMB: MB(Buffer.byteLength(JSON.stringify(inline))), withoutPicturesMB: MB(Buffer.byteLength(JSON.stringify(light))) }

  // 1. One autosave after one paragraph changed.
  const profile = join(root, 'json'); mkdirSync(profile)
  const store = createWorkspaceStore({ getPath: () => profile })
  await store.save(inline)
  result.save = { jsonWholeWorkspace: { ...await time(20, run => { inline.projects[0].tasks[0].document.content[1] = paragraph(run); return store.save(inline) }), writtenBytes: statSync(join(profile, 'workspace-v1.json')).size } }
  for (const synchronous of ['FULL', 'NORMAL']) {
    const db = openDatabase(join(root, `save-${synchronous}.db`), { synchronous })
    fill(db, light)
    const edit = db.prepare('INSERT INTO edit VALUES(?,?,?)'), head = db.prepare('UPDATE document SET revision=?, updated_at=? WHERE id=?'), body = db.prepare('UPDATE body SET revision=?, content=? WHERE document_id=?')
    let revision = 1
    const patch = JSON.stringify({ from: 1, remove: 1, insert: [paragraph(1)] })
    const walBefore = statSync(join(root, `save-${synchronous}.db-wal`)).size
    transaction(db, () => { edit.run('task-0', ++revision, patch); head.run(revision, Date.now(), 'task-0') })
    const writtenBytes = statSync(join(root, `save-${synchronous}.db-wal`)).size - walBefore
    result.save[`sqliteBlockPatch${synchronous}`] = { ...await time(200, run => transaction(db, () => {
      revision += 1
      edit.run('task-0', revision, JSON.stringify({ from: 1, remove: 1, insert: [paragraph(run)] }))
      head.run(revision, Date.now(), 'task-0')
    })), writtenBytes }
    result.save[`sqliteWholeDocument${synchronous}`] = await time(200, run => transaction(db, () => {
      revision += 1
      const document = light.projects[0].tasks[0].document
      document.content[1] = paragraph(run)
      body.run(revision, zstdCompressSync(JSON.stringify(document)), 'task-0')
      head.run(revision, Date.now(), 'task-0')
    }))
    db.close()
  }

  // 2. Opening: everything against the list plus the open document.
  await store.whenIdle()
  result.open = { jsonWholeWorkspace: await time(8, () => store.load()) }
  result.open.sqliteListAndActive = await time(50, () => {
    const db = openDatabase(join(root, 'save-FULL.db'))
    db.prepare('SELECT id,title,updated_at FROM document').all()
    const content = JSON.parse(zstdDecompressSync(db.prepare('SELECT content FROM body WHERE document_id=?').get('task-0').content)).content
    for (const { patch } of db.prepare('SELECT patch FROM edit WHERE document_id=? AND revision>? ORDER BY revision').all('task-0', 1)) {
      const { from, remove, insert } = JSON.parse(patch)
      content.splice(from, remove, ...insert)
    }
    db.close()
  })

  // 3. History of one document over 41 saved versions.
  const versions = 41, history = openDatabase(join(root, 'history.db'))
  const addVersion = history.prepare('INSERT INTO version(document_id,created_at,content) VALUES(?,?,?)')
  const active = light.projects[0].tasks[0].document
  result.saveVersion = await time(versions, run => { active.content[5] = paragraph(1000 + run); transaction(history, () => addVersion.run('task-0', run, zstdCompressSync(JSON.stringify(active)))) })
  const snapshot = join(profile, 'workspace-v1.json')
  result.history = {
    versions,
    json: { ...await time(3, () => { for (let index = 0; index < versions; index += 1) JSON.parse(readFileSync(snapshot, 'utf8')) }), storedMB: MB(statSync(snapshot).size * versions) },
    sqlite: { ...await time(20, () => { for (const row of history.prepare('SELECT content FROM version WHERE document_id=? ORDER BY created_at DESC').all('task-0')) JSON.parse(zstdDecompressSync(row.content)) }), storedMB: MB(history.prepare('SELECT sum(length(content)) AS size FROM version').get().size) },
  }
  history.close()

  // 4. Pictures: inside the database or as files named by their hash.
  result.pictures = {}
  for (const pageSize of [4096, 8192, 16384]) {
    const path = join(root, `blob-${pageSize}.db`), db = openDatabase(path, { pageSize })
    const add = db.prepare('INSERT INTO blob VALUES(?,?)'), read = db.prepare('SELECT bytes FROM blob WHERE hash=?')
    const hashes = images.map(sha)
    result.pictures[`database${pageSize}`] = {
      addOne: await time(images.length, run => transaction(db, () => add.run(hashes[run], images[run]))),
      readOne: await time(images.length * 4, run => read.get(hashes[run % hashes.length])),
    }
    db.close()
  }
  const folder = join(root, 'objects'); mkdirSync(folder)
  result.pictures.files = {
    addOne: await time(images.length, run => {
      const target = join(folder, sha(images[run])), handle = openSync(`${target}.tmp`, 'wx')
      writeSync(handle, images[run]); fsyncSync(handle); closeSync(handle); renameSync(`${target}.tmp`, target)
    }),
    readOne: await time(images.length * 4, run => readFileSync(join(folder, sha(images[run % images.length])))),
  }
  result.pictures.hashOne = await time(64, run => sha(images[run % images.length]))

  // 5. A complete second copy of the database, as a defence against a damaged file.
  const source = openDatabase(join(root, 'blob-8192.db'))
  fill(source, light)
  result.copyDatabase = { ...await time(5, run => source.exec(`VACUUM INTO '${join(root, `copy-${run}.db`).replaceAll("'", "''")}'`)), sizeMB: MB(statSync(join(root, 'copy-0.db')).size) }
  result.quickCheck = await time(5, () => source.prepare('PRAGMA quick_check').get())
  source.close()

  // 6. Search over 20,000 paragraphs, with and without the app folding "đ".
  const search = new DatabaseSync(join(root, 'search.db'))
  const fold = value => value.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/gu, 'd').replace(/Đ/gu, 'D').toLowerCase()
  search.exec(`PRAGMA journal_mode=WAL; CREATE TABLE block(id INTEGER PRIMARY KEY, document_id TEXT, folded TEXT);
    CREATE VIRTUAL TABLE block_search USING fts5(folded, content='block', content_rowid='id', tokenize='trigram');
    CREATE VIRTUAL TABLE plain USING fts5(body, tokenize='unicode61 remove_diacritics 2');`)
  search.exec("INSERT INTO plain VALUES('đề tài')")
  result.search = { unicode61FindsDStroke: search.prepare("SELECT count(*) AS n FROM plain WHERE plain MATCH 'de'").get().n === 1, unicode61FindsOtherMarks: search.prepare("SELECT count(*) AS n FROM plain WHERE plain MATCH 'tai'").get().n === 1 }
  const insertBlock = search.prepare('INSERT INTO block VALUES(?,?,?)'), insertSearch = search.prepare('INSERT INTO block_search(rowid,folded) VALUES(?,?)')
  const blocks = Array.from({ length: 20_000 }, (_, index) => fold(text(index)))
  result.search.build = await time(1, () => transaction(search, () => blocks.forEach((value, index) => { insertBlock.run(index, `task-${index % 50}`, value); insertSearch.run(index, value) })))
  const find = search.prepare('SELECT rowid FROM block_search WHERE block_search MATCH ? LIMIT 200')
  result.search.query = await time(50, run => find.all(`"${fold(`đề tài vật lý ${run * 100}`)}"`))
  result.search.scanEveryBlock = await time(20, run => { const wanted = fold(`đề tài vật lý ${run * 100}`); return blocks.filter(value => value.includes(wanted)) })
  search.close()

  // 7. What the page prepares for one save: the whole document or the changed blocks.
  const schema = new Schema({ nodes: { doc: { content: 'block+' }, paragraph: { group: 'block', content: 'inline*' }, text: { group: 'inline' } } })
  result.prepare = {}
  for (const count of [350, 3000, 10_000]) {
    let state = EditorState.create({ doc: schema.node('doc', null, Array.from({ length: count }, (_, index) => schema.node('paragraph', null, [schema.text(text(index, 60))]))) })
    let next, patch
    const edit = run => { next = state.apply(state.tr.insertText('a', Math.floor(state.doc.content.size * (run + 1) / 62) + 2)) }
    const whole = [], changed = []
    for (let run = 0; run < 60; run += 1) {
      edit(run)
      changed.push(await time(1, () => { patch = JSON.stringify(blockPatch(state.doc, next.doc)) }))
      whole.push(await time(1, () => JSON.stringify(next.doc.toJSON())))
      state = next
    }
    result.prepare[`blocks${count}`] = { wholeDocument: summary(whole.map(item => item.max)), changedBlocks: summary(changed.map(item => item.max)), patchBytes: Buffer.byteLength(patch) }
  }
  console.log(JSON.stringify(result, null, 2))
} finally {
  await rm(root, { recursive: true, force: true })
}
