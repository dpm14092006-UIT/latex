// Uses the built renderer and the real backend. Only the native save-location
// dialog is replaced; clicks, chapter selection, serialization and PDF writes
// follow the app's normal paths. Release-package automation is a separate check.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { crc32, deflateSync } from 'node:zlib'
import { strFromU8, unzipSync } from 'fflate'
import { _electron as electron } from 'playwright'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { createProject, createTask } from '../../src/services/workspace/WorkspaceData.js'
import { openMenu, openSummary } from '../support/sheet-ui.mjs'

const output = resolve(process.env.CHAPTER_OUTPUT || 'artifacts/chapter-compilation-desktop')
const profile = await mkdtemp(join(tmpdir(), 'vietlatex-chapters-'))
const text = value => ({ type: 'text', text: value })
const paragraph = (...content) => ({ type: 'paragraph', content: content.map(value => typeof value === 'string' ? text(value) : value) })
const document = (title, formula, label) => ({ type: 'doc', content: [
  { type: 'heading', attrs: { level: 1 }, content: [text(title)] },
  paragraph(`${title} body marker.`), { type: 'blockMath', attrs: { latex: formula, label } },
] })
const template = (marker, asset) => String.raw`\documentclass[{{fontSize}}pt,{{paper}}]{article}
\usepackage{fontspec,amsmath,graphicx}
\setmainfont{Latin Modern Roman}
\usepackage[margin={{margin}}mm]{geometry}
\begin{document}
${marker}\par
{{author}}\par
\input{${asset}}\par
{{content}}
\end{document}`

// Small genuine PNG with a wide aspect ratio, so its printed size fits on A5.
function png() {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]), result = Buffer.alloc(body.length + 8)
    result.writeUInt32BE(data.length); body.copy(result, 4); result.writeUInt32BE(crc32(body), body.length + 4)
    return result
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(40); header.writeUInt32BE(8, 4); header.set([8, 0], 8)
  const pixels = Buffer.concat(Array.from({ length: 8 }, () => Buffer.concat([Buffer.from([0]), Buffer.alloc(40, 90)])))
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header), chunk('IDAT', deflateSync(pixels)), chunk('IEND', Buffer.alloc(0))])
}

const first = createTask('First chapter', document('First chapter', 'x=1', 'eq:first'))
Object.assign(first, {
  activeDocumentTemplateId: 'layout-chapter-first', compilationPageBreak: true,
  assets: [{ filename: 'first.txt', data: Buffer.from('FIRST RESOURCE PAYLOAD').toString('base64') }],
  settings: { ...first.settings, paper: 'letterpaper', fontSize: 10, margin: 25, author: 'FIRST AUTHOR', numberedEquations: true, automaticHeadings: true },
})
first.document.content.push(paragraph('See second equation ', { type: 'crossReference', attrs: { target: 'eq:second' } }))
const second = createTask('Second chapter', document('Second chapter', 'y=2', 'eq:second'))
Object.assign(second, {
  activeDocumentTemplateId: 'layout-chapter-second', compilationPageBreak: true,
  assets: [{ filename: 'chapter.txt', data: Buffer.from('SECOND RESOURCE PAYLOAD').toString('base64') }],
  settings: { ...second.settings, paper: 'a5paper', fontSize: 12, margin: 15, author: 'SECOND AUTHOR', numberedEquations: true, automaticHeadings: true },
})
second.document.content.push({ type: 'imageBlock', attrs: { src: `data:image/png;base64,${png().toString('base64')}`, caption: 'SECOND PICTURE' } })
const excluded = createTask('Excluded chapter', document('Excluded chapter', 'z=3', 'eq:excluded'))
Object.assign(excluded, {
  includeInCompilation: false, sourceEdited: true,
  sourceDraft: String.raw`\documentclass{article}\begin{document}RAW EXCLUDED SOURCE\end{document}`,
  assets: [{ filename: 'chapter.txt', data: Buffer.from('CONFLICTING RESOURCE').toString('base64') }, { filename: 'excluded.txt', data: Buffer.from('EXCLUDED RESOURCE').toString('base64') }],
})
const project = createProject('Compilation acceptance', first)
project.tasks.push(second, excluded)
const templates = [
  { id: first.activeDocumentTemplateId, name: 'First frame', source: template('FIRST FRAME', 'first.txt') },
  { id: second.activeDocumentTemplateId, name: 'Second frame', source: template('SECOND FRAME', 'chapter.txt') },
]
await mkdir(output, { recursive: true })
await rm(join(output, 'report.json'), { force: true })
await writeFile(join(profile, 'workspace-v1.json'), JSON.stringify({ version: 1, projects: [project], activeProjectId: project.id, documentTemplates: templates, mode: 'split', pdfMode: 'manual', savedAt: '2026-01-01T00:00:00.000Z' }))
const env = { ...process.env, VIETLATEX_USER_DATA: profile, VIETLATEX_TEST_PACKAGED_RENDERER: 'true', VIETLATEX_TEST_HIDE_WINDOW: 'true', VIETLATEX_DISABLE_UPDATE_CHECK: 'true', VIETLATEX_WARM_TEX: '0' }
delete env.ELECTRON_RUN_AS_NODE
let app, child, page
const errors = [], results = []

async function exportPdf(name) {
  const path = join(output, `${name}.pdf`)
  await rm(path, { force: true })
  await app.evaluate((_, path) => { globalThis.chapterPdfTarget = path }, path)
  await page.waitForFunction(() => !globalThis.document.querySelector('[data-testid="export-pdf"]').disabled)
  await page.getByTestId('export-pdf').click()
  await page.getByTestId('export-confirm').click()
  let bytes
  for (let attempt = 0; attempt < 900; attempt += 1) {
    bytes = await readFile(path).catch(() => null)
    if (bytes?.subarray(0, 5).toString() === '%PDF-') break
    if (await page.getByRole('alert').filter({ hasText: /Chưa thể lưu PDF/ }).count()) throw new Error(await page.getByRole('alert').innerText())
    await delay(100)
  }
  assert.ok(bytes?.subarray(0, 5).toString() === '%PDF-', `No exported PDF: ${await page.locator('body').innerText()}`)
  const loading = getDocument({ data: new Uint8Array(bytes), useSystemFonts: true })
  try {
    const pdf = await loading.promise, pages = []
    for (let number = 1; number <= pdf.numPages; number += 1) {
      const current = await pdf.getPage(number)
      pages.push({ text: (await current.getTextContent()).items.map(item => item.str).join(' '), width: current.view[2] - current.view[0], height: current.view[3] - current.view[1] })
    }
    results.push({ name, pages: pages.length, width: pages[0].width, height: pages[0].height })
    return pages
  } finally { await loading.destroy() }
}

async function exportSource() {
  const before = await app.evaluate(() => globalThis.chapterDownloads.length)
  await openMenu(page, 'file')
  await page.getByRole('menuitem', { name: /^Tải xuống/ }).click()
  await page.getByRole('menuitem', { name: /^LaTeX kèm ảnh/ }).click()
  for (let attempt = 0; attempt < 300; attempt += 1) {
    const download = await app.evaluate((_, before) => globalThis.chapterDownloads[before], before)
    if (download) { assert.equal(download.state, 'completed'); return unzipSync(await readFile(download.path)) }
    await delay(100)
  }
  throw new Error('The app did not export the LaTeX archive.')
}

try {
  app = await electron.launch({ ...(process.env.DESKTOP_EXE ? { executablePath: process.env.DESKTOP_EXE } : { args: ['.'] }), env, timeout: 60_000 })
  child = app.process()
  page = await app.firstWindow()
  page.setDefaultTimeout(30_000)
  page.on('pageerror', error => errors.push(error.message))
  await page.locator('.tiptap').waitFor()
  await app.evaluate(({ dialog, session, app }) => {
    // Keep the real file:save-pdf IPC handler and atomic PDF writer intact.
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: globalThis.chapterPdfTarget })
    globalThis.chapterDownloads = []
    let downloadNumber = 0
    session.defaultSession.on('will-download', (_event, item) => {
      const path = `${app.getPath('userData')}/${downloadNumber++}-${item.getFilename()}`
      item.setSavePath(path)
      item.once('done', (_event, state) => globalThis.chapterDownloads.push({ path, state }))
    })
  })
  await openSummary(page)
  const draft = page.locator('.tiptap')
  await page.waitForFunction(() => globalThis.document.querySelector('.tiptap')?.textContent.includes('Second chapter body marker.'))
  assert.equal(await draft.getAttribute('contenteditable'), 'false')
  await page.getByRole('button', { name: 'Sắp xếp và tổng hợp tab' }).click()
  const included = name => page.locator('.project-tab-option').filter({ hasText: name }).getByRole('checkbox').first()

  await included('First chapter').uncheck()
  await page.waitForFunction(() => !globalThis.document.querySelector('.tiptap')?.textContent.includes('First chapter'))
  assert.equal(await included('Second chapter').isChecked(), true)
  assert.equal(await included('Excluded chapter').isChecked(), false)
  let archive = await exportSource(), source = strFromU8(archive['main.tex'])
  assert.match(source, /\\documentclass\[12pt,a5paper\]/)
  assert.match(source, /SECOND FRAME[\s\S]*SECOND AUTHOR/)
  assert.doesNotMatch(source, /FIRST FRAME|FIRST AUTHOR|First chapter|Excluded chapter|RAW EXCLUDED SOURCE|\\newpage/)
  assert.equal(strFromU8(archive['chapter.txt']), 'SECOND RESOURCE PAYLOAD')
  assert.ok(!archive['first.txt'] && !archive['excluded.txt'])
  assert.ok(Object.keys(archive).some(name => /^image-\d+\.png$/.test(name)))
  const single = await exportPdf('single-second')
  assert.equal(single.length, 1, 'the selected chapter must not start with a blank page')
  assert.ok(Math.abs(single[0].width - 419.53) < 1 && Math.abs(single[0].height - 595.28) < 1, 'selected chapter uses its A5 settings')
  assert.match(single[0].text, /SECOND FRAME[\s\S]*SECOND AUTHOR[\s\S]*SECOND RESOURCE PAYLOAD/)
  assert.match(single[0].text, /Second chapter[\s\S]*\(1\)[\s\S]*SECOND PICTURE/)
  assert.doesNotMatch(single[0].text, /First chapter|Excluded chapter|\?\?/)

  await included('First chapter').check()
  await included('Excluded chapter').check()
  // The PDF pane says the same a moment later.
  const conflict = page.locator('.studio-trust-banner[role="alert"]').filter({ hasText: /mã LaTeX riêng/ })
  await conflict.waitFor()
  assert.match(await conflict.innerText(), /Tài nguyên.*chapter\.txt/)
  assert.equal(await page.getByTestId('export-pdf').isDisabled(), true, 'selecting all restores conflict warnings and blocks unsafe export')
  await included('Excluded chapter').uncheck()
  archive = await exportSource(); source = strFromU8(archive['main.tex'])
  assert.match(source, /\\documentclass\[10pt,letterpaper\]/)
  assert.match(source, /FIRST FRAME[\s\S]*FIRST AUTHOR/)
  assert.ok(source.indexOf('First chapter') < source.indexOf('Second chapter'))
  assert.equal(strFromU8(archive['first.txt']), 'FIRST RESOURCE PAYLOAD')
  assert.equal(strFromU8(archive['chapter.txt']), 'SECOND RESOURCE PAYLOAD')
  assert.ok(!archive['excluded.txt'])
  const all = await exportPdf('all-in-original-order')
  assert.equal(all.length, 2)
  assert.ok(Math.abs(all[0].width - 612) < 1 && Math.abs(all[0].height - 792) < 1, 'all chapters restore the first selected chapter settings')
  assert.match(all[0].text, /FIRST FRAME[\s\S]*FIRST AUTHOR[\s\S]*FIRST RESOURCE PAYLOAD[\s\S]*First chapter/)
  assert.match(all[0].text, /See second equation\s+2/)
  assert.match(all[1].text, /Second chapter[\s\S]*\(2\)/)
  assert.doesNotMatch(all.map(item => item.text).join(' '), /Excluded chapter|\?\?/)

  await page.getByRole('button', { name: 'Đưa Second chapter lên trước', exact: true }).click()
  const moved = await exportPdf('all-after-reorder')
  assert.equal(moved.length, 2)
  assert.ok(Math.abs(moved[0].width - 419.53) < 1, 'moving a chapter also updates the controlling page settings')
  assert.match(moved[0].text, /SECOND FRAME[\s\S]*Second chapter[\s\S]*\(1\)/)
  assert.match(moved[1].text, /First chapter[\s\S]*\(2\)[\s\S]*See second equation\s+1/)
  assert.doesNotMatch(moved.map(item => item.text).join(' '), /Excluded chapter|\?\?/)
  assert.deepEqual(errors, [])
  const environment = await page.evaluate(() => globalThis.desktopAPI.environment())
  await writeFile(join(output, 'report.json'), JSON.stringify({ version: environment.version, packaged: Boolean(process.env.DESKTOP_EXE), renderer: 'built dist', nativeSaveDialogStubbed: true, results, errors }, null, 2))
  console.log('Chapter compilation desktop passed: selected chapter, restored selection/conflicts, real PDF export, resources, page settings, reorder and resolved cross-references.')
} catch (error) {
  // GitHub shows annotations without signing in, unlike the log.
  if (process.env.GITHUB_ACTIONS) console.log(`::error title=Chapter compilation::${(error.stack || String(error)).slice(0, 3000).replaceAll('%', '%25').replaceAll('\r', '').replaceAll('\n', '%0A')}`)
  throw error
} finally {
  if (app) await Promise.race([app.close().catch(() => {}), delay(15_000)])
  if (child?.pid && child.exitCode === null && !child.signalCode) {
    if (process.platform === 'win32') { try { execFileSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' }) } catch { /* already closed */ } }
    else child.kill('SIGKILL')
  }
  assert.ok(profile.startsWith(join(tmpdir(), 'vietlatex-chapters-')))
  await rm(profile, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 })
}
