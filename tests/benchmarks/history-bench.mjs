// Opening the history of a document: 41 snapshots of 10 documents and 32
// pictures (15 MB), as the page asks for it and turns it into versions.
//   node scripts/build-backend.mjs; node tests/benchmarks/history-bench.mjs
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdtemp, rm, stat } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { documentVersion } from '../../src/services/workspace/DocumentHistory.js'
import { openStored } from '../../src/services/workspace/StoredFiles.js'

const require = createRequire(import.meta.url)
const { createDatabaseClient } = require('../../electron/storage/database-client.cjs')
const { createWorkspaceDatabase } = require('../../electron/storage/workspace-database.cjs')
const { createWorkspaceStore } = require('../../electron/storage/workspace-store.cjs')
const { createRecoveryJournal } = require('../../electron/storage/recovery-journal.cjs')

const folder = await mkdtemp(join(tmpdir(), 'vietlatex-history-bench-'))
const app = { getPath: () => folder }
const client = createDatabaseClient({ executable: resolve('build/backend', process.platform === 'win32' ? 'vietlatex-store.exe' : 'vietlatex-store'), folder })
const database = createWorkspaceDatabase({ client, files: createWorkspaceStore(app), journal: createRecoveryJournal(app) })
const words = 'Phương trình vi phân mô tả sự thay đổi của hệ theo thời gian và được dùng rộng rãi trong vật lý'.split(' ')
const paragraph = seed => ({ type: 'paragraph', content: [{ type: 'text', text: Array.from({ length: 60 }, (_, word) => words[(seed * 7 + word * (seed % 5 + 1)) % words.length]).join(' ') }] })
const picture = () => ({ type: 'imageBlock', attrs: { src: `data:image/png;base64,${Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), randomBytes(345_000)]).toString('base64')}` } })
const tasks = Array.from({ length: 10 }, (_, number) => ({ id: `d${number}`, title: `Tài liệu ${number}`, updatedAt: 1, assets: [], sourceDraft: '', document: { type: 'doc', content: [...Array.from({ length: 120 }, (_, index) => paragraph(index)), ...Array.from({ length: number < 2 ? 4 : 3 }, picture)] } }))
const time = async work => { const started = performance.now(), value = await work(); return [Math.round((performance.now() - started) * 10) / 10, value] }

try {
  await database.load()
  const workspace = { version: 1, projects: [{ id: 'p', name: 'Đo', tasks }] }
  await database.save(JSON.stringify(workspace), true)
  const taken = []
  for (let index = 0; index < 41; index++) {
    tasks[0].document.content[index] = paragraph(1000 + index)
    tasks[0].updatedAt = index + 2
    await database.save(JSON.stringify({ ...workspace, savedAt: new Date(index * 1000).toISOString(), projects: [{ ...workspace.projects[0], tasks: [tasks[0], ...tasks.slice(1).map(task => task.id)] }] }), false)
    const [spent, { id }] = await time(() => database.backup())
    await database.setPinned(id, true)
    taken.push(spent)
  }
  const [listMs, list] = await time(() => database.listBackups())
  const [askMs, history] = await time(() => database.documentHistory('d0', ''))
  const [decodeMs, versions] = await time(() => Object.values(openStored(history).versions))
  const [versionMs, entries] = await time(() => versions.map(documentVersion))
  const parseMs = Math.round((decodeMs + versionMs) * 10) / 10
  assert.equal(list.length, 41)
  assert.equal(new Set(entries.map(entry => entry.stamp)).size, 41)
  const [copyMs] = await time(() => client.request({ action: 'copy' }))
  console.log(JSON.stringify({
    snapshots: list.length, versions: versions.length, listMs, askMs, decodeMs, versionMs, parseMs, historyMs: Math.round(listMs + askMs + parseMs),
    snapshotMs: taken.sort((a, b) => a - b)[20], copyMs, databaseMB: Math.round((await stat(join(folder, 'studio.db'))).size / 104857.6) / 10,
  }))
} finally {
  await database.close()
  await rm(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
}
