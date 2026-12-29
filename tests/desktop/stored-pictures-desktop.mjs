/* global document, window */
// The page holds pictures and attached files by name. Everything that leaves
// the app still has to carry the files themselves.
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { crc32, deflateSync } from 'node:zlib'
import { strFromU8, unzipSync } from 'fflate'
import { _electron as electron } from 'playwright'
import { createProject, createTask } from '../../src/services/workspace/WorkspaceData.js'
import { primaryKey } from '../support/platform-keys.mjs'
import { openMenu } from '../support/sheet-ui.mjs'
import { savedWorkspace } from '../support/saved-workspace.mjs'
import { isAppPage } from '../support/app-page.mjs'

function png(width, height, shade) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]), out = Buffer.alloc(body.length + 8)
    out.writeUInt32BE(data.length); body.copy(out, 4); out.writeUInt32BE(crc32(body), body.length + 4)
    return out
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width); header.writeUInt32BE(height, 4); header.set([8, 0], 8)
  const rows = Buffer.concat(Array.from({ length: height }, () => Buffer.concat([Buffer.from([0]), Buffer.alloc(width, shade)])))
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))])
}

const profile = await mkdtemp(join(tmpdir(), 'vietlatex-pictures-'))
const old = png(40, 30, 90).toString('base64')
const attached = Buffer.from('a,b\n1,2\n').toString('base64')
const project = createProject('Ảnh', {
  ...createTask('Ảnh', { type: 'doc', content: [
    { type: 'paragraph', content: [{ type: 'text', text: 'Trước ảnh' }] },
    { type: 'imageBlock', attrs: { src: `data:image/png;base64,${old}`, alt: 'cũ', filename: 'old.png' } },
    { type: 'paragraph', content: [{ type: 'text', text: 'Sau ảnh' }] },
  ] }),
  assets: [{ filename: 'data.csv', data: attached }],
})
await writeFile(join(profile, 'workspace-v1.json'), JSON.stringify({ version: 1, savedAt: '2026-01-01T00:00:00.000Z', projects: [project], activeProjectId: project.id, mode: 'write', activeTab: 'write' }))
const env = { ...process.env, VIETLATEX_USER_DATA: profile, VIETLATEX_TEST_PACKAGED_RENDERER: 'true', VIETLATEX_TEST_HIDE_WINDOW: 'true', VIETLATEX_DISABLE_UPDATE_CHECK: 'true' }
delete env.ELECTRON_RUN_AS_NODE
let app
const errors = []
async function open() {
  app = await electron.launch({ ...(process.env.DESKTOP_EXE ? { executablePath: process.env.DESKTOP_EXE } : { args: ['.'] }), env, timeout: 45_000 })
  let page
  for (let i = 0; !page && i < 300; i++) { page = app.windows().find(isAppPage); if (!page) await delay(50) }
  page.setDefaultTimeout(20_000)
  page.on('pageerror', error => errors.push(error.message))
  await page.locator('.tiptap').waitFor()
  return page
}
async function close() {
  const exit = new Promise(resolve => app.process().once('exit', resolve))
  await app.evaluate(({ app }) => app.quit())
  await exit
  app = null
}
async function download(page, item, suffix) {
  await openMenu(page, 'file')
  await page.getByRole('menuitem', { name: /^Tải xuống/ }).click()
  await page.getByRole('menuitem', { name: item }).click()
  for (let i = 0; i < 300; i++) {
    const found = await app.evaluate((_, suffix) => globalThis.testDownloads.find(item => item.path.endsWith(suffix)), suffix)
    if (found) { assert.equal(found.state, 'completed'); return readFile(found.path) }
    await delay(100)
  }
  throw new Error(`Không tải được ${suffix}: ${await page.locator('body').innerText().then(text => text.slice(-400))}`)
}
const shown = page => page.waitForFunction(() => [...document.querySelectorAll('.latex-image-figure img')].every(image => { image.scrollIntoView(); return image.complete && image.naturalWidth > 0 }))
const names = async page => {
  const { storedFiles, ...workspace } = await savedWorkspace(page)
  const { document, assets } = workspace.projects[0].tasks[0]
  return { files: storedFiles, sources: document.content.filter(node => node.type === 'imageBlock').map(node => node.attrs.src), assets, whole: JSON.stringify(workspace) }
}

try {
  let page = await open()
  await app.evaluate(({ app, session }) => {
    globalThis.testDownloads = []
    session.defaultSession.on('will-download', (_event, item) => {
      const path = `${app.getPath('userData')}/${item.getFilename()}`
      item.setSavePath(path)
      item.once('done', (_event, state) => globalThis.testDownloads.push({ path, state }))
    })
  })
  await shown(page)
  assert.equal(await page.locator('.latex-image-figure img').first().evaluate(image => image.naturalWidth), 40)

  // A new picture gets a name at once.
  await page.locator('.tiptap p').last().click()
  await page.locator('input[type=file][accept="image/*"]').setInputFiles({ name: 'new.png', mimeType: 'image/png', buffer: png(64, 48, 200) })
  await page.locator('.latex-image-figure').nth(1).waitFor()
  await shown(page)
  let saved
  for (let i = 0; i < 100 && saved?.sources.length !== 2; i++) { await delay(100); saved = await names(page) }
  assert.equal(saved.sources.length, 2)
  for (const source of saved.sources) assert.match(source, /^picture:[0-9a-f]{64}$/)
  assert.match(saved.assets[0].data, /^file:[0-9a-f]{64}$/)
  assert.ok(!saved.whole.includes('base64'))
  assert.deepEqual(saved.files.map(file => file.slice(2)).sort().slice(-2), [['image/png', 40, 30], ['image/png', 64, 48]])

  // Copying carries the picture itself, and pasting it here keeps the name.
  await page.locator('.tiptap p').first().click()
  await page.locator('.tiptap').press(`${primaryKey}+a`)
  const copied = await page.locator('.tiptap').evaluate(element => {
    const clipboardData = new window.DataTransfer()
    element.dispatchEvent(new window.ClipboardEvent('copy', { clipboardData, bubbles: true, cancelable: true }))
    return clipboardData.getData('text/html')
  })
  assert.ok(copied.includes(`data:image/png;base64,${old}`), copied.slice(0, 500))
  assert.ok(!copied.includes('src="vietlatex:'))
  await page.locator('.tiptap p').last().click()
  await page.locator('.tiptap').evaluate((element, html) => {
    const clipboardData = new window.DataTransfer()
    clipboardData.setData('text/html', html)
    element.dispatchEvent(new window.ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))
  }, copied)
  await page.locator('.latex-image-figure').nth(3).waitFor()
  for (let i = 0; i < 100 && saved.sources.length !== 4; i++) { await delay(100); saved = await names(page) }
  assert.equal(new Set(saved.sources).size, 2, saved.sources.map(source => source.slice(0, 40)).join())

  const word = unzipSync(await download(page, /^Word/, '.docx'))
  assert.ok(Object.entries(word).some(([name, bytes]) => name.startsWith('word/media/') && Buffer.from(bytes).toString('base64') === old))
  const latex = unzipSync(await download(page, /^LaTeX kèm ảnh/, '.zip'))
  assert.ok(Object.values(latex).some(bytes => Buffer.from(bytes).toString('base64') === old))
  assert.ok(Object.entries(latex).some(([name, bytes]) => name.endsWith('data.csv') && strFromU8(bytes) === 'a,b\n1,2\n'))
  assert.ok((await download(page, /^Markdown/, '.md')).toString().includes(old.slice(0, 60)))
  const backup = Object.values(unzipSync(await download(page, /^Gói sao lưu/, '.vls'))).map(bytes => strFromU8(bytes)).join('')
  assert.ok(backup.includes(old) && backup.includes(attached))
  assert.ok(!/"(?:picture|file):[0-9a-f]{64}"/.test(backup))

  await page.getByTestId('layout-split').click()
  await page.getByTestId('pdf-update').click()
  await page.waitForFunction(() => !document.querySelector('[data-testid="export-pdf"]').disabled, undefined, { timeout: 60_000 })
  await close()

  // Older versions find the files themselves; this one opens with names again.
  const older = await readFile(join(profile, 'workspace-v1.json'), 'utf8')
  assert.ok(older.includes(old) && older.includes(attached))
  page = await open()
  await shown(page)
  assert.equal(await page.locator('.latex-image-figure img').count(), 4)

  // An older version comes back from the database with its pictures.
  await page.evaluate(() => window.desktopAPI.backupWorkspace())
  await page.locator('.tiptap').fill('Đã xóa hết ảnh')
  await openMenu(page, 'file')
  await page.getByRole('menuitem', { name: /^Lịch sử phiên bản/ }).click()
  await page.locator('.history-edit').nth(1).click()
  await page.getByRole('button', { name: 'Khôi phục thành bản sao', exact: true }).click()
  await page.locator('.latex-image-figure').nth(3).waitFor()
  await shown(page)
  await close()
  assert.deepEqual(errors, [])
  console.log('Pictures by name: shown, inserted, copied, pasted, exported and compiled.')
} finally {
  await app?.close().catch(() => {})
  await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch(() => {})
}
