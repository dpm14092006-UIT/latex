// Reopening the app shows the document's last PDF without compiling:
//   node scripts/build-desktop.mjs && node tests/desktop/pdf-restore-desktop.mjs
import assert from 'node:assert/strict'
import { _electron as electron } from 'playwright'
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { createProject, createTask } from '../../src/services/workspace/WorkspaceData.js'
import { useClassicUi } from '../support/classic-ui.mjs'

const userData = await mkdtemp(join(tmpdir(), 'vietlatex-pdf-restore-'))
const task = createTask('PDF giữ lại')
task.document = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Bản thảo có PDF được giữ lại giữa các lần mở ứng dụng.' }] }] }
const project = createProject('Khôi phục PDF', task)
await writeFile(join(userData, 'workspace-v1.json'), JSON.stringify({ version: 1, projects: [project], activeProjectId: project.id, mode: 'split' }))
const env = { ...process.env, VIETLATEX_USER_DATA: userData, VIETLATEX_TEST_PACKAGED_RENDERER: 'true', VIETLATEX_TEST_HIDE_WINDOW: 'true', VIETLATEX_DISABLE_UPDATE_CHECK: 'true', VIETLATEX_STARTUP_TRACE: '1', VIETLATEX_WARM_TEX: '0' }
delete env.ELECTRON_RUN_AS_NODE
const errors = []

async function open() {
  const app = await electron.launch({ args: ['.'], env, timeout: 60_000 })
  const child = app.process(), compiles = []
  child.stdout?.on('data', chunk => { for (const line of String(chunk).split(/\r?\n/)) if (line.startsWith('[compile]')) compiles.push(line) })
  const page = await app.firstWindow()
  await useClassicUi(page)
  page.on('pageerror', error => errors.push(error.message))
  await page.locator('.tiptap').waitFor({ timeout: 60_000 })
  return { app, child, page, compiles }
}
async function close({ app, child }) {
  await Promise.race([app.close().catch(() => {}), new Promise(resolve => setTimeout(resolve, 15_000))])
  if (child.exitCode === null && process.platform === 'win32') { try { execFileSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' }) } catch { /* gone */ } }
}
const canvasReady = page => page.waitForFunction(() => { const canvas = globalThis.document.querySelector('.studio-pdf-page canvas'); return canvas && canvas.width > 100 && !globalThis.document.querySelector('.studio-pdf-page-loading') }, undefined, { timeout: 60_000 })

let session
try {
  // First session: nothing compiles on open; the user asks for the PDF once.
  session = await open()
  await session.page.waitForTimeout(1500)
  assert.equal(session.compiles.length, 0, 'opening a document does not compile')
  assert.equal(await session.page.locator('.studio-pdf-page canvas').count(), 0)
  await session.page.getByTestId('pdf-update').click()
  await canvasReady(session.page)
  await session.page.locator('.studio-panel-status').filter({ hasText: 'Đã khớp bản thảo' }).waitFor()
  assert.equal(session.compiles.length, 1)
  for (let i = 0; i < 50 && !(await readdir(join(userData, 'pdf-cache')).catch(() => [])).some(name => name.endsWith('.json')); i++) await session.page.waitForTimeout(100)
  await close(session)

  // Second session: the stored PDF is current and appears without compiling.
  session = await open()
  await canvasReady(session.page)
  await session.page.locator('.studio-panel-status').filter({ hasText: 'Đã khớp bản thảo' }).waitFor()
  await session.page.waitForTimeout(1500)
  assert.equal(session.compiles.length, 0, 'the restored PDF is used as is')
  assert.equal(await session.page.getByTestId('export-pdf').isEnabled(), true)

  // An edit makes the restored PDF a stale preview, still visible, still not compiled.
  await session.page.locator('.tiptap').click()
  await session.page.keyboard.press('End')
  await session.page.keyboard.type(' Thêm một câu.')
  await session.page.locator('.studio-panel-status').filter({ hasText: 'Có thay đổi chưa cập nhật' }).waitFor()
  assert.ok(await session.page.locator('.studio-pdf-page canvas').count() > 0, 'the previous PDF stays on screen')
  assert.equal(session.compiles.length, 0, 'typing does not compile')
  await close(session)

  // Third session: the document changed since its PDF, which still shows as stale.
  session = await open()
  await canvasReady(session.page)
  await session.page.locator('.studio-panel-status').filter({ hasText: 'Có thay đổi chưa cập nhật' }).waitFor()
  assert.equal(session.compiles.length, 0)
  assert.deepEqual(errors, [])
  console.log('PDF restore passed: no compile on open or typing, current PDF restored as ready, stale PDF restored with pending changes.')
} finally {
  if (session) await close(session)
  await rm(userData, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }).catch(() => {})
}
