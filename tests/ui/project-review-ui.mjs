import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import { createProject, createTask } from '../../src/services/workspace/WorkspaceData.js'
import { openSummary } from '../support/sheet-ui.mjs'

const doc = {type:'doc',content:[{type:'paragraph',content:[{type:'text',text:'Ví dụ  toán toán'}]}]}
const project = createProject('Kiểm thử',createTask('Một',{type:'doc',content:[
  {type:'heading',attrs:{level:1},content:[{type:'text',text:'Nghiên cứu'}]},
  ...doc.content,
]}))
project.tasks.push(createTask('Hai',doc))
project.tasks.push(createTask('Ba',{type:'doc',content:[{type:'paragraph',content:[{type:'inlineMath',attrs:{latex:'x^2'}}]}]}))
project.tasks.push({...createTask('Bốn'),includeInCompilation:false,sourceEdited:true,sourceDraft:'First line\nuniqueLatex'})
project.tasks.push({...createTask('Năm',{type:'doc',content:[{type:'paragraph',content:[{type:'text',text:'phân trang '.repeat(151)}]}]}),includeInCompilation:false})
const server = await createServer({server:{host:'127.0.0.1',port:5197,strictPort:true}})
await server.listen()
let browser
try {
  browser = await chromium.launch()
  const page = await browser.newPage()
  page.setDefaultTimeout(4500)
  page.on('pageerror', e => console.error(e))
  await page.addInitScript(project => {
    const { Worker } = globalThis
    globalThis.reviewRuns = 0
    globalThis.Worker = class extends Worker {
      constructor(url, options) { super(url, options); if (String(url).includes('project-review')) globalThis.reviewRuns += 1 }
    }
    localStorage.setItem('latex-workspace-v1', JSON.stringify({projects:[project],activeProjectId:project.id,mode:'write'}))
    localStorage.setItem('latex-pdf-batch-mode','manual')
  },project)
  await page.goto('http://127.0.0.1:5197')
  const draft = page.locator('.tiptap')
  await draft.waitFor()
  const click = name => page.getByRole('button',{name}).first().click()
  const tools = async query => {
    await page.keyboard.press('Control+k')
    await page.getByRole('combobox', { name: 'Tìm lệnh' }).fill(query)
    await page.keyboard.press('Enter')
  }
  await tools('Tìm và thay thế toàn')
  await page.getByLabel(/Biểu thức chính quy/).check()
  assert.ok(await page.getByLabel('Bỏ qua dấu tiếng Việt').isDisabled())
  await page.getByLabel('Tìm nội dung',{exact:true}).fill('(')
  await click(/^Xem trước$/)
  await page.getByText('Biểu thức chính quy không hợp lệ.').waitFor()
  await page.getByLabel('Tìm nội dung',{exact:true}).fill('toán\\s+toán')
  await page.getByLabel('Thay bằng',{exact:true}).fill('lý')
  await click(/^Xem trước$/)
  await click(/Áp dụng 2 thay thế/)
  assert.match(await draft.innerText(),/lý/)
  await click(/Hoàn tác lần/)
  await page.keyboard.press('Escape')
  await tools('Kiểm tra dự án trước')
  await page.getByText('4 mục cần xem lại').waitFor()
  // Drawing the app again, here for a narrow window, does not start the review over.
  const reviewRuns = await page.evaluate(() => globalThis.reviewRuns)
  assert.ok(reviewRuns > 0)
  await page.setViewportSize({ width: 700, height: 720 })
  await page.waitForTimeout(400)
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.waitForTimeout(400)
  assert.equal(await page.evaluate(() => globalThis.reviewRuns), reviewRuns)
  await page.keyboard.press('Escape')
  await tools('Tìm và thay thế toàn')
  await page.getByLabel('Tìm nội dung',{exact:true}).fill('toan')
  await click(/^Xem trước$/)
  await page.getByText('0 kết quả',{exact:true}).waitFor()
  await page.getByLabel('Bỏ qua dấu tiếng Việt').check()
  await page.getByLabel('Thay bằng',{exact:true}).fill('lý')
  await click(/^Xem trước$/)
  await click(/Áp dụng 4 thay thế/)
  assert.match(await draft.innerText(),/lý lý/)
  await click(/Hoàn tác lần/)
  assert.match(await draft.innerText(),/toán toán/)
  await page.keyboard.press('Escape')
  await tools('Tìm và thay thế toàn')
  await page.getByLabel('Biểu thức chính quy').check()
  await page.getByLabel('Loại nội dung tìm').selectOption('heading')
  await page.getByLabel('Tìm nội dung',{exact:true}).fill('nghiên cứu')
  await page.getByLabel('Thay bằng',{exact:true}).fill('khảo sát')
  await click(/^Xem trước$/)
  await page.getByText(/Tiêu đề · .*nghiên cứu/i).waitFor()
  await click(/Áp dụng 1 thay thế/)
  assert.match(await draft.locator('h1').innerText(),/khảo sát/i)
  await click(/Hoàn tác lần/)
  assert.match(await draft.locator('h1').innerText(),/nghiên cứu/i)
  await page.keyboard.press('Escape')
  await tools('Tìm và thay thế toàn')
  await page.getByLabel('Tìm nội dung',{exact:true}).fill('toán')
  await click(/^Xem trước$/)
  await page.locator('.mono-command-results button').last().click()
  await page.waitForFunction(() => globalThis.getSelection().toString() === 'toán')
  assert.equal(await page.evaluate(()=>globalThis.getSelection().anchorOffset),12)
  async function mathSearch(needle) {
    await tools('Tìm và thay thế toàn')
    await page.getByLabel('Tìm công thức và mã LaTeX').check()
    await page.getByLabel('Tìm nội dung',{exact:true}).fill(needle)
    await click(/^Xem trước$/)
    await page.locator('.mono-command-results button').first().click()
  }
  await tools('Tìm và thay thế toàn')
  await page.getByLabel('Tìm nội dung',{exact:true}).fill('phân trang')
  await click(/^Xem trước$/)
  for (let i=0;i<3;i++) await click(/^Trang sau$/)
  assert.equal(await page.locator('.mono-command-results button').count(),1)
  await page.keyboard.press('Escape')
  await mathSearch('x^2')
  await page.locator('.tiptap .ProseMirror-selectednode').waitFor()
  await mathSearch('uniqueLatex')
  await page.locator('.cm-content').waitFor()
  await page.waitForFunction(() => globalThis.getSelection().toString() === 'uniqueLatex')
  await tools('Tạo dự án nhiều chương · Khóa luận')
  await draft.getByText('Lý do chọn đề tài').waitFor()
  await openSummary(page)
  await draft.getByText('Hướng phát triển').waitFor()
  assert.equal(await draft.locator('h1').count(),5)
  console.log('Project review, preview, replace, undo and academic outlines passed')
} finally { await browser?.close(); await server.close() }
