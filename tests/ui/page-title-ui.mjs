// The title at the top of the page is edited in place and is the same title as in the side column.
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import { createProject, createTask } from '../../src/services/workspace/WorkspaceData.js'

const task = createTask('Tên cũ', { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Đoạn mở đầu.' }] }] })
task.settings = { ...task.settings, abstractEnabled: true, abstract: 'Tóm tắt.' }
const project = createProject('Báo cáo', task)
const server = await createServer({ server: { host: '127.0.0.1', port: 0, watch: null, hmr: false } })
await server.listen()
let browser
try {
  browser = await chromium.launch()
  const page = await browser.newPage({ viewport: { width: 1500, height: 900 } })
  page.setDefaultTimeout(15_000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.addInitScript(value => {
    if (sessionStorage.getItem('seeded')) return
    sessionStorage.setItem('seeded', '1')
    localStorage.setItem('latex-workspace-v1', JSON.stringify({ version: 1, projects: [value], activeProjectId: value.id }))
    localStorage.setItem('latex-pdf-batch-mode', 'manual')
  }, project)
  await page.goto(server.resolvedUrls.local[0])
  const title = page.getByRole('textbox', { name: 'Tiêu đề trên trang' }), side = page.getByTestId('doc-title'), draft = page.locator('.tiptap')
  await title.click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('Ước lượng sai số')
  assert.equal(await title.inputValue(), 'Ước lượng sai số')
  assert.equal(await side.inputValue(), 'Ước lượng sai số')

  // A long title wraps and pushes the text down instead of being cut off.
  const top = () => draft.evaluate(node => node.getBoundingClientRect().top)
  const before = await top()
  await title.fill('Ước lượng sai số của mô hình hồi quy tuyến tính khi dữ liệu quan sát bị thiếu theo thời gian')
  assert.equal(await title.evaluate(node => node.scrollHeight <= node.clientHeight), true)
  assert.ok(await top() > before)

  // Enter goes on to the text and leaves the title on one line.
  // The next key counts at once, even before the browser draws a frame.
  const focused = await title.evaluate(node => {
    node.focus()
    node.dispatchEvent(new globalThis.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    return globalThis.document.activeElement.classList.contains('tiptap')
  })
  assert.equal(focused, true)
  await page.keyboard.type('Mới. ')
  assert.match(await draft.innerText(), /^Mới\. Đoạn mở đầu\./)
  assert.doesNotMatch(await title.inputValue(), /\n/)

  await side.fill('Tên cuối')
  assert.equal(await title.inputValue(), 'Tên cuối')
  await page.getByText('Đã lưu trên máy', { exact: true }).waitFor()
  await page.reload()
  await title.waitFor()
  assert.equal(await title.inputValue(), 'Tên cuối')
  assert.deepEqual(errors, [])
  console.log('page title UI: ok')
} finally {
  await browser?.close()
  await server.close()
}
