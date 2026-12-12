import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import { createProject, createTask } from '../src/services/WorkspaceData.js'

const doc = {type:'doc',content:[{type:'paragraph',content:[{type:'text',text:'Ví dụ  toán toán'}]}]}
const project = createProject('Kiểm thử',createTask('Một',doc))
project.tasks.push(createTask('Hai',doc))
const server = await createServer({server:{host:'127.0.0.1',port:5197,strictPort:true}})
await server.listen()
let browser
try {
  browser = await chromium.launch()
  const page = await browser.newPage()
  page.setDefaultTimeout(4500)
  page.on('pageerror', e => console.error(e))
  await page.addInitScript(project => {
    localStorage.setItem('latex-workspace-v1', JSON.stringify({projects:[project],activeProjectId:project.id,mode:'write'}))
    localStorage.setItem('latex-pdf-batch-mode','manual')
  },project)
  await page.goto('http://127.0.0.1:5197')
  const draft = page.locator('.tiptap')
  await draft.waitFor()
  const click = name => page.getByRole('button',{name}).first().click()
  const tools = async name => {
    await page.keyboard.press('Control+k')
    await click(name)
  }
  await tools(/Kiểm tra dự án trước/)
  await page.getByText('4 mục cần xem lại').waitFor()
  await page.keyboard.press('Escape')
  await tools(/Tìm và thay thế toàn/)
  await page.getByLabel('Tìm nội dung',{exact:true}).fill('toán')
  await page.getByLabel('Thay bằng',{exact:true}).fill('lý')
  await click(/^Xem trước$/)
  await click(/Áp dụng 4 thay thế/)
  assert.match(await draft.innerText(),/lý lý/)
  await click(/Hoàn tác lần/)
  assert.match(await draft.innerText(),/toán toán/)
  await page.keyboard.press('Escape')
  await tools(/Tạo dự án nhiều chương · Khóa luận/)
  await draft.getByText('Lý do chọn đề tài').waitFor()
  await page.locator('.mono-tree-summary').click()
  await draft.getByText('Hướng phát triển').waitFor()
  assert.equal(await draft.locator('h1').count(),5)
  console.log('Project review, preview, replace, undo and academic outlines passed')
} finally { await browser?.close(); await server.close() }
