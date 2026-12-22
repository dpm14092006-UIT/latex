const assert = require('node:assert/strict')
const test = require('node:test')
const { mkdtemp, rm, readdir } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join } = require('node:path')

const fsPromises = require('node:fs/promises')
const actualOpen = fsPromises.open
const actualRename = fsPromises.rename
let fault = null
const isWorkspaceTemp = path => /workspace-v1\.json\.[^/\\]+\.tmp$/u.test(String(path))

// Install a scoped filesystem fault wrapper before loading workspace-store so its
// captured open/rename functions can fail deterministically without touching disk capacity or user files.
fsPromises.open = async (path, ...args) => {
  if (fault?.openCode && isWorkspaceTemp(path)) {
    throw Object.assign(new Error(fault.message || 'simulated disk full'), { code: fault.openCode })
  }
  const handle = await actualOpen(path, ...args)
  if (!fault?.partialWrite || !isWorkspaceTemp(path)) return handle
  const writeFile = handle.writeFile.bind(handle)
  handle.writeFile = async (data, encoding) => {
    await writeFile(String(data).slice(0, 32), encoding)
    throw Object.assign(new Error('simulated disk full after a partial write'), { code: 'ENOSPC' })
  }
  return handle
}

fsPromises.rename = async (from, to) => {
  if (fault?.renameTarget && String(to).endsWith('workspace-v1.json')) {
    fault.renameCalls++
    if (fault.renamePersistent || fault.renameCalls <= (fault.renameFailures || 0)) {
      throw Object.assign(new Error('simulated destination file lock'), { code: 'EBUSY' })
    }
  }
  return actualRename(from, to)
}

const { createWorkspaceStore } = require('../../../electron/storage/workspace-store.cjs')
fsPromises.open = actualOpen
fsPromises.rename = actualRename

const workspace = id => ({ version: 1, projects: [{ id }] })
const userDataStore = directory => createWorkspaceStore({ getPath: () => directory })
const remainingWorkspaceTemps = async directory => (await readdir(directory)).filter(name => /^workspace-v1\.json\..+\.tmp$/u.test(name))

test('a partial ENOSPC write leaves the previous snapshot intact, removes its temp and allows a later save', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'vietlatex-workspace-enospc-'))
  t.after(async () => { fault = null; await rm(directory, { recursive: true, force: true }) })
  const store = userDataStore(directory)
  const original = workspace('original')
  const next = workspace('next')
  await store.save(original)

  fault = { partialWrite: true }
  await assert.rejects(store.save(next), { code: 'ENOSPC' })
  fault = null

  assert.deepEqual(await store.load(), original)
  assert.deepEqual(await remainingWorkspaceTemps(directory), [])
  await store.save(next)
  assert.deepEqual(await store.load(), next)
})

test('workspace save retries transient rename locks and preserves the old snapshot after a persistent lock', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'vietlatex-workspace-lock-'))
  t.after(async () => { fault = null; await rm(directory, { recursive: true, force: true }) })
  const store = userDataStore(directory)
  const original = workspace('original')
  const next = workspace('next')
  await store.save(original)

  fault = { renameTarget: true, renameFailures: 2, renameCalls: 0 }
  if (process.platform === 'win32') {
    await store.save(next)
    assert.equal(fault.renameCalls, 3)
    assert.deepEqual(await store.load(), next)
  } else {
    await assert.rejects(store.save(next), { code: 'EBUSY' })
    assert.equal(fault.renameCalls, 1)
    assert.deepEqual(await store.load(), original)
  }
  fault = null

  const lockedValue = workspace('locked')
  fault = { renameTarget: true, renamePersistent: true, renameCalls: 0 }
  await assert.rejects(store.save(lockedValue), { code: 'EBUSY' })
  assert.equal(fault.renameCalls, process.platform === 'win32' ? 12 : 1)
  fault = null

  assert.deepEqual(await store.load(), process.platform === 'win32' ? next : original)
  assert.deepEqual(await remainingWorkspaceTemps(directory), [])
  await store.save(lockedValue)
  assert.deepEqual(await store.load(), lockedValue)
})
