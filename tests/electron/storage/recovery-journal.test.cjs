const assert = require('node:assert/strict')
const { mkdir, mkdtemp, rm, readdir, writeFile } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const test = require('node:test')
const { randomUUID } = require('node:crypto')
const { gzipSync } = require('node:zlib')
const { createRecoveryJournal, hasTransientWorkspaceReadFailure } = require('../../../electron/storage/recovery-journal.cjs')

const workspace = (text, savedAt) => ({
  version: 1,
  savedAt: new Date(savedAt).toISOString(),
  activeProjectId: 'p',
  projects: [{ id: 'p', name: 'P', activeTaskId: 't', tasks: [{ id: 't', title: 'T', text }] }],
})

test('journal recovers edits newer than the last workspace snapshot', async t => {
  const userData = await mkdtemp(join(tmpdir(), 'vietlatex-recovery-journal-'))
  t.after(() => rm(userData, { recursive: true, force: true }))
  let now = 10_000
  const journal = createRecoveryJournal({ getPath: () => userData }, { now: () => now })
  const before = workspace('snapshot', 1_000)
  const after = workspace('unsaved change', 9_000)
  await journal.record(before, { force: true })
  now += 6_000
  await journal.record(after, { force: true })

  const latest = await journal.latest()
  assert.equal(latest.workspace.projects[0].tasks[0].text, 'unsaved change')
  const recovered = await journal.recover(before)
  assert.equal(recovered.projects[0].tasks[0].text, 'unsaved change')
  assert.match(recovered.recoveryMessage, /nhật ký sau lần lưu gần nhất/u)
})

test('journal never replaces a workspace newer than its latest entry', async t => {
  const userData = await mkdtemp(join(tmpdir(), 'vietlatex-recovery-journal-'))
  t.after(() => rm(userData, { recursive: true, force: true }))
  const journal = createRecoveryJournal({ getPath: () => userData })
  await journal.record(workspace('older', 1_000), { force: true })
  const current = workspace('newer', 2_000)
  assert.equal(await journal.recover(current), current)
})

test('forced close flush bypasses the interval and missing savedAt uses the journal timestamp', async t => {
  const userData = await mkdtemp(join(tmpdir(), 'vietlatex-recovery-journal-'))
  t.after(() => rm(userData, { recursive: true, force: true }))
  let now = 11_000
  const journal = createRecoveryJournal({ getPath: () => userData }, { now: () => now })
  const first = workspace('first', now)
  await journal.record(first, { force: true })
  now += 250
  const flush = workspace('final flush', now)
  delete flush.savedAt
  assert.equal((await journal.record(flush, { force: true })).recorded, true)
  assert.equal((await journal.recover(null)).projects[0].tasks[0].text, 'final flush')
})

test('throttled autosaves do not serialize the workspace checkpoint', async t => {
  const userData = await mkdtemp(join(tmpdir(), 'vietlatex-recovery-journal-'))
  t.after(() => rm(userData, { recursive: true, force: true }))
  let now = 12_000, serializations = 0
  const value = workspace('edit', now)
  Object.defineProperty(value, 'toJSON', { value() { serializations += 1; return { ...this } } })
  const journal = createRecoveryJournal({ getPath: () => userData }, { now: () => now })
  await journal.record(value, { force: true })
  assert.equal(serializations, 1)
  assert.deepEqual(await journal.record(value), { recorded: false, reason: 'throttled' })
  assert.equal(serializations, 1)
  // Long enough for a first write that a busy computer made slow.
  now += 60_000
  await journal.record(value)
  assert.equal(serializations, 2)
})

test('a corrupt newest checkpoint is skipped in favor of an older valid one', async t => {
  const userData = await mkdtemp(join(tmpdir(), 'vietlatex-recovery-journal-'))
  t.after(() => rm(userData, { recursive: true, force: true }))
  let now = 20_000
  const journal = createRecoveryJournal({ getPath: () => userData }, { now: () => now })
  await journal.record(workspace('first', 10_000), { force: true })
  now += 6_000
  await journal.record(workspace('second', 15_000), { force: true })
  const directory = join(userData, 'recovery-journal')
  const files = (await readdir(directory)).sort()
  await writeFile(join(directory, files.at(-1)), 'corrupt')

  assert.equal((await journal.latest()).workspace.projects[0].tasks[0].text, 'first')
})

test('journal limits checkpoint size and prunes old entries', async t => {
  const userData = await mkdtemp(join(tmpdir(), 'vietlatex-recovery-journal-'))
  t.after(() => rm(userData, { recursive: true, force: true }))
  let now = 30_000
  const journal = createRecoveryJournal({ getPath: () => userData }, { now: () => now, maxEntries: 1, maxBytes: 1 })
  assert.deepEqual(await journal.record(workspace('too large', now), { force: true }), { recorded: false, reason: 'journal-too-large' })
  const compact = createRecoveryJournal({ getPath: () => userData }, { now: () => now, maxEntries: 1, maxBytes: 1024 * 1024 })
  await compact.record(workspace('first', now), { force: true })
  now += 6_000
  await compact.record(workspace('second', now), { force: true })
  assert.equal((await readdir(join(userData, 'recovery-journal'))).length, 1)
  assert.equal((await compact.latest()).workspace.projects[0].tasks[0].text, 'second')
})

test('a successful save does not wait for its checkpoint', async t => {
  const userData = await mkdtemp(join(tmpdir(), 'vietlatex-recovery-journal-'))
  t.after(() => rm(userData, { recursive: true, force: true }))
  let release
  const blocked = new Promise(resolve => { release = resolve })
  const journal = createRecoveryJournal({ getPath: () => userData }, { compress: async text => { await blocked; return gzipSync(text) } })
  assert.deepEqual(await journal.save(workspace('saved', Date.now()), async () => ({ saved: true })), { saved: true })
  release()
  await journal.whenIdle()
  assert.equal((await journal.latest()).workspace.projects[0].tasks[0].text, 'saved')
})

test('a failed save checkpoints the edit before reporting the error, even inside the interval', async t => {
  const userData = await mkdtemp(join(tmpdir(), 'vietlatex-recovery-journal-'))
  t.after(() => rm(userData, { recursive: true, force: true }))
  const journal = createRecoveryJournal({ getPath: () => userData })
  const onDisk = workspace('on disk', 1_000)
  await journal.record(onDisk, { force: true })
  await assert.rejects(journal.save(workspace('disk full', 2_000), async () => { throw new Error('ENOSPC') }), /ENOSPC/)
  assert.equal((await journal.recover(onDisk)).projects[0].tasks[0].text, 'disk full')
})

test('slow checkpoints stretch the interval and crash leftovers are removed', async t => {
  const userData = await mkdtemp(join(tmpdir(), 'vietlatex-recovery-journal-'))
  t.after(() => rm(userData, { recursive: true, force: true }))
  let now = 50_000
  const journal = createRecoveryJournal({ getPath: () => userData }, { now: () => now, intervalMs: 1, compress: async text => { await new Promise(resolve => setTimeout(resolve, 50)); return gzipSync(text) } })
  await mkdir(join(userData, 'recovery-journal'))
  await writeFile(join(userData, 'recovery-journal', `edit-0000000000001-${randomUUID()}.json.gz.tmp`), 'partial')
  await journal.record(workspace('first', now))
  assert.equal((await readdir(join(userData, 'recovery-journal'))).some(name => name.endsWith('.tmp')), false)
  now += 500
  assert.equal((await journal.record(workspace('second', now))).reason, 'throttled')
  now += 60_000
  assert.equal((await journal.record(workspace('third', now))).recorded, true)
})

test('journal write failures do not leave partial records', async t => {
  const userData = await mkdtemp(join(tmpdir(), 'vietlatex-recovery-journal-'))
  t.after(() => rm(userData, { recursive: true, force: true }))
  await writeFile(join(userData, 'recovery-journal'), 'not a directory')
  const journal = createRecoveryJournal({ getPath: () => userData })
  await assert.rejects(journal.record(workspace('data', Date.now()), { force: true }))
})

test('a transient primary-file read failure blocks stale journal recovery', () => {
  for (const code of ['EPERM', 'EACCES', 'EBUSY', 'EIO', 'EMFILE', 'ENFILE', 'EAGAIN', 'ETIMEDOUT', 'UNKNOWN']) {
    assert.equal(hasTransientWorkspaceReadFailure({ cause: { code } }), true, code)
  }
  assert.equal(hasTransientWorkspaceReadFailure(new SyntaxError('Corrupted JSON')), false)
  assert.equal(hasTransientWorkspaceReadFailure(Object.assign(new Error('Missing'), { code: 'ENOENT' })), false)
})

test('forced fallbacks retain their database generation and order within one clock tick', async t => {
  const userData = await mkdtemp(join(tmpdir(), 'vietlatex-recovery-journal-'))
  t.after(() => rm(userData, { recursive: true, force: true }))
  const encoded = []
  const journal = createRecoveryJournal({ getPath: () => userData }, {
    now: () => 10_000,
    compress: text => { encoded.push(JSON.parse(text)); return gzipSync(text) },
  })
  const first = await journal.record(workspace('first', 1_000), { force: true, databaseGeneration: 4 })
  const second = await journal.record(workspace('second', 1_000), { force: true, databaseGeneration: 4 })
  assert.equal(second.recordedAt, first.recordedAt + 1)
  assert.deepEqual(encoded.map(value => value.databaseGeneration), [4, 4])
  assert.equal((await journal.latest()).workspace.projects[0].tasks[0].text, 'second')
})
