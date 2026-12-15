import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'vite'
import { chromium } from 'playwright'

const server = await createServer({ server: { host: '127.0.0.1', port: 0 } })
await server.listen()
let browser
let temporaryDirectory
try {
  browser = await chromium.launch()
  const page = await browser.newPage({ acceptDownloads: true })
  page.setDefaultTimeout(10_000)
  await page.goto(new URL('/scripts/fixtures/math-symbol-catalog.html', server.resolvedUrls.local[0]).href)
  const catalog = page.getByRole('region', { name: /Danh mục ký hiệu toán học/ })
  await catalog.waitFor()
  const meaning = catalog.getByLabel('Ý nghĩa cho \\alpha')
  await meaning.fill('Góc nghiêng & hệ số')
  await meaning.press('Tab')
  await page.waitForFunction(() => globalThis.__workspace.projects[0].mathSymbolMeanings?.['\\alpha'] === 'Góc nghiêng & hệ số')

  await catalog.getByRole('button', { name: 'Toán · công thức 1' }).first().click()
  const opened = await page.evaluate(() => globalThis.__opened)
  assert.equal(opened.projectId, (await page.evaluate(() => globalThis.__workspace.activeProjectId)))
  assert.deepEqual(opened.row.mathPath, [1, 0])
  assert.equal(opened.row.latex, '\\alpha + x = \\mathbb{R}')

  const downloadPromise = page.waitForEvent('download')
  await catalog.getByRole('button', { name: 'Tải danh mục ký hiệu (LaTeX)' }).click()
  const download = await downloadPromise
  assert.equal(download.suggestedFilename(), 'danh-muc-ky-hieu.tex')
  temporaryDirectory = await mkdtemp(join(tmpdir(), 'vietlatex-math-symbol-ui-'))
  const path = join(temporaryDirectory, download.suggestedFilename())
  await download.saveAs(path)
  const latex = await readFile(path, 'utf8')
  assert.match(latex, /\\item\[\$\\alpha\$\] Góc nghiêng \\& hệ số/u)
  console.log('Math symbol catalog UI passed: meaning assignment, project persistence, formula navigation, and LaTeX export.')
} finally {
  await browser?.close()
  await server.close()
  if (temporaryDirectory) await rm(temporaryDirectory, { recursive: true, force: true })
}
