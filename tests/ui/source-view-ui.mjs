// The menus act on the view on screen, errors show in every view, and Escape keeps typed text.
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import { openMenu } from '../support/sheet-ui.mjs'
import { createProject, createTask } from '../../src/services/workspace/WorkspaceData.js'

const paragraph = text => ({ type: 'paragraph', content: [{ type: 'text', text }] })
const project = createProject('Luận văn', createTask('Bản thảo', { type: 'doc', content: [paragraph('Đoạn mở đầu.'), paragraph('Đoạn kết.')] }))
const server = await createServer({ server: { host: '127.0.0.1', port: 0, watch: null, hmr: false } })
await server.listen()
let browser
try {
  browser = await chromium.launch()
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  page.setDefaultTimeout(15_000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  let line
  await page.route('**/api/environment', () => {}) // a check that never ends
  await page.route('**/api/compile', route => {
    line = route.request().postDataJSON().latex.split('\n').findIndex(text => text.includes('\\saitên')) + 1
    return route.fulfill({ status: 422, contentType: 'application/json', body: JSON.stringify({ error: 'Undefined control sequence', log: 'l.1', line }) })
  })
  await page.addInitScript(value => {
    localStorage.setItem('latex-workspace-v1', JSON.stringify({ version: 1, projects: [value], activeProjectId: value.id }))
    localStorage.setItem('latex-pdf-batch-mode', 'manual')
  }, project)
  await page.goto(server.resolvedUrls.local[0])
  const code = page.locator('.cm-content'), opening = code.locator('.cm-line', { hasText: 'Đoạn mở đầu.' })

  // Undo in the source view takes back the source edit, not the last edit of the draft.
  await page.locator('.tiptap p', { hasText: 'Đoạn kết.' }).click()
  await page.keyboard.press('End')
  await page.keyboard.type(' Thêm.')
  await page.getByTestId('kind-source').click()
  await opening.click()
  await page.keyboard.press('End')
  await page.keyboard.type(' % ghi chú riêng')
  await code.getByText('ghi chú riêng').waitFor()
  await openMenu(page, 'edit')
  await page.getByRole('menuitem', { name: /^Hoàn tác/ }).click()
  await code.getByText('ghi chú riêng').waitFor({ state: 'detached' })
  await code.getByText('Đoạn kết. Thêm.').waitFor()

  // Inserting into the hidden draft would replace custom source, so it is off here.
  await openMenu(page, 'insert')
  assert.equal(await page.getByRole('menuitem', { name: /Đường kẻ ngang/ }).isEnabled(), false)
  await page.getByRole('menuitem', { name: 'Chuyển sang Viết để dùng' }).waitFor()
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')

  // A failed compile shows its message with the line, and the button goes there.
  await opening.click()
  await page.keyboard.press('End')
  await page.keyboard.type(' \\saitên')
  await code.getByText('saitên').waitFor()
  await page.locator('.status-pdf').click()
  const issue = page.locator('.compile-issue')
  await issue.getByText('Undefined control sequence').waitFor()
  assert.ok(line > 1)
  await issue.getByRole('button', { name: `Đến dòng ${line}` }).click()
  await page.waitForFunction(() => globalThis.getSelection()?.toString().includes('saitên'))

  // An edit over the size limit is refused, and says so.
  await code.evaluate(node => {
    const clipboardData = new globalThis.DataTransfer()
    clipboardData.setData('text/plain', 'x'.repeat(850_000))
    node.dispatchEvent(new globalThis.ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))
  })
  await page.getByText(/vượt giới hạn 800 KB/).waitFor()
  assert.equal(await code.getByText('saitên').count(), 1)

  // A failed save is reported although the draft is hidden.
  await page.evaluate(() => { globalThis.Storage.prototype.setItem = () => { throw new Error('full') } })
  await opening.click()
  await page.keyboard.press('End')
  await page.keyboard.type(' thêm')
  const notice = page.locator('.notice-strip', { hasText: 'Không thể lưu tiến trình trên máy' })
  await notice.waitFor()
  await notice.getByRole('button', { name: 'Đã hiểu' }).click()

  // The paper of custom source is set by its own LaTeX.
  await page.getByTestId('export-pdf').click()
  const exporting = page.getByRole('dialog', { name: 'Xuất PDF' })
  await exporting.getByText('Khổ giấy, lề và cỡ chữ theo mã LaTeX của tài liệu này.').waitFor()
  assert.equal(await exporting.getByRole('group', { name: 'Khổ giấy' }).count(), 0)
  await page.keyboard.press('Escape')

  // Settings stay usable while the tools of this computer are being checked.
  await openMenu(page, 'tools')
  await page.getByRole('menuitem', { name: /^Cài đặt/ }).click()
  const settings = page.getByRole('dialog', { name: 'Cài đặt' })
  await settings.getByRole('button', { name: 'Cập nhật & hệ thống' }).click()
  await settings.getByText('Đang kiểm tra công cụ trên máy…').waitFor()
  await settings.getByRole('button', { name: 'Trang & tác giả' }).click()
  await settings.getByLabel('Tác giả', { exact: true }).fill('A')
  await page.keyboard.press('Escape')
  await settings.waitFor({ state: 'detached' })

  // Escape closes the new-document window but keeps the name; Cancel clears it.
  const name = page.getByRole('dialog').getByRole('textbox').first()
  const newDocument = async () => {
    await openMenu(page, 'file')
    await page.getByRole('menuitem', { name: /^Mới/ }).click()
    await page.getByRole('menuitem', { name: /^Tài liệu mới/ }).click()
    await name.waitFor()
  }
  await newDocument()
  await name.fill('Báo cáo tháng')
  await page.keyboard.press('Escape')
  await newDocument()
  assert.equal(await name.inputValue(), 'Báo cáo tháng')
  await page.getByRole('dialog').getByRole('button', { name: 'Hủy' }).click()
  await newDocument()
  assert.equal(await name.inputValue(), '')

  assert.deepEqual(errors, [])
  console.log('Source view passed: menus follow the view, errors in view, settings during a check, kept names.')
} finally { await browser?.close(); await server.close() }
