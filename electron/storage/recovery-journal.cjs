const { open, readFile, rename, rm, mkdir, readdir, lstat } = require('node:fs/promises')
const { join } = require('node:path')
const { randomUUID } = require('node:crypto')
const { constants, gzip, gunzip } = require('node:zlib')
const { promisify } = require('node:util')

const gzipAsync = promisify(gzip)
const gunzipAsync = promisify(gunzip)
const MAX_WORKSPACE_BYTES = 128 * 1024 * 1024
const JOURNAL_PATTERN = /^edit-(\d{13})-([a-f0-9-]{36})\.json\.gz$/
const JOURNAL_TEMP_PATTERN = /^edit-\d{13}-[a-f0-9-]{36}\.json\.gz\.tmp$/
// Large workspaces (embedded images) cost seconds to compress. Keep the journal
// under about 5% of the time instead of rewriting them every few seconds.
const COST_INTERVAL_FACTOR = 20
const TRANSIENT_WORKSPACE_READ_CODES = new Set(['EPERM', 'EACCES', 'EBUSY', 'EIO', 'EMFILE', 'ENFILE', 'EAGAIN', 'ETIMEDOUT', 'UNKNOWN'])

function hasTransientWorkspaceReadFailure(error) {
  return TRANSIENT_WORKSPACE_READ_CODES.has(error?.cause?.code || error?.code)
}

function validWorkspace(value) {
  return Boolean(value && value.version === 1 && (Array.isArray(value.projects) && value.projects.length || !value.projects && value.document?.type === 'doc' && Array.isArray(value.document.content)))
}

function workspaceTime(value) {
  const time = Date.parse(value?.savedAt || '')
  return Number.isFinite(time) ? time : 0
}

async function syncDirectory(path) {
  let handle
  try { handle = await open(path, 'r'); await handle.sync() } catch {
    // Windows does not allow opening a directory handle; the journal file itself is synced.
  } finally { await handle?.close().catch(() => {}) }
}

function createRecoveryJournal(app, {
  intervalMs = 5_000,
  maxEntries = 24,
  maxBytes = 64 * 1024 * 1024,
  maxWorkspaceBytes = MAX_WORKSPACE_BYTES,
  now = Date.now,
  // Embedded images make up most of a large workspace. They are base64, where
  // searching for repeats costs most of the time and saves nothing.
  compress = text => gzipAsync(text, { strategy: constants.Z_HUFFMAN_ONLY, chunkSize: 1024 * 1024 }),
  decompress = gunzipAsync,
} = {}) {
  const directory = join(app.getPath('userData'), 'recovery-journal')
  let writes = Promise.resolve()
  let lastRecordedAt = 0
  let lastCostMs = 0

  async function entries() {
    let names
    try { names = await readdir(directory) } catch (error) { if (error.code === 'ENOENT') return []; throw error }
    const found = await Promise.all(names.filter(name => JOURNAL_PATTERN.test(name)).map(async name => {
      try {
        const path = join(directory, name)
        const info = await lstat(path)
        return info.isFile() ? { name, path, createdAt: Number(name.slice(5, 18)), size: info.size } : null
      } catch (error) { if (error.code === 'ENOENT') return null; throw error }
    }))
    return found.filter(Boolean).sort((a, b) => b.createdAt - a.createdAt || b.name.localeCompare(a.name))
  }

  async function prune() {
    // Writes are serialized, so any temporary file here was left by a crash.
    for (const name of await readdir(directory)) if (JOURNAL_TEMP_PATTERN.test(name)) await rm(join(directory, name), { force: true })
    const list = await entries()
    let kept = 0, bytes = 0
    for (const entry of list) {
      if (kept >= maxEntries || bytes + entry.size > maxBytes) {
        await rm(entry.path, { force: true })
        continue
      }
      kept += 1
      bytes += entry.size
    }
  }

  function record(value, { force = false, databaseGeneration } = {}) {
    if (!validWorkspace(value)) return Promise.reject(new Error('Không thể ghi nhật ký: dữ liệu không hợp lệ.'))
    const pending = writes.then(async () => {
      const recordedAt = Math.max(now(), lastRecordedAt + 1)
      if (!force && recordedAt - lastRecordedAt < Math.max(intervalMs, lastCostMs * COST_INTERVAL_FACTOR)) return { recorded: false, reason: 'throttled' }
      const started = performance.now()
      // Renderer autosave runs every few hundred milliseconds. Check the
      // checkpoint interval before serializing its full workspace snapshot.
      const generation = Number.isSafeInteger(databaseGeneration) && databaseGeneration >= 0 ? databaseGeneration : undefined
      const serialized = JSON.stringify({ version: 1, recordedAt, databaseGeneration: generation, workspace: value })
      if (Buffer.byteLength(serialized, 'utf8') > maxWorkspaceBytes + 128) return { recorded: false, reason: 'workspace-too-large' }
      await mkdir(directory, { recursive: true, mode: 0o700 })
      const compressed = await compress(serialized)
      if (compressed.byteLength > maxBytes) return { recorded: false, reason: 'journal-too-large' }
      const name = `edit-${String(recordedAt).padStart(13, '0')}-${randomUUID()}.json.gz`
      const path = join(directory, name), temporary = `${path}.tmp`
      let handle
      try {
        handle = await open(temporary, 'wx', 0o600)
        await handle.writeFile(compressed)
        await handle.sync()
        await handle.close()
        handle = null
        await rename(temporary, path)
        await syncDirectory(directory)
        lastRecordedAt = recordedAt
      } finally {
        await handle?.close().catch(() => {})
        await rm(temporary, { force: true }).catch(() => {})
      }
      await prune()
      lastCostMs = performance.now() - started
      return { recorded: true, recordedAt }
    })
    writes = pending.catch(() => {})
    return pending
  }

  async function read(entry) {
    const info = await lstat(entry.path)
    if (!info.isFile() || info.size > maxBytes) throw new Error('Nhật ký chỉnh sửa không hợp lệ.')
    const compressed = await readFile(entry.path)
    const bytes = await decompress(compressed, { maxOutputLength: maxWorkspaceBytes + 1024 * 1024 })
    const parsed = JSON.parse(bytes.toString('utf8'))
    if (parsed?.version !== 1 || !Number.isFinite(parsed.recordedAt) || !validWorkspace(parsed.workspace)) throw new Error('Nhật ký chỉnh sửa không hợp lệ.')
    return { recordedAt: parsed.recordedAt, workspace: parsed.workspace }
  }

  async function latest() {
    await writes
    for (const entry of await entries()) {
      try { return { ...await read(entry), id: entry.name, size: entry.size } } catch {
        // A damaged journal entry is not a reason to discard older recoverable entries.
      }
    }
    return null
  }

  async function recover(current) {
    const candidate = await latest()
    if (!candidate || (workspaceTime(candidate.workspace) || candidate.recordedAt) <= workspaceTime(current)) return current
    const recoveredAt = new Date(candidate.recordedAt).toLocaleString('vi-VN')
    const previousNotice = current?.recoveryMessage ? `${current.recoveryMessage} ` : ''
    return {
      ...candidate.workspace,
      recoveryMessage: `${previousNotice}Đã khôi phục các chỉnh sửa lúc ${recoveredAt} từ nhật ký sau lần lưu gần nhất.`,
    }
  }

  // The primary file is atomic and durable, so a successful save never waits for
  // its checkpoint. A failed save does: the checkpoint is then the only copy.
  async function save(value, writePrimary) {
    try {
      const saved = await writePrimary(value)
      void record(value).catch(error => console.error('Không thể ghi nhật ký khôi phục:', error))
      return saved
    } catch (error) {
      await record(value, { force: true }).catch(journalError => console.error('Không thể ghi nhật ký khôi phục:', journalError))
      throw error
    }
  }

  return { record, save, latest, recover, whenIdle: () => writes }
}

module.exports = { createRecoveryJournal, hasTransientWorkspaceReadFailure, MAX_WORKSPACE_BYTES, TRANSIENT_WORKSPACE_READ_CODES }
