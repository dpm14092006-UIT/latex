// The app of rust/app on Windows: writes, compiles, saves, closes and opens again.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { tellCi } from '../support/ci-error.mjs'
import { launchTauri } from '../support/tauri-app.mjs'
import { savedWorkspace } from '../support/saved-workspace.mjs'

const profile = await mkdtemp(join(tmpdir(), 'vietlatex-tauri-'))
// A page without anything on it.
const PDF = `%PDF-1.4
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj
3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 99 99]>>endobj
trailer<</Root 1 0 R>>
%%EOF
`
const saves = join(profile, 'saves')
await mkdir(saves)
const env = { VIETLATEX_TEST_SAVE_FOLDER: saves }
// Asks the window to close, as its close button does.
const close = async app => {
  execFileSync('taskkill', ['/PID', String(app.child.pid)])
  const code = await Promise.race([app.exited, new Promise((_, fail) => setTimeout(fail, 20_000, new Error('The app did not end')))])
  assert.equal(code, 0, app.output())
}
let app
try {
  app = await launchTauri(profile, { env })
  let { page } = app
  const problems = []
  page.on('console', message => { if (['error', 'warning'].includes(message.type())) problems.push(`${message.text()} ${message.location().url}`) })
  page.on('pageerror', error => problems.push(String(error)))
  await page.getByTestId('doc-title').waitFor()
  assert.equal(await page.evaluate(() => isSecureContext && Boolean(crypto.subtle)), true)
  const environment = await page.evaluate(() => window.desktopAPI.environment())
  assert.equal(environment.platform, 'win32')
  await page.locator('.tiptap').fill('Tiếng Việt trong cửa sổ mới: ắ ằ ẳ ẵ ặ.')

  // Raw bytes, unknown commands and errors.
  const picture = await page.evaluate(async () => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 3, height: 2 })
    const blob = await new Promise(done => canvas.toBlob(done, 'image/png'))
    const [hash] = await window.desktopAPI.storeFile(new Uint8Array(await blob.arrayBuffer()))
    const image = new Image()
    image.src = window.desktopAPI.pictures + hash
    await image.decode()
    return { size: [image.width, image.height], read: (await window.desktopAPI.readFile(hash)).mediaType }
  })
  assert.deepEqual(picture, { size: [3, 2], read: 'image/png' })
  assert.match(await page.evaluate(() => window.desktopAPI.openHelp('x').catch(error => error.message)), /không hợp lệ/)

  // CI has no TeX on Windows.
  if (environment.compiler.available) {
    const [start, failed] = await page.evaluate(async () => {
      const compile = (text, id) => window.desktopAPI.compileLatex(String.raw`\documentclass{article}\usepackage{fontspec}\begin{document}` + text + String.raw`\end{document}`, [], id, [], true)
      const { pdf, error } = await compile('Xin chào', 'smoke')
      return [pdf ? String.fromCharCode(...pdf.slice(0, 5)) : error, await compile(String.raw`\nothing`, 'bad')]
    })
    assert.equal(start, '%PDF-')
    assert.ok(!failed.ok && failed.error && failed.log, JSON.stringify(failed))
  } else console.log('No TeX here: compiling was not checked.')
  if (environment.word.available) {
    const word = await page.evaluate(async () => {
      const { bytes } = await window.desktopAPI.convertWord('markdown-export', { 'pandoc-api-version': [1, 23, 1], meta: {}, blocks: [{ t: 'Para', c: [{ t: 'Str', c: 'Chữ' }] }] })
      return [new TextDecoder().decode(bytes).trimEnd(), (await window.desktopAPI.convertWord('markdown-import', 'Chữ')).ast.blocks.length]
    })
    assert.deepEqual(word, ['Chữ', 1])
  } else console.log('No Pandoc here: converting was not checked.')

  const kept = await page.evaluate(async text => {
    const pdf = new TextEncoder().encode(text)
    const saved = await window.desktopAPI.savePdf(pdf, 'thử: 1')
    const put = await window.desktopAPI.pdfCache.put('smoke', 'a'.repeat(64), pdf)
    await window.desktopAPI.pdfWindow.show(pdf, 'Thử')
    return { saved, put, length: (await window.desktopAPI.pdfCache.get('smoke'))?.bytes.length }
  }, PDF)
  assert.deepEqual(kept, { saved: { saved: true, name: 'thử 1.pdf' }, put: true, length: PDF.length })

  // The PDF window has a page of its own that may ask for nothing.
  const pdfPage = await (async () => {
    for (let wait = 0; wait < 100; wait++) {
      const found = app.context.pages().find(other => other.url().includes('/pdf/'))
      if (found) return found
      await new Promise(done => setTimeout(done, 100))
    }
  })()
  assert.ok(pdfPage, 'the PDF window opens')
  const refused = await pdfPage.evaluate(() => window.__TAURI_INTERNALS__.invoke('call', new Uint8Array([2, 0, 0, 0, 91, 93])).then(() => 'allowed', String))
  assert.match(refused, /không đến từ giao diện/)
  const isClosed = page.evaluate(() => new Promise(done => window.desktopAPI.pdfWindow.onClosed(() => done(true))))
  await page.waitForTimeout(100)
  await page.evaluate(() => window.desktopAPI.pdfWindow.close())
  assert.equal(await isClosed, true)

  await page.evaluate(() => Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob(['chữ'])), download: 'ghi chú.txt' }).click())
  await page.waitForTimeout(500)
  assert.equal(await readFile(join(saves, 'ghi chú.txt'), 'utf8'), 'chữ')

  // A page that cannot save keeps the window, and everything goes on.
  await page.evaluate(() => { globalThis.refuse = window.desktopAPI.onFlushBeforeClose(() => window.desktopAPI.completeClose(false)) })
  execFileSync('taskkill', ['/PID', String(app.child.pid)])
  await page.waitForTimeout(1500)
  assert.equal(app.child.exitCode, null)
  assert.deepEqual(await page.evaluate(() => window.desktopAPI.environment()), environment)
  await page.evaluate(() => globalThis.refuse())

  // Typed right before closing: the page is asked to save first.
  await page.locator('.tiptap').press('End')
  await page.keyboard.type(' Cuối cùng.')
  await close(app)

  app = await launchTauri(profile, { env })
  page = app.page
  await page.locator('.tiptap').filter({ hasText: 'ặ. Cuối cùng.' }).waitFor()
  assert.match(JSON.stringify(await savedWorkspace(page)), /Cuối cùng/)
  // Without its page the app still closes, and opens with what was saved.
  const session = await app.context.newCDPSession(page)
  session.send('Page.crash').catch(() => {})
  await new Promise(done => setTimeout(done, 1000))
  await close(app)
  assert.match(app.output(), /Tiến trình giao diện dừng/)
  app = await launchTauri(profile, { env })
  await app.page.locator('.tiptap').filter({ hasText: 'ặ. Cuối cùng.' }).waitFor()
  await close(app)
  assert.deepEqual(problems, [])
  console.log('Tauri smoke passed: editing, pictures, files, the PDF window, closing, a refused save, a lost page and opening again.')
} catch (error) {
  console.error(app?.output())
  tellCi(error)
  throw error
} finally {
  if (app?.child.exitCode === null) app.child.kill()
  await rm(profile, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 })
}
