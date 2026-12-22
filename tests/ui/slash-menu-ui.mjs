// UI test for the "/" quick-insert menu in the draft editor.
/* global window, document, getComputedStyle */
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import { createTask, createProject } from '../../src/services/workspace/WorkspaceData.js'

const output = 'artifacts/slash-menu'
await mkdir(output, { recursive: true })
const paragraph = text => ({ type: 'paragraph', content: [{ type: 'text', text }] })
const sampleDocument = { type: 'doc', content: [
  { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'Chèn nhanh' }] },
  paragraph('Đoạn đầu tiên của bản thảo.'),
] }
const task = createTask('Thử menu chèn nhanh', sampleDocument)
const project = createProject('Kiểm thử', task)
const fixture = { version: 1, projects: [project], activeProjectId: project.id, mode: 'write', activeTab: 'write', pdfMode: 'manual' }
const server = await createServer({ server: { host: '127.0.0.1', port: 5197, strictPort: true } })
await server.listen()
let browser
try {
  browser = await chromium.launch({ headless: true })
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } })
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
  await page.goto('http://127.0.0.1:5197')
  const editor = page.locator('.tiptap')
  await editor.locator('p', { hasText: 'Đoạn đầu tiên' }).waitFor()
  const listbox = page.getByRole('listbox', { name: 'Chèn nhanh' })
  // A fresh empty paragraph at the end of the document.
  const newParagraph = async () => {
    await editor.evaluate(element => {
      const last = Array.from(element.querySelectorAll(':scope > p, :scope > h1, :scope > h2')).at(-1)
      element.focus()
      window.getSelection().selectAllChildren(last)
      window.getSelection().collapseToEnd()
    })
    await page.waitForTimeout(50)
    await page.keyboard.press('Enter')
    const empty = await editor.evaluate(() => {
      const selection = window.getSelection()
      const block = selection.anchorNode?.nodeType === 1 ? selection.anchorNode : selection.anchorNode?.parentElement
      return block?.closest('p')?.textContent === '' && !block.closest('table')
    })
    assert.ok(empty, 'caret in a new empty paragraph')
  }

  // "/" in an empty paragraph opens the menu; "bang" filters to the table; Enter inserts it.
  await newParagraph()
  await page.keyboard.type('/')
  await listbox.waitFor()
  assert.ok(await listbox.getByRole('option').count() > 10, 'all commands listed')
  const box = await listbox.boundingBox()
  assert.ok(box.y >= 0 && box.y + box.height <= 900 && box.x >= 0 && box.x + box.width <= 1400, 'menu stays in the viewport')
  await page.screenshot({ path: `${output}/open.png` })
  await page.keyboard.type('bang')
  assert.match(await listbox.getByRole('option').first().textContent(), /Bảng 3 × 3/)
  assert.equal(await listbox.getAttribute('aria-activedescendant'), await listbox.getByRole('option').first().getAttribute('id'))
  await page.keyboard.press('Enter')
  await listbox.waitFor({ state: 'detached' })
  await editor.locator('table').first().waitFor()
  assert.equal(await editor.locator('table tr').count(), 3, '3 rows')
  assert.equal(await editor.locator('table tr').first().locator('th, td').count(), 3, '3 columns')
  assert.equal((await editor.textContent()).includes('/bang'), false, '"/bang" removed')

  // "/tieu de 2" + Enter turns the paragraph into a level-2 heading.
  await newParagraph()
  await page.keyboard.type('/tieu de 2')
  await listbox.waitFor()
  assert.match(await listbox.getByRole('option').first().textContent(), /Tiêu đề 2/)
  await page.keyboard.press('Enter')
  await listbox.waitFor({ state: 'detached' })
  await editor.locator('h2').first().waitFor()
  assert.equal(await editor.locator('h2').count(), 1)
  await page.keyboard.type('Mục mới')
  assert.equal((await editor.locator('h2').first().textContent()).trim(), 'Mục mới')

  // Arrow keys move the active option.
  await newParagraph()
  await page.keyboard.type('/')
  await listbox.waitFor()
  await page.keyboard.press('ArrowDown')
  assert.equal(await listbox.getByRole('option').nth(1).getAttribute('aria-selected'), 'true')
  await page.keyboard.press('ArrowUp')
  assert.equal(await listbox.getByRole('option').nth(0).getAttribute('aria-selected'), 'true')

  // Escape closes and leaves the "/" in place; typing on does not reopen it.
  await page.keyboard.press('Escape')
  await listbox.waitFor({ state: 'detached' })
  await page.keyboard.type('x')
  assert.equal(await listbox.count(), 0)
  assert.ok((await editor.textContent()).includes('/x'), '"/" kept after Escape')

  // A "/" inside a word does not open; a space after a query with no match closes.
  await newParagraph()
  await page.keyboard.type('a/b')
  assert.equal(await listbox.count(), 0, 'no menu inside a word')
  await page.keyboard.type(' /zzz')
  await listbox.waitFor()
  assert.equal(await listbox.getByRole('option').first().textContent(), 'Không có lệnh phù hợp')
  await page.keyboard.type(' ')
  await listbox.waitFor({ state: 'detached' })

  // Deleting the "/" closes; clicking an option applies it.
  await newParagraph()
  await page.keyboard.type('/')
  await listbox.waitFor()
  await page.keyboard.press('Backspace')
  await listbox.waitFor({ state: 'detached' })
  await page.keyboard.type('/kẻ')
  await listbox.getByRole('option', { name: /Đường kẻ ngang/ }).click()
  await listbox.waitFor({ state: 'detached' })
  await editor.locator('hr').first().waitFor()

  // Dark theme uses the theme tokens.
  await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'))
  await newParagraph()
  await page.keyboard.type('/')
  await listbox.waitFor()
  const background = await listbox.evaluate(element => getComputedStyle(element).backgroundColor)
  assert.notEqual(background, 'rgb(255, 255, 255)', 'dark background in dark theme')
  await page.screenshot({ path: `${output}/dark.png` })
  await page.keyboard.press('Escape')

  assert.deepEqual(errors, [])
  console.log('Slash menu UI test passed.')
} finally {
  await browser?.close()
  await server.close()
}
