// "PDF ở cửa sổ riêng": shows the compiled PDF in its own window (for a second
// monitor) with Chromium's built-in viewer. The window loads a per-session temp
// copy of the bytes from disk; it has no preload and can reach no IPC.
const { mkdirSync, readdirSync, rmSync, statSync } = require('node:fs')
const { rm, writeFile } = require('node:fs/promises')
const { join, sep } = require('node:path')
const { randomUUID } = require('node:crypto')

const MAX_PDF_WINDOW_BYTES = 100 * 1024 * 1024
const MAX_TITLE_LENGTH = 120
const DEFAULT_TITLE = 'Tài liệu'
const TEMP_PREFIX = 'vietlatex-pdf-window-'
// Folders a crash can leave behind: this window's and those of pdf-engine.cjs.
const STALE_PREFIXES = [TEMP_PREFIX, 'vietlatex-pdf-engine-']
const STALE_TEMP_MS = 24 * 60 * 60 * 1000
const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d] // %PDF-

// Accepts what crosses IPC (ArrayBuffer or any typed-array view) and returns a
// Uint8Array over the same memory. Throws a user-facing error otherwise.
function toPdfBytes(value, { maxBytes = MAX_PDF_WINDOW_BYTES } = {}) {
  let bytes
  if (value instanceof ArrayBuffer || Object.prototype.toString.call(value) === '[object ArrayBuffer]') bytes = new Uint8Array(value)
  else if (ArrayBuffer.isView(value)) bytes = new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
  else throw new Error('Dữ liệu PDF không hợp lệ.')
  if (bytes.byteLength === 0) throw new Error('Tệp PDF trống.')
  if (bytes.byteLength > maxBytes) throw new Error(`Tệp PDF vượt quá ${Math.round(maxBytes / 1024 / 1024)} MB.`)
  if (bytes.byteLength < PDF_MAGIC.length || PDF_MAGIC.some((byte, index) => bytes[index] !== byte)) throw new Error('Dữ liệu không phải tệp PDF.')
  return bytes
}

function sanitizePdfWindowTitle(value) {
  const text = typeof value === 'string' ? value : ''
  // Control/format characters (incl. bidi overrides) could disguise the title.
  // eslint-disable-next-line no-control-regex
  const cleaned = text.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, ' ').replace(/\s+/g, ' ').trim()
  if (!cleaned) return DEFAULT_TITLE
  const characters = Array.from(cleaned)
  return characters.length > MAX_TITLE_LENGTH ? `${characters.slice(0, MAX_TITLE_LENGTH - 1).join('').trimEnd()}…` : cleaned
}

const pdfWindowTitle = value => `PDF — ${sanitizePdfWindowTitle(value)}`

// One folder per app session under the OS temp directory; each update gets a
// fresh file name so Chromium never shows a cached or half-written copy.
function createPdfTempStore({ root, pid = process.pid, id = randomUUID } = {}) {
  if (typeof root !== 'string' || !root) throw new Error('Thiếu thư mục tạm cho PDF.')
  const directory = join(root, `${TEMP_PREFIX}${pid}-${id().slice(0, 8)}`)
  let counter = 0
  return {
    directory,
    async write(bytes) {
      mkdirSync(directory, { recursive: true })
      counter += 1
      const filePath = join(directory, `preview-${counter}-${id().slice(0, 8)}.pdf`)
      await writeFile(filePath, Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength), { flag: 'wx' })
      return filePath
    },
    // Windows can hold the file briefly while the viewer reads it; a leftover is
    // removed with the folder when the window closes or the app quits.
    remove(filePath) {
      if (!filePath || !isPdfTempFile(directory, filePath)) return Promise.resolve()
      return rm(filePath, { force: true, maxRetries: 2 }).catch(() => {})
    },
    cleanup() {
      return rm(directory, { recursive: true, force: true, maxRetries: 3 }).catch(() => {})
    },
    cleanupSync() {
      try { rmSync(directory, { recursive: true, force: true, maxRetries: 3 }) } catch { /* best effort at quit */ }
    },
  }
}

function isPdfTempFile(directory, filePath) {
  return typeof filePath === 'string' && filePath.startsWith(directory + sep) && filePath.endsWith('.pdf')
}

// A crash or forced kill skips cleanup; remove such folders on the next start.
// Only folders older than a day, so a concurrently running copy is never hit.
function sweepStalePdfTempDirs(root, { now = Date.now(), maxAgeMs = STALE_TEMP_MS, keep } = {}) {
  let entries
  try { entries = readdirSync(root, { withFileTypes: true }) } catch { return [] }
  const removed = []
  for (const entry of entries) {
    if (!entry.isDirectory() || !STALE_PREFIXES.some(prefix => entry.name.startsWith(prefix))) continue
    const path = join(root, entry.name)
    if (path === keep) continue
    try {
      if (now - statSync(path).mtimeMs < maxAgeMs) continue
      rmSync(path, { recursive: true, force: true, maxRetries: 2 })
      removed.push(path)
    } catch { /* in use or already gone */ }
  }
  return removed
}

// Keeps remembered bounds only when they are still visible on some display
// (a second monitor may have been unplugged since).
function restorableBounds(saved, workAreas) {
  if (!saved || ![saved.x, saved.y, saved.width, saved.height].every(Number.isFinite)) return null
  if (saved.width < 200 || saved.height < 200) return null
  const visible = (workAreas || []).some(area => {
    const width = Math.min(saved.x + saved.width, area.x + area.width) - Math.max(saved.x, area.x)
    const height = Math.min(saved.y + saved.height, area.y + area.height) - Math.max(saved.y, area.y)
    return width >= 120 && height >= 80
  })
  return visible ? { x: saved.x, y: saved.y, width: saved.width, height: saved.height } : null
}

function defaultBounds(workArea) {
  const width = Math.max(480, Math.min(960, Math.round(workArea.width * 0.5)))
  const height = Math.max(480, Math.min(1200, Math.round(workArea.height * 0.92)))
  return { width: Math.min(width, workArea.width), height: Math.min(height, workArea.height) }
}

// Reads the page the user is on from Chromium's viewer so a reload can return
// there. Best effort: the viewer's internals are not a public API.
async function currentViewerPage(webContents, timeoutMs = 400) {
  try {
    const frames = webContents.mainFrame?.framesInSubtree || []
    const viewer = frames.find(frame => /^chrome-extension:\/\//.test(frame.url || ''))
    if (!viewer) return null
    const read = viewer.executeJavaScript('(() => { const v = globalThis.viewer; const p = v && v.viewport && v.viewport.getMostVisiblePage && v.viewport.getMostVisiblePage(); return Number.isInteger(p) ? p : null })()')
    const page = await Promise.race([read, new Promise(resolve => setTimeout(resolve, timeoutMs, null))])
    return Number.isInteger(page) && page >= 0 ? page + 1 : null
  } catch { return null }
}

function createPdfWindowController({ BrowserWindow, screen, tempStore, platform = process.platform, onClosed = () => {}, readPage = currentViewerPage }) {
  let window = null
  let currentFile = null
  let savedBounds = null
  let queue = Promise.resolve()
  let disposed = false
  const silent = new WeakSet()

  const alive = () => Boolean(window && !window.isDestroyed())
  const rememberBounds = target => { try { savedBounds = target.getNormalBounds() } catch { /* destroyed */ } }

  function create() {
    const workAreas = screen.getAllDisplays().map(display => display.workArea)
    const restored = restorableBounds(savedBounds, workAreas)
    const size = restored || defaultBounds(screen.getPrimaryDisplay().workArea)
    const created = new BrowserWindow({
      ...size,
      minWidth: 360,
      minHeight: 360,
      show: false,
      autoHideMenuBar: true,
      backgroundColor: '#525659',
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webSecurity: true,
        plugins: true,
        spellcheck: false,
        devTools: false,
      },
    })
    if (platform !== 'darwin') created.setMenu?.(null)
    const contents = created.webContents
    // Links inside the PDF and window.open lead nowhere: the window only ever
    // shows the temp file main loaded into it.
    contents.setWindowOpenHandler(() => ({ action: 'deny' }))
    contents.on('will-navigate', event => event.preventDefault())
    contents.on('will-redirect', event => event.preventDefault())
    // macOS gets Cmd+W from the Window menu; Windows has no menu bar here.
    if (platform !== 'darwin') {
      contents.on('before-input-event', (event, input) => {
        if (input.type === 'keyDown' && input.control && !input.alt && !input.shift && String(input.key).toLowerCase() === 'w') {
          event.preventDefault()
          created.close()
        }
      })
    }
    created.on('page-title-updated', event => event.preventDefault())
    created.on('close', () => rememberBounds(created))
    created.on('closed', () => {
      if (window !== created) return
      window = null
      const file = currentFile
      currentFile = null
      void tempStore.remove(file)
      if (!disposed && !silent.has(created)) onClosed()
    })
    return created
  }

  async function display(bytes, title) {
    if (disposed) throw new Error('Ứng dụng đang thoát.')
    const fresh = !alive()
    if (fresh) window = create()
    const target = window
    const page = fresh ? null : await readPage(target.webContents)
    const filePath = await tempStore.write(bytes)
    if (target.isDestroyed()) { void tempStore.remove(filePath); return }
    target.setTitle(pdfWindowTitle(title))
    const previous = currentFile
    currentFile = filePath
    try {
      await target.loadFile(filePath, page ? { hash: `page=${page}` } : undefined)
    } catch (error) {
      // ERR_ABORTED: a newer load or a close replaced this one.
      if (error?.code !== 'ERR_ABORTED' && !target.isDestroyed()) throw error
    } finally {
      if (previous && previous !== currentFile) void tempStore.remove(previous)
    }
    if (fresh && !target.isDestroyed()) {
      target.show()
      target.focus()
    }
  }

  return {
    async show(value, title) {
      const bytes = toPdfBytes(value)
      const run = queue.then(() => display(bytes, title))
      queue = run.catch(() => {})
      return run
    },
    close() {
      if (alive()) window.close()
      return Promise.resolve()
    },
    isOpen: alive,
    // Main window closed or the app quits: no 'closed' event to the renderer.
    dispose() {
      disposed = true
      if (alive()) { silent.add(window); window.destroy() }
      window = null
      tempStore.cleanupSync()
    },
    closeWithMainWindow() {
      if (alive()) { rememberBounds(window); silent.add(window); window.destroy() }
      window = null
      void tempStore.cleanup()
    },
  }
}

module.exports = {
  MAX_PDF_WINDOW_BYTES,
  TEMP_PREFIX,
  toPdfBytes,
  sanitizePdfWindowTitle,
  pdfWindowTitle,
  createPdfTempStore,
  sweepStalePdfTempDirs,
  restorableBounds,
  defaultBounds,
  createPdfWindowController,
}
