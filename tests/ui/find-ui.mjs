import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import { createProject, createTask } from '../../src/services/workspace/WorkspaceData.js'
import { documentStartKey, primaryKey } from '../support/platform-keys.mjs'

const text = (value, ...marks) => ({ type: 'text', text: value, marks: marks.map(type => ({ type })) })
const paragraph = (...content) => ({ type: 'paragraph', content })
const task = createTask('Tìm', { type: 'doc', content: [
  paragraph(text('Dữ liệu và '), text('dữ', 'bold'), text(' liệu trạm.')),
  paragraph(text('😀 𝑥 dữ liệu sau emoji.')),
  paragraph(text('Bộ dữ liệux khác.')),
] })
const project = createProject('Kiểm thử', task)
const server = await createServer({ server: { host: '127.0.0.1', port: 0 } })
await server.listen()
let browser
try {
  browser = await chromium.launch()
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  page.setDefaultTimeout(10_000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.addInitScript(initial => {
    localStorage.setItem('latex-workspace-v1', JSON.stringify(initial))
    localStorage.setItem('latex-pdf-batch-mode', 'manual')
  }, { version: 1, projects: [project], activeProjectId: project.id, mode: 'write', activeTab: 'write' })
  await page.goto(server.resolvedUrls.local[0])
  const draft = page.locator('.tiptap'), lines = draft.locator('p')
  const goToStart = async () => {
    // ProseMirror takes a jump to the start within 200 ms of focus for a browser fault and undoes it.
    await page.waitForTimeout(250)
    await page.keyboard.press(documentStartKey)
    await page.waitForFunction(() => globalThis.document.querySelector('.tiptap').editor.state.selection.from === 1)
  }
  await lines.first().click()
  await goToStart()
  await page.keyboard.press(`${primaryKey}+f`)
  const bar = page.getByRole('search', { name: 'Tìm trong bản thảo' })
  const query = bar.getByRole('textbox', { name: 'Tìm trong bản thảo' })
  const shows = value => page.waitForFunction(expected => globalThis.document.querySelector('.find-bar output').textContent === expected, value)
    .catch(async () => { throw new Error(`the find bar shows ${await bar.locator('output').textContent()} instead of ${value}`) })

  // Every match is marked and counted, also across bold text, and stepping goes round both ways.
  await query.fill('dữ liệu')
  await shows('1/4')
  assert.equal(await draft.locator('.find-match.is-current').first().textContent(), 'Dữ liệu')
  await query.press('Enter')
  await shows('2/4')
  await query.press('Shift+Enter')
  await query.press('Shift+Enter')
  await shows('4/4')
  await bar.getByRole('button', { name: 'Chỉ khớp nguyên từ' }).click()
  await page.waitForFunction(() => globalThis.document.querySelector('.find-bar output').textContent.endsWith('/3'))
  await bar.getByRole('button', { name: 'Phân biệt hoa thường' }).click()
  await page.waitForFunction(() => globalThis.document.querySelector('.find-bar output').textContent.endsWith('/2'))

  // The replacement is plain text even when it looks like HTML, and one undo brings everything back.
  const before = await lines.allTextContents()
  await bar.getByRole('button', { name: 'Thay thế' }).click()
  await bar.getByRole('textbox', { name: 'Thay bằng' }).fill('<b>số & liệu</b>')
  await bar.getByRole('button', { name: 'Thay tất cả' }).click()
  await shows('Đã thay 2 chỗ')
  assert.deepEqual(await lines.allTextContents(), ['Dữ liệu và <b>số & liệu</b> trạm.', '😀 𝑥 <b>số & liệu</b> sau emoji.', 'Bộ dữ liệux khác.'])
  await bar.getByRole('button', { name: 'Đóng tìm kiếm' }).click()
  assert.equal(await draft.locator('.find-match').count(), 0)
  await page.keyboard.press(`${primaryKey}+z`)
  assert.deepEqual(await lines.allTextContents(), before)

  // The bar opens again with the last search; replacing one match moves on to the next.
  await goToStart()
  await page.keyboard.press(`${primaryKey}+f`)
  assert.equal(await query.inputValue(), 'dữ liệu')
  await shows('1/2')
  await bar.getByRole('button', { name: 'Thay thế' }).click()
  await bar.getByRole('textbox', { name: 'Thay bằng' }).fill('ảnh')
  await bar.getByRole('button', { name: 'Thay', exact: true }).click()
  await shows('1/1')
  assert.equal(await lines.first().textContent(), 'Dữ liệu và ảnh trạm.')
  await query.fill('không có chữ này')
  await shows('Không thấy')
  assert.deepEqual(errors, [])
  console.log('Find bar UI test passed.')
} finally { await browser?.close(); await server.close() }
