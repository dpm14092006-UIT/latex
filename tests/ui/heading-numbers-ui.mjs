// Numbers of headings: typed ones are recognised on leaving the line and in a paste; documents from before 0.9.0 keep the counted ones.
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import { createProject, createTask } from '../../src/services/workspace/WorkspaceData.js'
import { openMenu } from '../support/sheet-ui.mjs'

const block = (type, value, level) => ({ type, ...(level ? { attrs: { level } } : {}), content: [{ type: 'text', text: value }] })
const old = createTask('Bài cũ', { type: 'doc', content: [
  block('heading', 'Giới thiệu', 1), block('heading', 'Phạm vi', 2), block('heading', '4 Kết quả', 1), block('heading', 'Bảng số liệu', 2), block('paragraph', 'Dữ liệu'), block('paragraph', 'Đoạn cuối'),
] })
delete old.settings.automaticHeadings
const project = createProject('Luận văn', old)

const server = await createServer({ server: { host: '127.0.0.1', port: 0 }, logLevel: 'error' })
await server.listen()
let browser
try {
  browser = await chromium.launch({ headless: true })
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 1000 } })).newPage()
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.setDefaultTimeout(10000)
  await page.addInitScript(value => { localStorage.setItem('latex-workspace-v1', JSON.stringify(value)); localStorage.setItem('latex-pdf-batch-mode', 'manual') },
    { version: 1, projects: [project], activeProjectId: project.id, mode: 'write', activeTab: 'write', latexOpen: true })
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}`)
  const draft = page.locator('.tiptap'), side = page.locator('.side-outline')
  const margin = value => page.waitForFunction(expected => [...globalThis.document.querySelectorAll('.tiptap .heading-number')].map(node => node.dataset.number).join(' ') === expected, value)
  const blocks = () => draft.evaluate(dom => dom.editor.getJSON().content.map(node => `${node.attrs?.level || 'p'} ${node.content?.[0].text || ''}`))

  // An old document is counted as before; the text itself is not touched.
  await margin('1 1.1 4 4.1')
  assert.deepEqual(await side.locator('button').allInnerTexts(), ['1 Giới thiệu', '1.1 Phạm vi', '4 Kết quả', '4.1 Bảng số liệu'])
  assert.deepEqual((await blocks()).slice(0, 4), ['1 Giới thiệu', '2 Phạm vi', '1 4 Kết quả', '2 Bảng số liệu'])

  // A number typed in front of existing words makes a heading once the caret leaves the line.
  await draft.locator('p').first().click()
  await page.waitForTimeout(250)
  await page.keyboard.press('Home')
  await page.keyboard.type('5.2 ')
  assert.equal((await blocks())[4], 'p 5.2 Dữ liệu')
  await draft.locator('p').last().click()
  await margin('1 1.1 4 4.1 5.2')
  assert.equal((await blocks())[4], '2 5.2 Dữ liệu')

  // Every numbered title of a paste is recognised, not only the last one.
  await page.keyboard.press('End')
  await page.keyboard.press('Enter')
  await draft.evaluate(dom => {
    const clipboardData = new globalThis.DataTransfer()
    clipboardData.setData('text/plain', '6 Bàn luận\n\nNội dung.\n\n6.1 Hạn chế\n\n3 học sinh tham gia.')
    dom.dispatchEvent(new globalThis.ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))
  })
  await margin('1 1.1 4 4.1 5.2 6 6.1')
  assert.equal((await blocks()).at(-1), 'p 3 học sinh tham gia.')

  // The author may stop the counting; typed numbers stay.
  await openMenu(page, 'file')
  await page.getByRole('menuitem', { name: 'Thiết lập trang và tác giả' }).click()
  const counting = page.getByLabel('Tự đánh số tiêu đề chưa có số')
  assert.equal(await counting.isChecked(), true)
  await counting.uncheck()
  await page.keyboard.press('Escape')
  await margin('# # 4 # 5.2 6 6.1')

  assert.deepEqual(errors, [])
  console.log('Heading numbers UI passed: old document counted, typed and pasted numbers recognised, counting can be turned off.')
} finally {
  await browser?.close()
  await server.close()
}
