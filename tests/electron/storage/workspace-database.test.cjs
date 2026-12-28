const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const { existsSync } = require('node:fs')
const { mkdir, mkdtemp, readFile, readdir, rm, writeFile } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join, resolve } = require('node:path')
const test = require('node:test')
const { createDatabaseClient } = require('../../../electron/storage/database-client.cjs')
const { createRecoveryJournal } = require('../../../electron/storage/recovery-journal.cjs')
const { createWorkspaceDatabase } = require('../../../electron/storage/workspace-database.cjs')
const { createWorkspaceStore } = require('../../../electron/storage/workspace-store.cjs')

const program = resolve(__dirname, '../../../build/backend', process.platform === 'win32' ? 'vietlatex-store.exe' : 'vietlatex-store')
// CI builds the program first and sets this, so a missing one cannot pass there.
const built = { skip: !existsSync(program) && !process.env.VIETLATEX_REQUIRE_STORE && 'chạy node scripts/build-backend.mjs trước' }
const task = (id, text) => ({ id, title: 'Đề tài', document: { type: 'doc', content: [{ type: 'text', text }] }, updatedAt: 1 })
const workspace = (minute, tasks) => ({ version: 1, theme: 'dark', savedAt: `2026-01-01T01:${String(minute).padStart(2, '0')}:00.000Z`, projects: [{ id: 'p', name: 'Dự án', tasks }] })
const running = new Set()
const read = value => value.json ? { ...JSON.parse(value.json), ...value } : value
const texts = value => read(value).projects[0].tasks.map(item => item.document.content[0].text)

async function folder(t) {
  const path = await mkdtemp(join(tmpdir(), 'vietlatex dữ liệu-'))
  t.after(() => { // A failed test must not wait for a program it left open.
    for (const child of running) child.kill()
    running.clear()
  })
  t.after(() => rm(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }))
  return path
}

function open(path, { executable = program, spawnProcess } = {}) {
  const app = { getPath: () => path }
  const children = []
  const client = createDatabaseClient({ executable, folder: path, spawnProcess: (...args) => {
    const child = (spawnProcess ?? spawn)(...args)
    children.push(child)
    running.add(child)
    return child
  } })
  const files = createWorkspaceStore(app)
  const database = createWorkspaceDatabase({ client, files, journal: createRecoveryJournal(app) })
  return { database, files, children }
}

test('the workspace lives in the database and closing leaves a file for older apps', built, async t => {
  const path = await folder(t), file = join(path, 'workspace-v1.json')
  await writeFile(file, JSON.stringify(workspace(1, [task('a', '1'), task('b', '1')])))
  let { database } = open(path)
  assert.deepEqual(texts(await database.load()), ['1', '1'])
  assert.deepEqual(await database.save(JSON.stringify(workspace(2, ['b', task('a', '2')])), false), { saved: true, stored: [], revisions: [['a', 1]] })
  const { id } = await database.backup()
  assert.deepEqual(texts(await database.readBackup(id)), ['1', '2'])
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
  const { database } = open(await folder(t))
  assert.equal(await database.load(), null)
  assert.equal(await database.backup(), null)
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

test('history comes from the database, with the backups older versions left', built, async t => {
  const path = await folder(t), old = `snapshot-${Date.now() - 60_000}-aa.json`
  await mkdir(join(path, 'backups'))
  await writeFile(join(path, 'backups', old), JSON.stringify(workspace(0, [task('a', '0'), task('gone', 'đã xóa')])))
  await writeFile(join(path, 'workspace-v1.json'), JSON.stringify(workspace(1, [task('a', '1')])))
  const { database, files } = open(path)
  await database.load()
  await database.save(JSON.stringify(workspace(2, [task('a', '2')])), false)
  const list = await database.listBackups()
  assert.deepEqual(list.map(item => item.label), ['', ''])
  assert.equal(list[1].id, old)
  const history = read(await database.documentHistory('a', ''))
  assert.deepEqual(list.map(({ id }) => history.versions[new Map(history.snapshots).get(id)].document.content[0].text), ['1', '0'])
  const deleted = read(await database.documentHistory('gone', ''))
  assert.deepEqual(deleted.snapshots.map(([id]) => id), [old])
  assert.equal(Object.values(deleted.versions)[0].document.content[0].text, 'đã xóa')
  await database.setPinned(old, true)
  await database.setLabel(old, 'Bản đầu')
  assert.deepEqual((await database.listBackups())[1], { id: old, createdAt: list[1].createdAt, pinned: true, label: 'Bản đầu' })
  assert.equal((await files.listBackups())[0].pinned, true, 'an older version keeps its own file')
  await assert.rejects(database.setPinned('khác', true), { kind: 'incomplete' })
  await database.close()
  assert.deepEqual(await readdir(join(path, 'backups')), [old, `${old}.pin`])
})

test('files are named by hash, and a save the database cannot take keeps the main file whole', built, async t => {
  t.mock.method(console, 'error', () => {})
  const path = await folder(t), file = join(path, 'workspace-v1.json')
  const png = Buffer.from('89504e470d0a1a0a', 'hex').toString('base64')
  const picture = src => ({ ...task('a', '1'), document: { type: 'doc', content: [{ type: 'imageBlock', attrs: { src } }] } })
  let opened = open(path)
  await opened.database.load()
  await opened.database.save(JSON.stringify(workspace(1, [picture(`data:image/png;base64,${png}`)])), true)
  const { storedFiles: [[hash, size, mediaType]], projects, theme, documents } = read(await opened.database.load())
  assert.deepEqual([size, mediaType, projects[0].tasks[0].document.content[0].attrs.src], [8, 'image/png', `picture:${hash}`])
  assert.deepEqual([theme, documents], ['dark', ['a']])
  assert.equal((await opened.database.readFile(hash)).bytes.toString('base64'), png)
  assert.equal(await opened.database.readFile('0'.repeat(64)), null)
  assert.equal(await opened.database.readFile('../x'), null)
  const [added] = await opened.database.storeFile(Buffer.from('a,b'))
  assert.equal((await opened.database.readFile(added)).bytes.toString(), 'a,b')
  await opened.database.close()

  // The program is gone: names go to the journal only, and are not lost.
  opened = open(path, { executable: join(path, 'không có') })
  await opened.database.load()
  const before = await readFile(file, 'utf8')
  const named = workspace(2, [picture(`picture:${hash}`), task('b', 'mới')])
  assert.deepEqual(await opened.database.save(JSON.stringify(named), true), { saved: true })
  await opened.database.close()
  assert.equal(await readFile(file, 'utf8'), before)
  opened = open(path)
  const { projects: after } = read(await opened.database.load())
  assert.equal(after[0].tasks[0].document.content[0].attrs.src, `picture:${hash}`)
  assert.equal(after[0].tasks[1].document.content[0].text, 'mới')
  await opened.database.close()
})

test('with no room anywhere a save says so, and works again once there is', built, async t => {
  t.mock.method(console, 'error', () => {})
  const path = await folder(t)
  const app = { getPath: () => path }
  const real = createDatabaseClient({ executable: program, folder: path, spawnProcess: (...args) => { const child = spawn(...args); running.add(child); return child } })
  const full = () => Object.assign(new Error('Ổ đĩa đã đầy.'), { kind: 'full' })
  let noRoom = false
  const client = { ...real, request: (header, body) => noRoom && header.action !== 'load' ? Promise.reject(full()) : real.request(header, body) }
  const files = createWorkspaceStore(app)
  const journal = createRecoveryJournal(app)
  const database = createWorkspaceDatabase({ client, files: { ...files, save: value => noRoom ? Promise.reject(full()) : files.save(value) }, journal: { ...journal, save: (value, write) => noRoom ? write(value) : journal.save(value, write) } })
  await database.load()
  const save = (text, whole) => database.save(JSON.stringify(workspace(Number(text), [task('a', text)])), whole)
  await save('1', true)
  noRoom = true
  assert.deepEqual(await save('2', false), { saved: false, retry: true })
  await assert.rejects(save('2', true), /Ổ đĩa đã đầy/)
  noRoom = false
  assert.equal((await save('3', true)).saved, true)
  assert.deepEqual(texts(await database.load()), ['3'])
  await database.close()
})

test('confirmed fallback saves survive closing a stale database, with or without named files', built, async t => {
  t.mock.method(console, 'error', () => {})
  for (const named of [false, true]) await t.test(named ? 'named file journal' : 'JSON file', async t => {
    const path = await folder(t), app = { getPath: () => path }
    const real = createDatabaseClient({ executable: program, folder: path, spawnProcess: (...args) => { const child = spawn(...args); running.add(child); return child } })
    let fail = false
    const client = { ...real, request: (header, body) => fail && header.action === 'save'
      ? Promise.reject(Object.assign(new Error('Cannot write the database.'), { kind: 'full' }))
      : real.request(header, body) }
    const journal = createRecoveryJournal(app)
    const database = createWorkspaceDatabase({ client, files: createWorkspaceStore(app), journal })
    await database.load()
    const value = minute => {
      const current = workspace(minute, [task('a', String(minute))])
      if (named) current.projects[0].tasks[0].assets = [{ filename: 'a.csv', data: `file:${hash}` }]
      return JSON.stringify(current)
    }
    const [hash] = await database.storeFile(Buffer.from('a,b'))
    await database.save(value(1), true)
    fail = true
    for (const minute of [2, 3]) {
      assert.deepEqual(await database.save(value(minute), true), { saved: true })
      await journal.whenIdle()
    }
    assert.deepEqual(await database.save(JSON.stringify(workspace(4, ['a'])), false), { saved: false, retry: true }, 'a stale base must not replace the fallback')
    await database.close()
    if (!named) assert.deepEqual(texts(JSON.parse(await readFile(join(path, 'workspace-v1.json'), 'utf8'))), ['3'])
    const later = open(path)
    const loaded = await later.database.load()
    assert.deepEqual(texts(loaded), ['3'])
    if (named) assert.equal(read(loaded).projects[0].tasks[0].assets[0].data, `file:${hash}`)
    await later.database.close()
  })
})

test('a whole database save catches up after fallback and restores normal closing', built, async t => {
  t.mock.method(console, 'error', () => {})
  const path = await folder(t), app = { getPath: () => path }
  const real = createDatabaseClient({ executable: program, folder: path, spawnProcess: (...args) => { const child = spawn(...args); running.add(child); return child } })
  let fail = false
  const client = { ...real, request: (header, body) => fail && header.action === 'save'
    ? Promise.reject(Object.assign(new Error('Cannot write the database.'), { kind: 'full' }))
    : real.request(header, body) }
  const database = createWorkspaceDatabase({ client, files: createWorkspaceStore(app), journal: createRecoveryJournal(app) })
  await database.load()
  const save = minute => database.save(JSON.stringify(workspace(minute, [task('a', String(minute))])), true)
  await save(1)
  fail = true
  assert.deepEqual(await save(2), { saved: true })
  await assert.rejects(database.load(), /Cannot write the database/, 'never return the stale database while fallback is newer')
  fail = false
  assert.deepEqual(texts(await database.load()), ['2'], 'reloading first catches up from the fallback')
  assert.equal((await save(3)).saved, true)
  assert.deepEqual(texts(await database.load()), ['3'])
  await database.close()
  assert.deepEqual(texts(JSON.parse(await readFile(join(path, 'workspace-v1.json'), 'utf8'))), ['3'])
})

test('reloading after fallback catches up even when the timestamps are equal', built, async t => {
  t.mock.method(console, 'error', () => {})
  const path = await folder(t), app = { getPath: () => path }
  const real = createDatabaseClient({ executable: program, folder: path, spawnProcess: (...args) => { const child = spawn(...args); running.add(child); return child } })
  let fail = false
  const client = { ...real, request: (header, body) => fail && header.action === 'save'
    ? Promise.reject(Object.assign(new Error('Cannot write the database.'), { kind: 'full' }))
    : real.request(header, body) }
  const database = createWorkspaceDatabase({ client, files: createWorkspaceStore(app), journal: createRecoveryJournal(app) })
  await database.load()
  const [hash] = await database.storeFile(Buffer.from('a,b'))
  const value = text => workspace(1, [{ ...task('a', text), assets: [{ filename: 'a.csv', data: `file:${hash}` }] }])
  await database.save(JSON.stringify(value('before')), true)
  fail = true
  assert.deepEqual(await database.save(JSON.stringify(value('after')), true), { saved: true })
  fail = false
  assert.deepEqual(texts(await database.load()), ['after'])
  await database.close()
})

test('fallbacks use the database generation across restart, independent of timestamps', built, async t => {
  t.mock.method(console, 'error', () => {})
  const cases = [[0, true], [1, true], [2, true], [1, false], [1, 'mixed'], [2, 'reverse']]
  for (const [minute, named] of cases) await t.test(`timestamp ${minute}, named ${named}`, async t => {
    const path = await folder(t), app = { getPath: () => path }
    const real = createDatabaseClient({ executable: program, folder: path, spawnProcess: (...args) => { const child = spawn(...args); running.add(child); return child } })
    let fail = false
    const client = { ...real, request: (header, body) => fail && header.action === 'save'
      ? Promise.reject(Object.assign(new Error('Cannot write the database.'), { kind: 'full' }))
      : real.request(header, body) }
    // Consecutive forced fallbacks must stay ordered even when the wall clock is frozen.
    const recordedAt = Date.now() - 10_000
    const database = createWorkspaceDatabase({ client, files: createWorkspaceStore(app), journal: createRecoveryJournal(app, { now: () => recordedAt }) })
    await database.load()
    const [hash] = await database.storeFile(Buffer.from('a,b'))
    const value = (text, savedAt = 1) => {
      const current = workspace(savedAt, [task('a', text)])
      if (named && !(named === 'mixed' && text === 'fallback final') && !(named === 'reverse' && text === 'fallback first')) current.projects[0].tasks[0].assets = [{ filename: 'a.csv', data: `file:${hash}` }]
      return JSON.stringify(current)
    }
    await database.save(value('before'), true)
    fail = true
    for (const text of ['fallback first', 'fallback final']) assert.deepEqual(await database.save(value(text, minute), true), { saved: true })
    await database.close()
    let later = open(path)
    const loaded = await later.database.load()
    assert.deepEqual(texts(loaded), ['fallback final'])
    if (named === true) assert.equal(read(loaded).projects[0].tasks[0].assets[0].data, `file:${hash}`)
    await later.database.save(value('new database save', 0), true)
    const child = later.children.at(-1)
    const exited = new Promise(done => child.once('close', done))
    child.kill('SIGKILL') // No legacy export may hide a stale fallback in this check.
    await exited
    await later.database.close()
    later = open(path)
    assert.deepEqual(texts(await later.database.load()), ['new database save'], 'a stale journal cannot replace a later successful database save')
    await later.database.close()
  })
})

test('a lost save reply refreshes the generation before later named fallbacks', built, async t => {
  t.mock.method(console, 'error', () => {})
  const path = await folder(t), app = { getPath: () => path }
  let child, failure = ''
  const real = createDatabaseClient({ executable: program, folder: path, spawnProcess: (...args) => { child = spawn(...args); running.add(child); return child } })
  const client = { ...real, request: async (header, body) => {
    if (header.action !== 'save' || !failure) return real.request(header, body)
    if (failure === 'stopped') {
      await real.request(header, body) // Committed, but its reply never reaches the caller.
      const exited = new Promise(done => child.once('close', done))
      child.kill('SIGKILL')
      await exited
      failure = 'full'
      throw Object.assign(new Error('The reply was lost.'), { kind: 'stopped' })
    }
    throw Object.assign(new Error('Cannot write the database.'), { kind: 'full' })
  } }
  const database = createWorkspaceDatabase({ client, files: createWorkspaceStore(app), journal: createRecoveryJournal(app) })
  await database.load()
  const [hash] = await database.storeFile(Buffer.from('a,b'))
  const value = text => JSON.stringify(workspace(1, [{ ...task('a', text), assets: [{ filename: 'a.csv', data: `file:${hash}` }] }]))
  await database.save(value('before'), true)
  failure = 'stopped'
  assert.deepEqual(await database.save(value('committed without reply'), true), { saved: true })
  assert.deepEqual(await database.save(value('latest fallback'), true), { saved: true })
  await database.close()
  const later = open(path)
  assert.deepEqual(texts(await later.database.load()), ['latest fallback'])
  await later.database.close()
})

test('data read ahead is given once, and a failure is told only on loading', built, async t => {
  t.mock.method(console, 'error', () => {})
  const path = await folder(t)
  let { database } = open(path)
  database.prepare()
  assert.equal(await database.load(), null)
  await database.save(JSON.stringify(workspace(1, [task('a', '1')])), true)
  assert.deepEqual(texts(await database.load()), ['1'], 'a reloaded window gets what was saved since')
  await database.close()
  ;({ database } = open(path, { executable: join(path, 'không có') }))
  database.prepare()
  await new Promise(done => setTimeout(done, 50))
  assert.deepEqual(texts(await database.load()), ['1'], 'read from the files instead')
})

test('text that turns out damaged on loading comes back from the newest copy', built, async t => {
  t.mock.method(console, 'error', () => {})
  const path = await folder(t), file = join(path, 'studio.db')
  let { database } = open(path)
  await database.load()
  await database.save(JSON.stringify(workspace(1, [task('a', '1')])), true)
  await database.close()
  const bytes = await readFile(file), frame = Buffer.from('28b52ffd', 'hex')
  for (let at = bytes.indexOf(frame); at >= 0; at = bytes.indexOf(frame, at + 1)) bytes.fill(0, at, at + 4)
  await writeFile(file, bytes)
  ;({ database } = open(path))
  const loaded = await database.load()
  assert.deepEqual(texts(loaded), ['1'])
  assert.match(loaded.recoveryMessage, /bị hỏng/)
  await database.close()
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
