const assert = require('node:assert/strict')
const test = require('node:test')
const { EventEmitter } = require('node:events')
const { existsSync } = require('node:fs')
const { mkdir, mkdtemp, readdir, readFile, rm, utimes } = require('node:fs/promises')
const { join } = require('node:path')
const { tmpdir } = require('node:os')
const {
  MAX_PDF_WINDOW_BYTES, TEMP_PREFIX, toPdfBytes, sanitizePdfWindowTitle, pdfWindowTitle,
  createPdfTempStore, sweepStalePdfTempDirs, restorableBounds, defaultBounds, createPdfWindowController,
} = require('../../../electron/documents/pdf-window.cjs')

const pdf = (text = '%PDF-1.7 body') => new TextEncoder().encode(text)

async function withDirectory(run) {
  const directory = await mkdtemp(join(tmpdir(), 'vietlatex-pdfwin-test-'))
  try { await run(directory) } finally { await rm(directory, { recursive: true, force: true }) }
}

test('accepts PDF bytes as ArrayBuffer or typed views', () => {
  const bytes = pdf()
  assert.deepEqual(toPdfBytes(bytes.buffer), bytes)
  assert.deepEqual(toPdfBytes(Buffer.from(bytes)), bytes)
  const offset = new Uint8Array([0, 0, ...bytes]).subarray(2)
  assert.deepEqual(toPdfBytes(offset), bytes)
})

test('rejects non-PDF, empty, oversized and wrong-typed input', () => {
  assert.throws(() => toPdfBytes('%PDF-1.7'), /không hợp lệ/)
  assert.throws(() => toPdfBytes(null), /không hợp lệ/)
  assert.throws(() => toPdfBytes(new Uint8Array()), /trống/)
  assert.throws(() => toPdfBytes(pdf('<html>')), /không phải tệp PDF/)
  assert.throws(() => toPdfBytes(pdf('%PDF')), /không phải tệp PDF/)
  assert.throws(() => toPdfBytes(pdf('%PDF-1.7 0123456789'), { maxBytes: 10 }), /vượt quá/)
  assert.equal(MAX_PDF_WINDOW_BYTES, 100 * 1024 * 1024)
})

test('sanitizes window titles', () => {
  assert.equal(sanitizePdfWindowTitle('  Bài   báo\nmới\t '), 'Bài báo mới')
  assert.equal(sanitizePdfWindowTitle('a\u202Efdp.exe'), 'a fdp.exe')
  assert.equal(sanitizePdfWindowTitle(''), 'Tài liệu')
  assert.equal(sanitizePdfWindowTitle(42), 'Tài liệu')
  const long = sanitizePdfWindowTitle('ư'.repeat(500))
  assert.equal(Array.from(long).length, 120)
  assert.ok(long.endsWith('…'))
  assert.equal(pdfWindowTitle(' Luận văn '), 'PDF — Luận văn')
})

test('temp store writes unique files in a session folder and cleans up', () => withDirectory(async root => {
  const store = createPdfTempStore({ root, pid: 77 })
  assert.ok(store.directory.startsWith(join(root, `${TEMP_PREFIX}77-`)))
  const first = await store.write(pdf('%PDF-1 a'))
  const second = await store.write(pdf('%PDF-1 b'))
  assert.notEqual(first, second)
  assert.match(first, /preview-1-[0-9a-f]{8}\.pdf$/)
  assert.equal(await readFile(second, 'utf8'), '%PDF-1 b')
  await store.remove(first)
  await store.remove(join(root, 'outside.pdf')) // ignored: not inside the folder
  assert.deepEqual(await readdir(store.directory), [second.slice(store.directory.length + 1)])
  await store.cleanup()
  assert.equal(existsSync(store.directory), false)
  await store.write(pdf())
  store.cleanupSync()
  assert.equal(existsSync(store.directory), false)
}))

test('sweeps only stale session folders', () => withDirectory(async root => {
  const stale = join(root, `${TEMP_PREFIX}1-aaaaaaaa`)
  const recent = join(root, `${TEMP_PREFIX}2-bbbbbbbb`)
  const engine = join(root, 'vietlatex-pdf-engine-abc123')
  const other = join(root, 'something-else')
  for (const dir of [stale, recent, engine, other]) await mkdir(dir)
  const old = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000)
  await utimes(stale, old, old)
  await utimes(engine, old, old)
  await utimes(other, old, old)
  assert.deepEqual(sweepStalePdfTempDirs(root).sort(), [engine, stale])
  assert.deepEqual((await readdir(root)).sort(), ['something-else', `${TEMP_PREFIX}2-bbbbbbbb`])
  assert.deepEqual(sweepStalePdfTempDirs(join(root, 'missing')), [])
}))

test('restores bounds only while they are on a display', () => {
  const primary = { x: 0, y: 0, width: 1920, height: 1040 }
  const second = { x: 1920, y: 0, width: 1920, height: 1040 }
  const saved = { x: 2100, y: 40, width: 900, height: 1000 }
  assert.deepEqual(restorableBounds(saved, [primary, second]), saved)
  assert.equal(restorableBounds(saved, [primary]), null)
  assert.equal(restorableBounds({ x: 0, y: 0, width: 50, height: 900 }, [primary]), null)
  assert.equal(restorableBounds(null, [primary]), null)
  assert.deepEqual(defaultBounds(primary), { width: 960, height: 957 })
  assert.deepEqual(defaultBounds({ x: 0, y: 0, width: 400, height: 400 }), { width: 400, height: 400 })
})

class FakeWindow extends EventEmitter {
  static instances = []
  constructor(options) {
    super()
    this.options = options
    this.destroyed = false
    this.loads = []
    this.shown = 0
    this.focused = 0
    this.webContents = new EventEmitter()
    this.webContents.setWindowOpenHandler = handler => { this.openHandler = handler }
    FakeWindow.instances.push(this)
  }
  isDestroyed() { return this.destroyed }
  setMenu() {}
  setTitle(title) { this.title = title }
  getNormalBounds() { return { x: 2000, y: 10, width: 800, height: 900 } }
  async loadFile(path, options) { this.loads.push({ path, options }) }
  show() { this.shown++ }
  focus() { this.focused++ }
  close() { this.emit('close'); this.destroy() }
  destroy() { if (this.destroyed) return; this.destroyed = true; this.emit('closed') }
}

const fakeScreen = {
  getAllDisplays: () => [{ workArea: { x: 0, y: 0, width: 1920, height: 1040 } }, { workArea: { x: 1920, y: 0, width: 1920, height: 1040 } }],
  getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1040 } }),
}

test('controller opens once, updates in place, blocks navigation and reports user close', () => withDirectory(async root => {
  FakeWindow.instances = []
  let closed = 0
  const tempStore = createPdfTempStore({ root })
  const controller = createPdfWindowController({ BrowserWindow: FakeWindow, screen: fakeScreen, tempStore, platform: 'win32', onClosed: () => closed++, readPage: async () => 3 })

  await assert.rejects(controller.show(pdf('nope'), 'x'), /không phải tệp PDF/)
  assert.equal(FakeWindow.instances.length, 0)

  await controller.show(pdf(), 'Bài 1')
  const [win] = FakeWindow.instances
  assert.equal(win.options.webPreferences.sandbox, true)
  assert.equal(win.options.webPreferences.contextIsolation, true)
  assert.equal(win.options.webPreferences.nodeIntegration, false)
  assert.equal(win.options.webPreferences.plugins, true)
  assert.equal(win.options.webPreferences.preload, undefined)
  assert.equal(win.title, 'PDF — Bài 1')
  assert.equal(win.shown, 1)
  assert.equal(win.focused, 1)
  assert.equal(win.loads[0].options, undefined)
  assert.deepEqual(win.openHandler({ url: 'https://example.com' }), { action: 'deny' })
  let prevented = false
  win.webContents.emit('will-navigate', { preventDefault: () => { prevented = true } }, 'https://example.com')
  assert.ok(prevented)

  await controller.show(pdf('%PDF-1.7 v2'), 'Bài 1 (sửa)')
  assert.equal(FakeWindow.instances.length, 1)
  assert.equal(win.title, 'PDF — Bài 1 (sửa)')
  assert.equal(win.shown, 1, 'updates do not steal focus')
  assert.deepEqual(win.loads[1].options, { hash: 'page=3' })
  // The previous file is deleted in the background; a busy machine needs longer.
  for (let wait = 0; wait < 100 && (await readdir(tempStore.directory)).length > 1; wait++) await new Promise(resolve => setTimeout(resolve, 20))
  assert.deepEqual(await readdir(tempStore.directory), [win.loads[1].path.slice(tempStore.directory.length + 1)])

  // Ctrl+W closes on Windows (no menu bar there).
  let keyPrevented = false
  win.webContents.emit('before-input-event', { preventDefault: () => { keyPrevented = true } }, { type: 'keyDown', control: true, key: 'w' })
  assert.ok(keyPrevented)
  assert.equal(closed, 1)
  assert.equal(controller.isOpen(), false)

  // Reopen uses the remembered (still visible) bounds.
  await controller.show(pdf(), 'Bài 2')
  assert.equal(FakeWindow.instances[1].options.x, 2000)
  assert.equal(FakeWindow.instances[1].options.width, 800)

  controller.closeWithMainWindow()
  assert.equal(closed, 1, 'closing with the main window is not reported')
  for (let wait = 0; wait < 100 && existsSync(tempStore.directory); wait++) await new Promise(resolve => setTimeout(resolve, 20))
  assert.equal(existsSync(tempStore.directory), false)

  await controller.show(pdf(), 'Bài 3')
  controller.dispose()
  assert.equal(closed, 1)
  assert.equal(existsSync(tempStore.directory), false)
  await assert.rejects(controller.show(pdf(), 'x'), /đang thoát/)
}))
