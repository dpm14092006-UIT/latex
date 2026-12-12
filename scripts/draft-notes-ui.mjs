import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import { createProject, createTask } from '../src/services/WorkspaceData.js'
import { primaryKey } from './platform-keys.mjs'

const project = createProject('Ghi chú', createTask('Một', {
  type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Đoạn gốc' }] }],
}))
const server = await createServer({ server: { host: '127.0.0.1', port: 0 } })
await server.listen()
let browser
try {
  browser = await chromium.launch()
  const page = await browser.newPage()
  page.setDefaultTimeout(7000)
  await page.addInitScript(project => {
    if (!localStorage.getItem('latex-workspace-v1')) localStorage.setItem('latex-workspace-v1', JSON.stringify({ projects:[project], activeProjectId:project.id, mode:'write' }))
    localStorage.setItem('latex-pdf-batch-mode','manual')
  }, project)
  await page.goto(server.resolvedUrls.local[0])
  const draft = page.locator('.tiptap')
  const dialog = page.getByRole('dialog')
  const click = name => dialog.getByRole('button', { name, exact: true }).click()
  async function notes() {
    await page.keyboard.press(primaryKey + '+k')
    await page.getByLabel('Tìm lệnh', { exact:true }).fill('TODO')
    await dialog.getByRole('button', { name: /Bình luận và việc/ }).click()
  }
  await draft.getByText('Đoạn gốc').click()
  await page.keyboard.press('Home')
  await page.keyboard.press('Shift+End')
  await page.waitForFunction(() => globalThis.getSelection()?.toString() === 'Đoạn gốc')
  await page.evaluate(() => new Promise(resolve => globalThis.requestAnimationFrame(resolve)))
  await notes()
  assert.match(await dialog.locator('blockquote').innerText(), /Đoạn gốc/)
  await dialog.getByLabel('Nội dung ghi chú').fill('Kiểm tra tài liệu tham khảo')
  await dialog.getByRole('checkbox').check()
  await click('Thêm ghi chú')
  await click('Giải quyết')
  await page.reload()
  await draft.click()
  await notes()
  await dialog.getByText('Việc cần làm · Đã giải quyết').waitFor()
  await click('Mở lại')
  await click('Đi tới đoạn')
  await page.waitForFunction(() => globalThis.getSelection()?.toString() === 'Đoạn gốc')
  assert.equal(await draft.innerText(), 'Đoạn gốc')
  assert.doesNotMatch(await page.evaluate(() => localStorage.getItem('latex-workspace-v1')), /Kiểm tra tài liệu tham khảo/)
  await notes()
  await click('Xóa')
  await click('Xác nhận xóa')
  await dialog.getByText('0 mục đang mở · 0 mục').waitFor()
  console.log('Local notes: selection, resolve, reload, reopen, jump, workspace isolation and deletion passed.')
} finally {
  await browser?.close()
  await server.close()
}
