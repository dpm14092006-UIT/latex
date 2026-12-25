const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const { existsSync } = require('node:fs')
const { mkdtemp, readFile, readdir, rm, writeFile } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join, resolve } = require('node:path')
const test = require('node:test')
const { createDatabaseClient } = require('../../../electron/storage/database-client.cjs')
const { createRecoveryJournal } = require('../../../electron/storage/recovery-journal.cjs')
const { createWorkspaceDatabase } = require('../../../electron/storage/workspace-database.cjs')
const { createWorkspaceStore } = require('../../../electron/storage/workspace-store.cjs')

const program = resolve(__dirname, '../../../build/backend', process.platform === 'win32' ? 'vietlatex-store.exe' : 'vietlatex-store')
// CI builds the program first and sets this, so a missing one cannot pass there.
const built = { skip: !existsSync(program) && !process.env.VIETLATEX_REQUIRE_STORE && 'chạy node scripts/build-store.mjs trước' }
const task = (id, text) => ({ id, title: 'Đề tài', document: { type: 'doc', content: [{ type: 'text', text }] }, updatedAt: 1 })
const workspace = (minute, tasks) => ({ version: 1, theme: 'dark', savedAt: `2026-12-26T01:${String(minute).padStart(2, '0')}:00.000Z`, projects: [{ id: 'p', name: 'Dự án', tasks }] })
const texts = value => value.projects[0].tasks.map(item => item.document.content[0].text)

async function folder(t) {
  const path = await mkdtemp(join(tmpdir(), 'vietlatex dữ liệu-'))
  t.after(() => rm(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }))
  return path
}

function open(path, { executable = program, spawnProcess } = {}) {
  const app = { getPath: () => path }
  const children = []
  const client = createDatabaseClient({ executable, folder: path, spawnProcess: (...args) => {
    const child = (spawnProcess ?? spawn)(...args)
    children.push(child)
    return child
  } })
  const files = createWorkspaceStore(app, { exportTo: target => database.exportTo(target) })
  const database = createWorkspaceDatabase({ client, files, journal: createRecoveryJournal(app) })
  return { database, files, children }
}

test('the workspace lives in the database and closing leaves a file for older apps', built, async t => {
  const path = await folder(t), file = join(path, 'workspace-v1.json')
  await writeFile(file, JSON.stringify(workspace(1, [task('a', '1'), task('b', '1')])))
  let { database, files } = open(path)
  assert.deepEqual(texts(await database.load()), ['1', '1'])
  assert.deepEqual(await database.save(JSON.stringify(workspace(2, ['b', task('a', '2')])), false), { saved: true, stored: [] })
  const { id } = await files.backup()
  assert.deepEqual(texts(await files.readBackup(id)), ['1', '2'])
  assert.deepEqual(texts(JSON.parse(await readFile(file, 'utf8'))), ['1', '1'], 'written on closing only')
  await database.close()
  assert.deepEqual(texts(JSON.parse(await readFile(file, 'utf8'))), ['1', '2'])
  assert.deepEqual((await readdir(path)).filter(name => /tmp|new|wal/.test(name)), [])

  ;({ database } = open(path))
  assert.deepEqual(texts(await database.load()), ['1', '2'])
  assert.deepEqual(await database.save(JSON.stringify(workspace(3, ['unknown'])), false), { saved: false, retry: true })
  await database.close()
})

test('a first start has nothing to load, and nothing to back up', built, async t => {
  const { database, files } = open(await folder(t))
  assert.equal(await database.load(), null)
  assert.equal(await files.backup(), null)
  await database.save(JSON.stringify(workspace(1, [task('a', '1')])), true)
  assert.deepEqual(texts(await database.load()), ['1'])
  await database.close()
})

test('without the program the files are used, and the database takes them over later', async t => {
  const path = await folder(t)
  t.mock.method(console, 'error', () => {})
  const { database } = open(path, { executable: join(path, 'không có') })
  await writeFile(join(path, 'workspace-v1.json'), JSON.stringify(workspace(1, [task('a', '1')])))
  assert.deepEqual(texts(await database.load()), ['1'])
  assert.deepEqual(await database.save(JSON.stringify(workspace(2, ['a'])), false), { saved: false, retry: true })
  assert.deepEqual(await database.save(JSON.stringify(workspace(2, [task('a', '2')])), true), { saved: true })
  await database.close()
  assert.deepEqual(texts(JSON.parse(await readFile(join(path, 'workspace-v1.json'), 'utf8'))), ['2'])
  if (built.skip) return
  const later = open(path)
  assert.deepEqual(texts(await later.database.load()), ['2'])
  await later.database.close()
})

test('a save that was confirmed survives the program being killed', { ...built, timeout: 120_000 }, async t => {
  const path = await folder(t)
  t.mock.method(console, 'error', () => {})
  const { database, children } = open(path)
  assert.equal(await database.load(), null)
  const rounds = Number(process.env.VIETLATEX_KILL_ROUNDS) || 20
  let confirmed = 0
  for (let round = 1; round <= rounds; round++) {
    const save = number => {
      const value = workspace(1, [task('a', String(number))])
      value.savedAt = new Date(Date.UTC(2026, 11, 26) + number).toISOString()
      return database.save(JSON.stringify(value), false)
    }
    const next = confirmed + 1
    if ((await save(next)).saved) confirmed = next
    // Killed at a different moment of the next save each time.
    const pending = save(next + 1)
    await new Promise(done => setTimeout(done, round % 5))
    children.at(-1).kill('SIGKILL')
    const saved = (await pending).saved
    const found = Number(texts(await database.load())[0])
    assert.ok(found === confirmed || found === next + 1, `${found} after ${confirmed}`)
    if (saved) assert.equal(found, next + 1)
    confirmed = found
  }
  await database.close()
})
