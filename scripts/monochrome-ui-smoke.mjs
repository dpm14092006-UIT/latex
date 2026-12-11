// UI smoke test for the 0.7 workbench: title bar menus, layout switch,
// split view with page jumps, tool rail drawers, start screen and one status bar.
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import { createTask, createProject } from '../src/services/WorkspaceData.js'

const output = 'artifacts/monochrome-ui'
await mkdir(output, { recursive: true })
const paragraph = text => ({ type: 'paragraph', content: [{ type: 'text', text }] })
const heading = (level, text) => ({ type: 'heading', attrs: { level }, content: [{ type: 'text', text }] })
const sampleDocument = { type: 'doc', content: [
  heading(1, 'Đạo hàm và ứng dụng'),
  paragraph('Đạo hàm mô tả tốc độ thay đổi của một hàm số tại một điểm.'),
  { type: 'blockMath', attrs: { latex: String.raw`f\prime(x)=\lim_{h\to 0}\frac{f(x+h)-f(x)}{h}` } },
  heading(2, 'Các quy tắc cơ bản'),
  paragraph('Quy tắc tổng, quy tắc tích và quy tắc hàm hợp.'),
] }
const task = createTask('Đạo hàm & ứng dụng', sampleDocument)
const project = createProject('Nghiên cứu', task)
project.tasks.push(createTask('Ghi chú đại số'))
const fixture = { version: 1, projects: [project], activeProjectId: project.id, mode: 'split', activeTab: 'write', pdfMode: 'manual' }
const server = await createServer({ server: { host: '127.0.0.1', port: 5184, strictPort: true } })
await server.listen()
let browser
try {
  const browserName = process.env.UI_TEST_BROWSER || 'chromium'
  browser = await chromium.launch({ headless: true, ...(browserName === 'chromium' ? {} : { channel: browserName }) })
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } })
  page.setDefaultTimeout(10000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**/api/environment', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
    compiler: { available: true, version: 'XeLaTeX kiểm tra', sandbox: 'local' }, word: { available: true, version: 'Pandoc kiểm tra' },
  }) }))
  await page.addInitScript(data => {
    if (!localStorage.getItem('latex-workspace-v1')) {
      localStorage.setItem('latex-workspace-v1', JSON.stringify(data))
      localStorage.setItem('latex-theme', 'light')
      localStorage.setItem('latex-theme-default-migrated', '1')
    }
  }, fixture)
  await page.goto('http://127.0.0.1:5184')
  await page.locator('.tiptap .katex').first().waitFor()

  // Removed chrome stays removed.
  for (const selector of ['.mono-modebar', '.aurora-workflow', '.mono-brand-mark', '.studio-ribbon-tabs', '.spellcheck-toolbar', '.mono-editor-foot']) {
    assert.equal(await page.locator(selector).count(), 0, `${selector} should be gone`)
  }
  assert.equal(await page.locator('.studio-statusbar').count(), 1, 'one status bar')
  assert.equal(await page.locator('.studio-statusbar .studio-page-indicator').count(), 1, 'page indicator lives in the status bar')
  assert.equal(await page.locator('.doc-toolbar-slot .doc-toolbar').count(), 1, 'toolbar sits under the title bar')

  // Seven menus.
  const menus = page.getByRole('navigation', { name: 'Menu' })
  for (const label of ['Tệp', 'Chỉnh sửa', 'Xem', 'Chèn', 'Định dạng', 'Công cụ', 'Trợ giúp']) assert.equal(await menus.getByRole('button', { name: label, exact: true }).count(), 1, label)

  // Split view is the default, with both panes and page jump buttons.
  const layouts = page.getByRole('group', { name: 'Bố cục' })
  assert.equal(await layouts.getByRole('button', { name: 'Chia đôi' }).getAttribute('aria-pressed'), 'true')
  await page.getByRole('region', { name: 'Bản PDF xem trước' }).waitFor()
  assert.equal(await page.locator('.split-jumps button').count(), 2)
  await page.screenshot({ path: `${output}/split.png` })

  // Draft | LaTeX switch inside the split.
  await page.getByRole('group', { name: 'Kiểu soạn' }).getByRole('button', { name: 'Mã LaTeX' }).click()
  await page.locator('.cm-editor').first().waitFor()
  await page.getByRole('region', { name: 'Bản PDF xem trước' }).waitFor()
  await page.getByRole('group', { name: 'Kiểu soạn' }).getByRole('button', { name: 'Bản thảo' }).click()
  await page.locator('.tiptap').waitFor()

  // Layout switch.
  await layouts.getByRole('button', { name: 'Chỉ PDF' }).click()
  assert.equal(await page.locator('.tiptap').count(), 0)
  await layouts.getByRole('button', { name: 'Chỉ soạn' }).click()
  assert.equal(await page.getByRole('region', { name: 'Bản PDF xem trước' }).count(), 0)
  await layouts.getByRole('button', { name: 'Chia đôi' }).click()

  // A menu command reaches the editor: Chèn → Bảng → 2 × 2.
  await menus.getByRole('button', { name: 'Chèn', exact: true }).click()
  await page.getByRole('menuitem', { name: /Bảng/ }).first().click()
  await page.getByRole('menuitem', { name: /2 hàng × 2 cột/ }).click()
  await page.locator('.tiptap table').first().waitFor()
  assert.equal(await page.getByRole('toolbar', { name: 'Công cụ bảng' }).count(), 1, 'table tools appear inside a table')

  // Tool rail opens the spellcheck drawer.
  await page.getByRole('navigation', { name: 'Công cụ' }).getByRole('button', { name: 'Chính tả' }).click()
  await page.getByRole('complementary', { name: 'Chính tả' }).waitFor()
  await page.getByRole('button', { name: 'Đóng ngăn chính tả' }).click()
  assert.equal(await page.getByRole('complementary', { name: 'Chính tả' }).count(), 0)

  // Start screen lists documents and returns to the editor.
  await page.getByRole('button', { name: 'Về màn hình chính' }).click()
  const home = page.getByRole('region', { name: 'Màn hình chính' })
  await home.waitFor()
  await home.getByRole('button', { name: 'Ghi chú đại số', exact: true }).click()
  await page.locator('#document-title-input').waitFor()
  assert.equal(await page.locator('#document-title-input').inputValue(), 'Ghi chú đại số')

  // One button switches the theme back and forth.
  const themeBefore = await page.evaluate(() => globalThis.document.documentElement.dataset.theme)
  const themeButton = page.getByRole('button', { name: /^Chuyển sang nền (tối|sáng)$/ })
  await themeButton.click()
  const themeAfter = await page.evaluate(() => globalThis.document.documentElement.dataset.theme)
  assert.notEqual(themeAfter, themeBefore)
  assert.equal(await themeButton.getAttribute('aria-label'), themeAfter === 'dark' ? 'Chuyển sang nền sáng' : 'Chuyển sang nền tối')
  await themeButton.click()
  assert.equal(await page.evaluate(() => globalThis.document.documentElement.dataset.theme), themeBefore)

  // Combined document from the folder panel.
  await page.locator('.mono-tree-summary').click()
  assert.match(await page.locator('#document-title-input').inputValue(), /Tổng hợp/)
  await page.screenshot({ path: `${output}/summary.png` })

  assert.deepEqual(errors, [])
  console.log('Workbench UI smoke passed.')
} finally {
  await browser?.close()
  await server.close()
}
