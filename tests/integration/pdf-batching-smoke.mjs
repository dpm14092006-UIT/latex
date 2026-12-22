import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { startGoBackendForTests } from '../support/go-backend-test-client.mjs'
import { useClassicUi } from '../support/classic-ui.mjs'

let server, browser, backend
let startThird, releaseHeld, compileStarted, compileEnded
const requests = [], errors = [], compileErrors = []
let completed = false
try {
  backend = await startGoBackendForTests()
  server = await createServer({ server: { host: '127.0.0.1', port: 0 } })
  await server.listen()
  browser = await chromium.launch({ ...(process.env.PDF_SMOKE_BROWSER && process.env.PDF_SMOKE_BROWSER !== 'chromium' ? { channel: process.env.PDF_SMOKE_BROWSER } : {}), headless: true })
  const context = await browser.newContext({ acceptDownloads: true, viewport: { width: 1440, height: 1000 } })
  const page = await context.newPage()
  await useClassicUi(page)
  page.setDefaultTimeout(20000)
  await page.addInitScript(() => {
    if (localStorage.getItem('latex-pdf-batch-mode') === null) {
      localStorage.setItem('latex-pdf-batch-mode', '2')
      localStorage.setItem('latex-pdf-live-default-v1', '1')
    }
  })
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**/api/compile', async route => {
    const input = route.request().postDataJSON()
    requests.push(input)
    const measureTyping = requests.length === 3
    const delivery = measureTyping ? new Promise(resolve => { releaseHeld = resolve }) : null
    if (measureTyping) {
      await new Promise(resolve => { startThird = resolve })
      compileStarted = Date.now()
    }
    try {
      const pdf = await backend.compileLatex(input.latex, input.images, { assets: input.assets, fresh: input.fresh })
      if (measureTyping) {
        compileEnded = Date.now()
        await delivery
      }
      await route.fulfill({ status: 200, contentType: 'application/pdf', body: pdf })
    } catch (error) {
      compileErrors.push({ request: requests.length, message: error.message, status: error.status, log: error.log, line: error.line })
      await route.fulfill({ status: error.status || 500, contentType: 'text/plain', body: error.message })
    }
  })
  await page.goto(server.resolvedUrls.local[0])
  await page.locator('.tiptap').fill(String.raw`Live formula \(x^2+1\) and normal text a/b.`)
  await page.locator('.tiptap .katex').waitFor()
  await page.waitForTimeout(1200)
  assert.equal(requests.length, 0, 'math renders immediately without compiling PDF')
  await page.getByTestId('layout-split').click()
  assert.match(await page.getByTestId('pdf-mode').innerText(), /Khi ngừng gõ/)
  await (async () => { await page.getByTestId('pdf-mode').click(); await page.getByTestId('pdf-mode-manual').click() })()
  await page.getByTestId('pdf-update').click()
  await page.locator('.studio-panel-status[data-tone="ready"]').filter({ hasText: 'Đã khớp bản thảo' }).waitFor({ timeout: 30000 })
  assert.equal(requests.length, 1)
  await page.locator('.studio-pdf-page canvas').first().waitFor({ timeout: 15000 })

  await page.locator('.tiptap').fill(String.raw`Latest export marker \(\frac{a}{b}\).`)
  const downloaded = page.waitForEvent('download')
  await page.getByTestId('export-pdf').click()
  const download = await downloaded
  assert.match(requests.at(-1).latex, /Latest export marker/)
  assert.equal(requests.length, 2)
  const bytes = await readFile(await download.path())
  assert.equal(bytes.subarray(0, 5).toString(), '%PDF-')

  await page.locator('.tiptap').fill('Third version before a slow compile.')
  await page.locator('.studio-panel-status').filter({ hasText: 'Có thay đổi chưa cập nhật' }).waitFor()
  await page.getByTestId('pdf-update').click()
  const timeout = Date.now() + 15000
  while (!startThird && Date.now() < timeout) await page.waitForTimeout(20)
  assert.ok(startThird, 'third compile was requested')
  const editor = page.locator('.tiptap')
  await editor.fill('Fourth version ')
  const sampling = await editor.evaluateHandle(el => {
    const samples = []
    let start
    const record = () => { start = performance.now() }
    const observer = new globalThis.MutationObserver(records => {
      if (start === undefined || !records.some(record => record.type === 'characterData' || record.addedNodes.length)) return
      samples.push({ at: Date.now(), ms: performance.now() - start })
      start = undefined
    })
    observer.observe(el, { subtree: true, childList: true, characterData: true })
    el.addEventListener('keydown', record, true)
    return () => {
      observer.disconnect()
      el.removeEventListener('keydown', record, true)
      return samples
    }
  })
  const phrase = 'replaces queued edits.'
  startThird()
  await page.keyboard.type(phrase, { delay: 25 })
  const samples = await sampling.evaluate(finish => finish())
  await sampling.dispose()
  assert.equal(samples.length, phrase.length)
  assert.ok((await editor.innerText()).includes(phrase))
  await page.waitForTimeout(300)
  assert.equal(requests.length, 3, 'no overlapping compile on edits')
  const updatePdfButton = page.getByTestId('pdf-update')
  await page.locator('button[aria-label="Cập nhật PDF ngay"][title="Xếp bản mới nhất"]').waitFor()
  await updatePdfButton.click()
  releaseHeld()
  await page.locator('.studio-panel-status[data-tone="ready"]').filter({ hasText: 'Đã khớp bản thảo' }).waitFor({ timeout: 30000 })
  assert.equal(requests.length, 4)
  assert.match(requests.at(-1).latex, /Fourth version/)

  // An explicit update recompiles even an unchanged document. This replaces
  // the old global cache-clear action without evicting other documents.
  await updatePdfButton.click()
  await page.locator('.studio-panel-status[data-tone="ready"]').filter({ hasText: 'Đã khớp bản thảo' }).waitFor({ timeout: 30000 })
  assert.equal(requests.length, 5, 'explicit update must bypass an unchanged cached PDF')
  assert.equal(requests.at(-1).fresh, true)
  assert.match(requests.at(-1).latex, /Fourth version/)
  await page.locator('.studio-pdf-canvas[aria-busy="false"]').waitFor()
  await page.getByRole('button', { name: 'Xem đoạn đang soạn trong PDF' }).click()
  await page.locator('.pdf-sync-flash').waitFor({ state: 'attached' })

  await page.locator('.tiptap').fill(String.raw`Uncompiled draft \(E=mc^2\).`)
  await page.locator('.studio-panel-status').filter({ hasText: 'Có thay đổi chưa cập nhật' }).waitFor()
  await page.locator('.tiptap .katex').waitFor()
  await mkdir('artifacts/pdf-batching', { recursive: true })
  const duringCompile = samples.filter(sample => sample.at >= compileStarted && sample.at <= compileEnded)
  const durations = duringCompile.map(sample => sample.ms).sort((a, b) => a - b)
  const percentile = rank => durations.length ? Number(durations[Math.ceil(rank * durations.length) - 1].toFixed(2)) : null
  const report = {
    metric: 'Chromium keydown to editor DOM mutation during a Go backend compile request, small document',
    compileMs: compileEnded - compileStarted, typed: samples.length, duringCompile: durations.length,
    medianMs: percentile(.5), p95Ms: percentile(.95),
  }
  await writeFile('artifacts/pdf-batching/typing.json', JSON.stringify(report, null, 2) + '\n')
  console.log(JSON.stringify(report))
  await page.screenshot({ path: 'artifacts/pdf-batching/stale-preview.png', fullPage: true })
  await page.reload()
  await page.getByTestId('layout-split').click()
  await page.getByTestId('pdf-mode').waitFor()
  assert.match(await page.getByTestId('pdf-mode').innerText(), /Chỉ khi bấm cập nhật/)
  await page.waitForTimeout(1000)
  assert.equal(requests.length, 5, 'manual preference survives reload without compile')
  assert.deepEqual(compileErrors, [])
  assert.deepEqual(errors, [])
  completed = true
  console.log('PDF batching UI passed: immediate math, no keystroke compile, manual update, fresh export, latest-only queue, stale preview, persisted mode.')
} finally {
  if (compileErrors.length) console.error('PDF compile route errors:', JSON.stringify(compileErrors))
  if (!completed && requests.length) console.error('PDF compile requests seen before failure:', JSON.stringify(requests.map(({ latex, fresh }) => ({ latex: String(latex).slice(0, 160), fresh }))))
  startThird?.()
  releaseHeld?.()
  await browser?.close()
  await server?.close()
  await backend?.close()
}
