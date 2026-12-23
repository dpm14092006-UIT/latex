import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import { createProject, createTask } from '../../src/services/workspace/WorkspaceData.js'
import { primaryKey } from '../support/platform-keys.mjs'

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
  const drawer = page.getByRole('complementary', { name: 'Bình luận và việc cần làm' })
  const click = name => drawer.getByRole('button', { name, exact: true }).click()
  async function notes() {
    await page.keyboard.press(primaryKey + '+k')
    await page.getByLabel('Tìm lệnh', { exact:true }).fill('TODO')
    await page.getByRole('option', { name: /Bình luận và việc/ }).click()
    await drawer.waitFor()
  }
  async function file(name) {
    await click('Sao lưu và nhập ghi chú')
    await page.getByRole('menuitem', { name, exact: true }).click()
  }
  const done = drawer.getByRole('region', { name: 'Ghi chú đã giải quyết' })
  await draft.getByText('Đoạn gốc').click()
  // ProseMirror undoes a move to the document start within 200 ms of focus,
  // taking it for the browser's focus reset. A person cannot press Home that fast.
  await page.waitForTimeout(250)
  await page.keyboard.press('Home')
  await page.keyboard.press('Shift+End')
  await page.waitForFunction(() => globalThis.getSelection()?.toString() === 'Đoạn gốc')
  await page.evaluate(() => new Promise(resolve => globalThis.requestAnimationFrame(resolve)))
  await notes()
  assert.match(await drawer.locator('blockquote').innerText(), /Đoạn gốc/)
  await drawer.getByLabel('Nội dung ghi chú').fill('Kiểm tra tài liệu tham khảo')
  await drawer.getByRole('checkbox').check()
  await click('Thêm ghi chú')
  await click('Giải quyết')
  await page.reload()
  await draft.click()
  await notes()
  await done.getByText('Việc cần làm').waitFor()
  await click('Mở lại')
  await click('Đi tới đoạn')
  await page.waitForFunction(() => globalThis.getSelection()?.toString() === 'Đoạn gốc')
  assert.equal(await draft.innerText(), 'Đoạn gốc')
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('latex-workspace-v1')).projects[0].tasks[0])
  assert.equal(saved.notes[0].text, 'Kiểm tra tài liệu tham khảo')
  assert.doesNotMatch(JSON.stringify(saved.document), /Kiểm tra tài liệu tham khảo/)
  const [download] = await Promise.all([page.waitForEvent('download'), file('Sao lưu ghi chú')])
  assert.match(download.suggestedFilename(), /^ghi-chu-.*\.json$/)
  const backupPath = await download.path()
  await click('Xóa')
  await click('Xác nhận xóa')
  await drawer.locator('article').waitFor({ state: 'detached' })
  const picker = drawer.locator('input[type=file]')
  await picker.setInputFiles(backupPath)
  await drawer.getByText(/Thêm 1 ghi chú, bỏ qua 0/).waitFor()
  await click('Gộp vào tài liệu này')
  await click('Giải quyết')
  await picker.setInputFiles(backupPath)
  await drawer.getByText(/Thêm 0 ghi chú, bỏ qua 1/).waitFor()
  await done.getByText('Việc cần làm').waitFor()
  await picker.setInputFiles({name:'broken.json',mimeType:'application/json',buffer:Buffer.from('{')})
  await drawer.getByText(/Chưa nhập ghi chú/).waitFor()
  await page.reload()
  await draft.click()
  await notes()
  await done.getByText('Việc cần làm').waitFor()
  assert.equal(await drawer.locator('article').count(), 1)
  console.log('Local notes: selection, resolve, reload, jump, isolation, deletion, backup and duplicate-safe restore passed.')
} finally {
  await browser?.close()
  await server.close()
}
