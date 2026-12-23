// A PDF overflow warning opens the reported line of the compiled LaTeX source.
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import { createProject, createTask } from '../../src/services/workspace/WorkspaceData.js'

const paragraph = text => ({ type: 'paragraph', content: [{ type: 'text', text }] })
const project = createProject('Cảnh báo PDF', createTask('Bản thảo', { type: 'doc', content: [paragraph('Đoạn mở đầu.'), paragraph('Đoạn tràn lề.')] }))
const server = await createServer({ server: { host: '127.0.0.1', port: 0, watch: null, hmr: false } })
await server.listen()
let browser
try {
  browser = await chromium.launch()
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } })
  page.setDefaultTimeout(15_000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  let line
  await page.route('**/api/compile', route => {
    line = route.request().postDataJSON().latex.split('\n').findIndex(text => text.includes('Đoạn tràn lề.')) + 1
    return route.fulfill({ status: 200, contentType: 'application/pdf', headers: { 'X-Vietlatex-Layout': `box:h:12.5:${line},box:v:3:0` }, body: Buffer.from('%PDF-1.4\n%%EOF') })
  })
  await page.addInitScript(value => {
    localStorage.setItem('latex-workspace-v1', JSON.stringify({ version: 1, projects: [value], activeProjectId: value.id, mode: 'split' }))
    localStorage.setItem('latex-pdf-batch-mode', 'manual')
  }, project)
  await page.goto(server.resolvedUrls.local[0])
  await page.locator('.tiptap').waitFor()
  if (!await page.getByTestId('pdf-update').isVisible()) await page.getByTestId('layout-split').click()
  await page.getByTestId('pdf-update').click()
  const report = page.locator('.studio-compile-log')
  await report.getByText('Kiểm tra bố cục PDF · 2 cảnh báo').click()
  assert.ok(line > 1)
  assert.equal(await report.getByRole('button').count(), 1, 'a warning without a line cannot be opened')

  // The PDF status leads to the PDF; beside the draft it is already there and stays.
  await page.getByRole('button', { name: 'Trạng thái tài liệu' }).click()
  await page.getByRole('menuitem', { name: /^PDF/ }).click()
  assert.equal(await page.getByTestId('layout-split').getAttribute('aria-pressed'), 'true')
  assert.ok(await report.isVisible() && await page.locator('.tiptap').isVisible())

  await page.locator('.tiptap p').first().click()
  await page.keyboard.type('Mới ')
  await page.waitForFunction(() => globalThis.document.querySelector('.studio-compile-log button')?.disabled !== false)
  await page.getByTestId('pdf-update').click()
  const warning = report.getByRole('button', { name: /vượt chiều ngang 12,5 pt/ })
  await page.waitForFunction(() => globalThis.document.querySelector('.studio-compile-log button')?.disabled === false)
  if (!await warning.isVisible()) await report.locator('summary').click()
  await warning.click()
  await page.waitForFunction(() => globalThis.getSelection()?.toString().includes('Đoạn tràn lề.'))
  assert.equal(await page.locator('.cm-editor').isVisible(), true)
  assert.deepEqual(errors, [])
  console.log('PDF layout warning opens its LaTeX line passed')
} finally { await browser?.close(); await server.close() }
