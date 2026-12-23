const { mkdir, readFile, readdir, rm, stat } = require('node:fs/promises')
const { join } = require('node:path')
const { writePdfFile } = require('./pdf-file.cjs')

// Keeps the last PDF compiled for each document so reopening the app shows it
// at once instead of an empty pane (opening no longer compiles). Entries are
// keyed by task id and carry the SHA-256 of the compile input that produced
// them; the renderer decides whether the PDF is current or only a stale preview.
const TASK_ID = /^[A-Za-z0-9_-]{1,128}$/
const INPUT_KEY = /^[a-f0-9]{64}$/
const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d] // %PDF-

function createPdfCache({ directory, maxEntries = 40, maxBytes = 300 * 1024 * 1024, maxFileBytes = 60 * 1024 * 1024 } = {}) {
  if (!directory) throw new Error('pdf cache needs a directory')
  const paths = taskId => ({ pdf: join(directory, `${taskId}.pdf`), meta: join(directory, `${taskId}.json`) })
  let queue = Promise.resolve()
  // Writes and pruning are serialized so a quick second compile never races the first.
  const serial = task => { const next = queue.then(task, task); queue = next.catch(() => {}); return next }

  async function prune() {
    const names = await readdir(directory).catch(() => [])
    const entries = []
    for (const name of names) {
      if (!name.endsWith('.json')) continue
      const taskId = name.slice(0, -5)
      if (!TASK_ID.test(taskId)) continue
      try {
        const meta = JSON.parse(await readFile(join(directory, name), 'utf8'))
        const size = (await stat(paths(taskId).pdf)).size
        entries.push({ taskId, savedAt: Number(meta.savedAt) || 0, size })
      } catch { await remove(taskId) }
    }
    entries.sort((a, b) => b.savedAt - a.savedAt)
    let total = 0
    for (const [index, entry] of entries.entries()) {
      total += entry.size
      if (index >= maxEntries || total > maxBytes) await remove(entry.taskId)
    }
  }

  async function remove(taskId) {
    if (!TASK_ID.test(taskId)) return
    const { pdf, meta } = paths(taskId)
    await Promise.all([rm(meta, { force: true }), rm(pdf, { force: true })])
  }

  return {
    // Drops the PDFs of documents that are no longer in the workspace.
    retain(taskIds) {
      const keep = new Set(taskIds)
      return serial(async () => {
        for (const name of await readdir(directory).catch(() => [])) {
          const taskId = /^(.+)\.(?:pdf|json)$/.exec(name)?.[1]
          if (taskId && !keep.has(taskId)) await remove(taskId)
        }
      })
    },
    put(taskId, key, bytes) {
      if (!TASK_ID.test(String(taskId)) || !INPUT_KEY.test(String(key))) return Promise.resolve(false)
      if (!(bytes instanceof Uint8Array) || bytes.byteLength < 8 || bytes.byteLength > maxFileBytes) return Promise.resolve(false)
      if (!PDF_MAGIC.every((value, index) => bytes[index] === value)) return Promise.resolve(false)
      return serial(async () => {
        await mkdir(directory, { recursive: true })
        const { pdf, meta } = paths(taskId)
        // The metadata goes last: a reader that finds it can trust the PDF beside it.
        await rm(meta, { force: true })
        await writePdfFile(pdf, bytes)
        await writePdfFile(meta, new TextEncoder().encode(JSON.stringify({ key, size: bytes.byteLength, savedAt: Date.now() })))
        await prune()
        return true
      })
    },
    async get(taskId) {
      if (!TASK_ID.test(String(taskId))) return null
      await queue
      const { pdf, meta } = paths(taskId)
      try {
        const info = JSON.parse(await readFile(meta, 'utf8'))
        if (!INPUT_KEY.test(String(info.key))) return null
        const bytes = new Uint8Array(await readFile(pdf))
        if (bytes.byteLength !== info.size || !PDF_MAGIC.every((value, index) => bytes[index] === value)) return null
        return { key: info.key, bytes }
      } catch { return null }
    },
  }
}

module.exports = { createPdfCache }
