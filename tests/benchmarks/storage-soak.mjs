// Thousands of saves in one session: does the database grow, slow down or take
// more memory? Needs the store (node scripts/build-backend.mjs):
//   node tests/benchmarks/storage-soak.mjs [--saves=10000]
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '../..')
const { createDatabaseClient } = createRequire(import.meta.url)('../../electron/storage/database-client.cjs')
const saves = Number(process.argv.find(item => item.startsWith('--saves='))?.slice(8) ?? 10_000)
const windows = process.platform === 'win32'
const folder = mkdtempSync(join(tmpdir(), 'vietlatex-soak-'))
let program
const client = createDatabaseClient({
  executable: join(root, 'build/backend', windows ? 'vietlatex-store.exe' : 'vietlatex-store'),
  folder,
  spawnProcess: (...args) => (program = spawn(...args)),
})

const words = 'Phương trình vi phân mô tả sự thay đổi của hệ theo thời gian và được dùng rộng rãi trong vật lý'.split(' ')
const block = () => ({ type: 'paragraph', content: [{ type: 'text', text: Array.from({ length: 60 }, () => words[Math.floor(Math.random() * words.length)]).join(' ') }] })
const content = Array.from({ length: 600 }, block)
const save = async (change, whole) => {
  const task = { id: 'a', title: 'a', sourceDraft: '', assets: [], updatedAt: 1, ...change }
  const text = JSON.stringify({ version: 1, savedAt: new Date().toISOString(), activeProjectId: 'p', projects: [{ id: 'p', name: 'P', tasks: [task] }] })
  const { value } = await client.request({ action: 'save', whole }, Buffer.from(text))
  return new Map(value.revisions).get('a')
}
const memory = () => Math.round(Number(windows
  ? execFileSync('powershell', ['-NoProfile', '-Command', `(Get-Process -Id ${program.pid}).PrivateMemorySize64 / 1KB`])
  : execFileSync('ps', ['-o', 'rss=', '-p', String(program.pid)])))
const size = name => existsSync(join(folder, name)) ? Math.round(statSync(join(folder, name)).size / 1024) : 0

try {
  await client.request({ action: 'load' })
  let base = await save({ document: { type: 'doc', content } }, true)
  let times = [], at = 0
  for (let n = 1; n <= saves; n++) {
    if (n % 50 === 1) at = Math.floor(Math.random() * content.length)
    content[at] = block()
    const started = performance.now()
    base = await save({ documentEdit: { base, from: at, remove: 1, size: content.length, insert: [content[at]] } }, false)
    times.push(performance.now() - started)
    // About two minutes of typing.
    if (n % 60 === 0) await client.request({ action: 'snapshot', reason: 'auto' })
    if (n % Math.ceil(saves / 5) === 0 || n === saves) {
      times.sort((a, b) => a - b)
      const [median, p99] = [0.5, 0.99].map(part => times[Math.floor(times.length * part)].toFixed(2))
      console.log(JSON.stringify({ saves: n, medianMs: median, p99Ms: p99, maxMs: times.at(-1).toFixed(1), memoryKiB: memory(), databaseKiB: size('studio.db'), walKiB: size('studio.db-wal') }))
      times = []
    }
  }
  const { body } = await client.request({ action: 'load' })
  assert.deepEqual(JSON.parse(body).projects[0].tasks[0].document.content, content)
} finally {
  await client.close()
  rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}
