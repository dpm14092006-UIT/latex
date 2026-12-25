const assert = require('node:assert/strict')
const { mkdtemp, rm, writeFile, utimes, access, readFile, readdir, stat, symlink } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join, basename } = require('node:path')
const { randomUUID } = require('node:crypto')
const test = require('node:test')
const { createWorkspaceStore, expiredBackups, renameWithRetry } = require('../../../electron/storage/workspace-store.cjs')

test('pinned snapshots survive rotation and restart until explicitly released', async t => {
  const userData = await mkdtemp(join(tmpdir(), 'vietlatex-workspace-pins-'))
  t.after(() => rm(userData, { recursive: true, force: true }))
  const app = { getPath: () => userData }
  const store = createWorkspaceStore(app)
  const workspace = {version:1, projects:[{id:'initial'}]}
  await store.save(workspace)
  const {id} = await store.backup()
  await assert.rejects(store.setPinned('../' + id, true))
  await assert.rejects(store.setPinned(id, 'true'))
  await store.setPinned(id, true)
  await store.setPinned(id, true)
  await store.save({version:1,projects:[{id:'changed'}]})
  for (let i = 0; i < 17; i++) await store.backup()
  const reopened = createWorkspaceStore(app)
  const list = await reopened.listBackups()
  assert.equal(list.length, 16)
  assert.deepEqual(list.filter(item => item.pinned).map(item => item.id), [id])
  assert.deepEqual(await reopened.readBackup(id), workspace)
  await reopened.setPinned(id, false)
  await reopened.backup()
  assert.equal((await reopened.listBackups()).length, 15)
  await assert.rejects(reopened.readBackup(id), {code:'ENOENT'})
})

test('backup rotation keeps recent, hourly and daily restore points', () => {
  let kept = [{ id: 'pinned', createdAt: 0, size: 1, pinned: true }]
  const start = new Date(2026, 0, 1, 9).getTime()
  for (let day = 0; day < 20; day++) for (let minute = 0; minute < 8 * 60; minute += 2) {
    const createdAt = start + day * 86_400_000 + minute * 60_000
    kept.unshift({ id: String(createdAt), createdAt, size: 1, pinned: false })
    const expired = new Set(expiredBackups(kept))
    kept = kept.filter(entry => !expired.has(entry))
  }
  const newest = kept[0].createdAt, automatic = kept.filter(entry => !entry.pinned)
  assert.ok(kept.some(entry => entry.pinned))
  assert.ok(automatic.length <= 41, `${automatic.length} backups kept`)
  assert.equal(automatic.filter(entry => newest - entry.createdAt <= 28 * 60_000).length, 15)
  assert.equal(new Set(automatic.filter(entry => newest - entry.createdAt < 8 * 3_600_000).map(entry => new Date(entry.createdAt).getHours())).size, 8)
  assert.equal(new Set(automatic.map(entry => new Date(entry.createdAt).toDateString())).size, 14)
})

test('older restore points stay within their size limit, oldest dropped first', () => {
  const snapshots = Array.from({ length: 25 }, (_, index) => ({ id: index, createdAt: new Date(2026, 0, 30 - index, 12).getTime(), size: 10, pinned: false }))
  assert.deepEqual(expiredBackups(snapshots, { maxOlderBytes: 1000 }).map(entry => entry.id), Array.from({ length: 10 }, (_, index) => index + 15))
  const hourly = Array.from({ length: 25 }, (_, index) => ({ id: index, createdAt: new Date(2026, 0, 30, 12, 0).getTime() - (index < 15 ? 0 : (index - 14) * 3_600_000), size: 10, pinned: false }))
  assert.deepEqual(expiredBackups(hourly, { maxOlderBytes: 30 }).map(entry => entry.id), [18, 19, 20, 21, 22, 23, 24])
})

test('a workspace file changed outside the app is checked again before a backup', async t => {
  const userData = await mkdtemp(join(tmpdir(), 'vietlatex-workspace-changed-'))
  t.after(() => rm(userData, { recursive: true, force: true }))
  const store = createWorkspaceStore({ getPath: () => userData })
  await store.save({ version: 1, projects: [{ id: 'first' }] })
  assert.ok((await store.backup()).id)
  await writeFile(join(userData, 'workspace-v1.json'), '{"version":1,"proj')
  await assert.rejects(store.backup(), SyntaxError)
  assert.equal((await store.listBackups()).length, 1)
})

test('shutdown can wait for saves queued before and during the wait', async t => {
  const userData = await mkdtemp(join(tmpdir(), 'vietlatex-workspace-idle-'))
  t.after(() => rm(userData, { recursive: true, force: true }))
  const store = createWorkspaceStore({ getPath: () => userData })
  const first = store.save({ version: 1, projects: [{ id: 'first' }] })
  const idle = store.whenIdle()
  // A save IPC that lands after shutdown began waiting must still reach disk.
  const second = store.save({ version: 1, projects: [{ id: 'second' }] })
  await idle
  assert.deepEqual(JSON.parse(await readFile(join(userData, 'workspace-v1.json'), 'utf8')).projects, [{ id: 'second' }])
  await Promise.all([first, second])
  assert.deepEqual((await readdir(userData)).filter(name => name.endsWith('.tmp')), [])
})

test('atomic rename retries transient Windows locks but not other failures', async () => {
  let calls = 0
  const flaky = async () => { if (++calls < 3) throw Object.assign(new Error('locked'), { code: 'EPERM' }) }
  await renameWithRetry('a', 'b', { renameFile: flaky, platform: 'win32' })
  assert.equal(calls, 3)

  calls = 0
  await assert.rejects(renameWithRetry('a', 'b', { renameFile: flaky, platform: 'linux' }), { code: 'EPERM' })
  assert.equal(calls, 1)

  calls = 0
  const missing = async () => { calls++; throw Object.assign(new Error('gone'), { code: 'ENOENT' }) }
  await assert.rejects(renameWithRetry('a', 'b', { renameFile: missing, platform: 'win32' }), { code: 'ENOENT' })
  assert.equal(calls, 1)

  calls = 0
  const stuck = async () => { calls++; throw Object.assign(new Error('locked'), { code: 'EBUSY' }) }
  await assert.rejects(renameWithRetry('a', 'b', { renameFile: stuck, platform: 'win32', attempts: 4 }), { code: 'EBUSY' })
  assert.equal(calls, 4)
})

test('invalid saves preserve the last readable workspace and allow subsequent writes', async t => {
  const userData = await mkdtemp(join(tmpdir(), 'vietlatex-workspace-invalid-'))
  t.after(() => rm(userData, { recursive: true, force: true }))
  const store = createWorkspaceStore({ getPath: () => userData })
  const original = { version: 1, projects: [{ id: 'original' }] }
  await store.save(original)
  for (const invalid of [{ version: 1 }, { version: 1, projects: [] }, { version: 1, projects: 'broken' }]) {
    await assert.rejects(async () => store.save(invalid), /không hợp lệ/)
    assert.deepEqual(await store.load(), original)
  }
  const next = { version: 1, projects: [{ id: 'next' }] }
  await store.save(next)
  assert.deepEqual(await store.load(), next)
})

test('workspace startup removes only old atomic-write leftovers', async t => {
  const userData = await mkdtemp(join(tmpdir(), 'vietlatex-workspace-store-'))
  t.after(() => rm(userData, { recursive: true, force: true }))

  const workspace = { version: 1, projects: [{ id: 'project-1' }] }
  await writeFile(join(userData, 'workspace-v1.json'), JSON.stringify(workspace))

  const staleTemp = join(userData, `workspace-v1.json.1234.${randomUUID()}.tmp`)
  const recentTemp = join(userData, `workspace-v1.json.1234.${randomUUID()}.tmp`)
  const unrelated = join(userData, 'workspace-v1.json.notes.tmp')
  await Promise.all([writeFile(staleTemp, 'incomplete'), writeFile(recentTemp, 'still recent'), writeFile(unrelated, 'keep')])
  const old = new Date(Date.now() - 48 * 60 * 60 * 1000)
  await utimes(staleTemp, old, old)

  const store = createWorkspaceStore({ getPath: () => userData })
  assert.deepEqual(await store.load(), workspace)
  await assert.rejects(access(staleTemp), { code: 'ENOENT' })
  await access(recentTemp)
  await access(unrelated)
})

test('workspace and recovery snapshots are private and incomplete backups are never selected', async t => {
  const userData = await mkdtemp(join(tmpdir(), 'vietlatex-workspace-backups-'))
  t.after(() => rm(userData, { recursive: true, force: true }))
  const store = createWorkspaceStore({ getPath: () => userData })
  const workspace = { version: 1, projects: [{ id: 'private-project' }] }
  await store.save(workspace)
  const backup = await store.backup()
  assert.deepEqual(await store.readBackup(backup.id), workspace)
  if (process.platform !== 'win32') {
    assert.equal((await stat(join(userData, 'workspace-v1.json'))).mode & 0o777, 0o600)
    assert.equal((await stat(join(userData, 'backups', backup.id))).mode & 0o777, 0o600)
    assert.equal((await stat(join(userData, 'backups'))).mode & 0o777, 0o700)
  }
  const unfinished = join(userData, 'backups', `snapshot-${Date.now() + 1000}-${randomUUID()}.json.tmp`)
  await writeFile(unfinished, '{"version":')
  assert.deepEqual((await store.listBackups()).map(entry => entry.id), [backup.id])
  assert.deepEqual((await readdir(join(userData, 'backups'))).filter(name => name.endsWith('.tmp')), [basename(unfinished)])
  await writeFile(join(userData, 'workspace-v1.json'), 'broken')
  const recovered = await store.load()
  assert.deepEqual(recovered.projects, workspace.projects)
  assert.match(recovered.recoveryMessage, /khôi phục/)
})

test('recovery listings ignore non-file snapshots instead of following damaged entries', async t => {
  const userData = await mkdtemp(join(tmpdir(), 'vietlatex-workspace-invalid-backup-'))
  t.after(() => rm(userData, { recursive: true, force: true }))
  const store = createWorkspaceStore({ getPath: () => userData })
  const id = `snapshot-${Date.now()}-${randomUUID()}.json`
  const backupDirectory = join(userData, 'backups', id)
  const { mkdir } = require('node:fs/promises')
  await mkdir(backupDirectory, { recursive: true })
  await writeFile(join(backupDirectory, 'workspace-v1.json'), JSON.stringify({ version: 1, projects: [{ id: 'not-a-snapshot' }] }))

  assert.deepEqual(await store.listBackups(), [])
  await assert.rejects(store.readBackup(id), /Dữ liệu không gian làm việc không hợp lệ/)

  await writeFile(join(userData, 'workspace-v1.json'), 'broken')
  await assert.rejects(store.load(), /Không đọc được không gian làm việc/)
  await access(join(backupDirectory, 'workspace-v1.json'))
})

test('recovery listings and reads reject backup links that are not regular files', async t => {
  const userData = await mkdtemp(join(tmpdir(), 'vietlatex-workspace-backup-symlink-'))
  t.after(() => rm(userData, { recursive: true, force: true }))
  const store = createWorkspaceStore({ getPath: () => userData })
  await store.save({ version: 1, projects: [{ id: 'real-snapshot' }] })
  const real = await store.backup()
  const backupDirectory = join(userData, 'backups')
  const alias = `snapshot-${Date.now()}-${randomUUID()}.json`
  try {
    const target = process.platform === 'win32' ? backupDirectory : join(backupDirectory, real.id)
    await symlink(target, join(backupDirectory, alias), process.platform === 'win32' ? 'junction' : 'file')
  } catch (error) {
    if (['EPERM', 'EACCES', 'ENOTSUP'].includes(error.code)) return t.skip('File symlinks are unavailable in this environment')
    throw error
  }

  const entries = await store.listBackups()
  assert.deepEqual(entries.map(entry => entry.id), [real.id])
  await assert.rejects(store.readBackup(alias), /Dữ liệu không gian làm việc không hợp lệ/)
  assert.deepEqual(await store.readBackup(real.id), { version: 1, projects: [{ id: 'real-snapshot' }] })
})

test('a failing periodic backup never blocks saving', async t => {
  const userData = await mkdtemp(join(tmpdir(), 'vietlatex-workspace-backupfail-'))
  t.after(() => rm(userData, { recursive: true, force: true }))
  const store = createWorkspaceStore({ getPath: () => userData })
  await store.save({ version: 1, projects: [{ id: 'first' }] })
  // A plain file where the backups folder belongs makes every backup fail.
  await rm(join(userData, 'backups'), { recursive: true, force: true })
  await writeFile(join(userData, 'backups'), 'not a folder')
  const originalError = console.error
  console.error = () => {}
  t.after(() => { console.error = originalError })
  for (const id of ['second', 'third']) {
    await store.save({ version: 1, projects: [{ id }] })
    assert.deepEqual(JSON.parse(await readFile(join(userData, 'workspace-v1.json'), 'utf8')).projects, [{ id }])
  }
})

test('workspace startup removes old interrupted backup copies', async t => {
  const userData = await mkdtemp(join(tmpdir(), 'vietlatex-workspace-backuptemp-'))
  t.after(() => rm(userData, { recursive: true, force: true }))
  const store = createWorkspaceStore({ getPath: () => userData })
  await store.save({ version: 1, projects: [{ id: 'kept' }] })
  const { mkdir } = require('node:fs/promises')
  await mkdir(join(userData, 'backups'), { recursive: true })
  const old = join(userData, 'backups', `snapshot-1-${randomUUID()}.json.tmp`)
  const fresh = join(userData, 'backups', `snapshot-2-${randomUUID()}.json.tmp`)
  await writeFile(old, '{}')
  await writeFile(fresh, '{}')
  const dayAgo = new Date(Date.now() - 25 * 60 * 60 * 1000)
  await utimes(old, dayAgo, dayAgo)
  assert.deepEqual((await createWorkspaceStore({ getPath: () => userData }).load()).projects, [{ id: 'kept' }])
  await assert.rejects(access(old), { code: 'ENOENT' })
  await access(fresh)
})
