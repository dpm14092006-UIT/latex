import assert from 'node:assert/strict'
import { mkdtemp, writeFile, readFile, mkdir, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { _electron as electron, chromium } from 'playwright'
import { spawn, execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { createServer as createPortAllocator } from 'node:net'
import { setTimeout as delay } from 'node:timers/promises'
import { createTask, createProject } from '../../src/services/workspace/WorkspaceData.js'
import { sanitizeSettings } from '../../src/services/document/DocumentSettings.js'
import { savedWorkspace } from '../support/saved-workspace.mjs'
import { isAppPage } from '../support/app-page.mjs'

const userData = await mkdtemp(join(tmpdir(), 'vietlatex-spelling-desktop-'))
const output = resolve('artifacts/spellcheck-desktop')
await mkdir(output, { recursive: true })
const vietnameseTypo = 'trưòng'
const decomposedTypo = vietnameseTypo.normalize('NFD')
const decomposedParagraph = `😀 Nghiên cứu ${vietnameseTypo} học Qzxpersonal Qzxproject.`.normalize('NFD')
const task = createTask('English spelling', { type: 'doc', content: [
  { type: 'paragraph', content: [{ type: 'text', text: 'We recieve teh quasifrobnicator result.' }, { type: 'inlineMath', attrs: { latex: 'recieve + x' } }] },
  { type: 'paragraph', content: [{ type: 'text', text: `Nghiên cứu ${vietnameseTypo} học.` }] },
  { type: 'paragraph', content: [{ type: 'text', text: decomposedParagraph }] },
] })
task.settings = sanitizeSettings({ spellcheck: { enabled: true, locale: 'en-US' } })
const project = createProject('Desktop spelling', task)
project.spellcheckWords = ['Qzxproject']
await writeFile(join(userData, 'workspace-v1.json'), JSON.stringify({ version: 1, projects: [project], activeProjectId: project.id, mode: 'write', pdfMode: 'manual' }))
const env = { ...process.env, VIETLATEX_USER_DATA: userData, VIETLATEX_BUILT_RENDERER: 'true', VIETLATEX_TEST_HIDE_WINDOW: 'true' }
delete env.ELECTRON_RUN_AS_NODE
delete env.ELECTRON_RENDERER_URL
// A window too narrow for the side column keeps the spelling list in the status menu.
async function openSpelling(page) {
  await page.locator('.sheet-side, .sheet-status-button').first().waitFor()
  if (!await page.getByTestId('rail-spell').count()) await page.locator('.sheet-status-button').click()
  await page.getByTestId('rail-spell').click()
}
async function waitForSaved(page, accepts) {
  const deadline = Date.now() + 10_000
  while (Date.now() < deadline) {
    const snapshot = await savedWorkspace(page)
    if (accepts(snapshot)) return snapshot
    await delay(100)
  }
  assert.fail('The spelling preference and document were not persisted before restart.')
}
let app, child, browser, exited
const pageErrors = []
async function launch() {
  if (!process.env.DESKTOP_EXE) return electron.launch({ args: ['.', '--built-renderer'], env, timeout: 45_000 })
  const allocator = createPortAllocator()
  await new Promise(resolve => allocator.listen(0, '127.0.0.1', resolve))
  const port = allocator.address().port
  await new Promise(resolve => allocator.close(resolve))
  // Packaged fuses disable main-process inspection. Connect only to renderer CDP.
  child = spawn(resolve(process.env.DESKTOP_EXE), [`--remote-debugging-port=${port}`, '--remote-debugging-address=127.0.0.1'], { env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
  let diagnostics = ''
  child.stdout.resume(); child.stderr.on('data', chunk => { diagnostics = (diagnostics + chunk).slice(-5000) })
  exited = new Promise(resolve => { child.once('exit', resolve); child.once('error', error => { diagnostics += error.message; resolve(-1) }) })
  const deadline = Date.now() + 45_000
  while (Date.now() < deadline && child.exitCode === null) {
    try { browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`, { timeout: 1000 }); break } catch { await delay(150) }
  }
  if (!browser) throw new Error(`Không mở được bản đóng gói: ${diagnostics}`)
  let page
  while (Date.now() < deadline) {
    page = browser.contexts()[0]?.pages().find(isAppPage)
    if (page) return { firstWindow: async () => page }
    await delay(100)
  }
  throw new Error(`Không tìm được renderer: ${diagnostics}`)
}
async function closeApp() {
  if (child) {
    // Windows SIGTERM force-stops a process; first wait for actual persisted writes.
    if (child.exitCode === null && child.signalCode === null) {
      if (process.platform === 'win32') await promisify(execFile)('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true })
      else child.kill()
    }
    await exited
    await browser?.close().catch(() => {})
    child = null; browser = null
  } else if (app) {
    await app.evaluate(({ app }) => app.quit()).catch(() => {})
    await app.close().catch(() => {})
  }
  app = null
}
try {
  app = await launch()
  let page = await app.firstWindow()
  page.on('pageerror', error => pageErrors.push(error.message))
  page.setDefaultTimeout(30_000)
  await page.locator('.tiptap .spellcheck-error').filter({ hasText: 'teh' }).waitFor()
  assert.ok(isAppPage(page), page.url())
  const metadata = await page.evaluate(async () => {
    const response = await fetch(new URL('./spellcheck/manifest.json', location.href))
    return response.json()
  })
  assert.deepEqual(metadata.dictionaries.map(item => item.locale), ['en-US', 'en-GB', 'vi-VN'])
  await page.locator('.tiptap .spellcheck-error').filter({ hasText: 'teh' }).click()
  await page.getByRole('dialog', { name: 'Gợi ý chính tả: teh' }).getByRole('button', { name: 'the', exact: true }).click()
  assert.match(await page.locator('.tiptap').innerText(), /the quasifrobnicator/)
  await page.locator('.tiptap .spellcheck-error').filter({ hasText: 'quasifrobnicator' }).waitFor()
  await page.locator('.tiptap .spellcheck-error').filter({ hasText: 'quasifrobnicator' }).click()
  await page.getByRole('dialog', { name: 'Gợi ý chính tả: quasifrobnicator' }).getByRole('button', { name: 'Thêm vào từ điển', exact: true }).click()
  await page.waitForFunction(() => ![...document.querySelectorAll('.tiptap .spellcheck-error')].some(node => node.textContent === 'quasifrobnicator'))
  assert.ok(JSON.parse(await readFile(join(userData, 'spellcheck-v1.json'), 'utf8')).words.includes('quasifrobnicator'))
  await openSpelling(page)
  await (async () => { const locale = page.getByRole('button', { name: 'Biến thể tiếng Anh' }); if (await locale.getAttribute('data-value') !== 'en-GB') await locale.click() })()
  // Hidden Windows windows do not produce compositor screenshots; UI captures live in spellcheck-ui.
  await writeFile(join(output, 'runtime.json'), JSON.stringify({ protocol: new URL(page.url()).protocol, dictionaries: metadata.dictionaries, packagedExecutable: Boolean(process.env.DESKTOP_EXE) }, null, 2))
  await waitForSaved(page, snapshot => snapshot.projects[0].tasks[0].settings.spellcheck.locale === 'en-GB')
  await closeApp()
  app = await launch()
  page = await app.firstWindow()
  page.on('pageerror', error => pageErrors.push(error.message))
  await page.locator('.tiptap .spellcheck-error').filter({ hasText: 'recieve' }).waitFor({ timeout: 30_000 })
  assert.equal(await page.locator('.tiptap .spellcheck-error').filter({ hasText: 'quasifrobnicator' }).count(), 0)
  await openSpelling(page)
  assert.equal(await page.getByRole('button', { name: 'Biến thể tiếng Anh' }).getAttribute('data-value'), 'en-GB')
  assert.equal(await page.locator('.katex .spellcheck-error').count(), 0)

  // The packaged page must actually load and use Vietnamese, not merely list
  // its files in the manifest. Keep an NFC typo for the restart check.
  await page.getByRole('button', { name: 'Ngôn ngữ chính tả' }).click()
  const nfcError = page.locator('.tiptap .spellcheck-error').filter({ hasText: new RegExp(`^${vietnameseTypo}$`, 'u') })
  const nfdError = page.locator('.tiptap .spellcheck-error').filter({ hasText: decomposedTypo })
  await nfcError.waitFor()
  await nfdError.waitFor()
  const decorated = await nfdError.evaluate(error => {
    const paragraph = error.closest('p')
    const prefix = document.createRange()
    prefix.selectNodeContents(paragraph)
    prefix.setEndBefore(error)
    return { prefix: prefix.toString(), word: error.textContent, paragraph: paragraph.textContent }
  })
  assert.deepEqual(decorated, {
    prefix: decomposedParagraph.slice(0, decomposedParagraph.indexOf(decomposedTypo)),
    word: decomposedTypo,
    paragraph: decomposedParagraph,
  }, 'the decoration keeps the exact decomposed word and UTF-16 position after an emoji')
  assert.equal(await page.locator('.tiptap .spellcheck-error').filter({ hasText: 'Qzxproject' }).count(), 0)
  await page.locator('.tiptap .spellcheck-error').filter({ hasText: 'Qzxpersonal' }).click()
  await page.getByRole('dialog', { name: 'Gợi ý chính tả: Qzxpersonal' }).getByRole('button', { name: 'Thêm vào từ điển', exact: true }).click()
  await page.locator('.tiptap .spellcheck-error').filter({ hasText: 'Qzxpersonal' }).waitFor({ state: 'detached' })
  assert.ok(JSON.parse(await readFile(join(userData, 'spellcheck-v1.json'), 'utf8')).words.includes('Qzxpersonal'))
  await nfdError.click()
  await page.getByRole('dialog', { name: /Gợi ý chính tả:/u }).getByRole('button', { name: 'trường', exact: true }).click()
  const correctedParagraph = decomposedParagraph.replace(decomposedTypo, 'trường')
  assert.equal(await page.locator('.tiptap p').nth(2).textContent(), correctedParagraph)
  await nfcError.waitFor()
  await waitForSaved(page, snapshot => {
    const folder = snapshot.projects[0], current = folder.tasks[0]
    return current.settings.spellcheck.locale === 'vi-VN' && folder.spellcheckWords.includes('Qzxproject')
      && current.document.content[2].content.map(node => node.text || '').join('') === correctedParagraph
  })
  await closeApp()
  app = await launch()
  page = await app.firstWindow()
  page.on('pageerror', error => pageErrors.push(error.message))
  await page.locator('.tiptap .spellcheck-error').filter({ hasText: new RegExp(`^${vietnameseTypo}$`, 'u') }).waitFor({ timeout: 30_000 })
  assert.equal(await page.locator('.tiptap p').nth(2).textContent(), correctedParagraph)
  assert.equal(await page.locator('.tiptap .spellcheck-error').filter({ hasText: /Qzxpersonal|Qzxproject|quasifrobnicator/u }).count(), 0)
  await openSpelling(page)
  assert.equal(await page.getByRole('button', { name: 'Ngôn ngữ chính tả' }).getAttribute('data-value'), 'vi-VN')
  await writeFile(join(output, 'runtime.json'), JSON.stringify({
    protocol: new URL(page.url()).protocol, dictionaries: metadata.dictionaries,
    packagedExecutable: Boolean(process.env.DESKTOP_EXE), checkedLocales: ['en-US', 'en-GB', 'vi-VN'],
    vietnamese: { exactDecomposedOffsets: true, correction: true, personalWords: true, projectWords: true, restart: true },
  }, null, 2))
  assert.deepEqual(pageErrors, [])
  console.log('Desktop spelling passed: local English/Vietnamese dictionaries, Unicode offsets, corrections, personal/project words and persisted restarts.')
} finally {
  await closeApp()
  assert.ok(userData.startsWith(join(tmpdir(), 'vietlatex-spelling-desktop-')))
  await rm(userData, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
}
