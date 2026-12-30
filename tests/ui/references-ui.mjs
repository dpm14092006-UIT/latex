// Cross-references and footnotes: insert from the menu and "/", printed numbers in the draft, edit by click, copy without a second label.
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import { createProject, createTask } from '../../src/services/workspace/WorkspaceData.js'
import { openMenu } from '../support/sheet-ui.mjs'

const text = value => ({ type: 'text', text: value })
const heading = (level, value) => ({ type: 'heading', attrs: { level }, content: [text(value)] })
const project = createProject('Luận văn', createTask('Chương một', { type: 'doc', content: [
  heading(1, 'Giới thiệu'), heading(2, 'Phạm vi'), { type: 'blockMath', attrs: { latex: 'E=mc^2' } }, { type: 'paragraph', content: [text('Xem mục ')] },
] }))
project.tasks.push(createTask('Chương hai', { type: 'doc', content: [{ ...heading(1, 'Kết quả'), attrs: { level: 1, label: 'chapter:two' } }] }))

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
  const draft = page.locator('.tiptap'), dialog = page.getByRole('dialog')
  const references = draft.locator('.is-crossReference'), notes = draft.locator('.is-footnote')
  const shown = locator => locator.evaluateAll(nodes => nodes.map(node => node.dataset.referenceNumber))
  const setNumber = async value => {
    await draft.locator('h2 .heading-number').click()
    await page.locator('#heading-number').fill(value)
    await page.locator('#heading-number').press('Enter')
    await draft.locator('h2 [data-number="' + value + '"]').waitFor()
  }
  await setNumber('1.1')
  await draft.locator('p').last().click()
  await page.keyboard.press('End')
  await openMenu(page, 'insert')
  await page.getByRole('menuitem', { name: 'Tham chiếu chéo' }).click()
  await dialog.getByRole('tab', { name: 'Công thức' }).waitFor()
  assert.equal(await dialog.getByRole('searchbox').evaluate(node => node === node.ownerDocument.activeElement), true)
  assert.equal(await dialog.locator('.reference-pick').count(), 4, 'this document and the labelled heading of the other one')
  await dialog.getByRole('searchbox').fill('pham vi')
  await page.keyboard.press('Enter')
  assert.deepEqual(await shown(references), ['1.1'])
  await page.keyboard.type(' và ')
  assert.equal(await draft.locator('p').last().evaluate(node => node.lastChild.textContent), ' và ', 'typing goes on after the reference')

  // One undo takes back the reference and the label it created.
  await page.keyboard.press('Control+z')
  await page.keyboard.press('Control+z')
  assert.equal(await references.count(), 0)
  assert.equal(await draft.locator('h2').getAttribute('data-label'), null)
  await page.keyboard.press('Control+y')
  await page.keyboard.press('Control+y')
  const label = await draft.locator('h2').getAttribute('data-label')
  assert.equal(label, 'sec:pham-vi', 'the number, which may change, stays out of the label')

  // Only an explicit change to the referenced heading changes its number.
  await draft.evaluate(dom => dom.editor.commands.insertContentAt(0, { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'Mở đầu' }] }))
  assert.deepEqual(await shown(references), ['1.1'])
  await setNumber('2.1')
  assert.equal(await draft.locator('h2').getAttribute('data-label'), label)
  assert.deepEqual(await shown(references), ['2.1'])

  // Without a number the reference shows the title, as in the PDF.
  await draft.locator('h2 .heading-number').click()
  await page.getByRole('button', { name: 'Bỏ số' }).click()
  assert.deepEqual(await shown(references), [(await draft.locator('h2').textContent()).trim()])
  assert.equal(await references.first().getAttribute('data-missing'), null)
  await setNumber('2.1')

  await references.first().click()
  await dialog.getByRole('heading', { name: 'Sửa tham chiếu' }).waitFor()
  assert.match(await dialog.locator('li.is-current').textContent(), /2\.1.*Phạm vi/)
  await dialog.getByRole('tab', { name: 'Công thức' }).click()
  await dialog.locator('.reference-pick').click()
  assert.deepEqual(await shown(references), ['1'])
  assert.equal(await draft.locator('[data-type="block-math"]').getAttribute('data-equation-number'), '(1)')

  await draft.locator('p').last().click()
  await page.keyboard.press('End')
  await page.keyboard.type(' /chu thich')
  await page.keyboard.press('Enter')
  await dialog.getByRole('textbox', { name: 'Nội dung chú thích' }).fill('Số liệu năm 2026')
  await page.keyboard.press('Control+Enter')
  assert.deepEqual(await shown(notes), ['1'])
  assert.equal(await notes.getAttribute('title'), 'Số liệu năm 2026')
  await notes.click()
  await dialog.getByRole('textbox', { name: 'Nội dung chú thích' }).fill('Số liệu năm 2025')
  await dialog.getByRole('button', { name: 'Lưu chú thích' }).click()
  assert.equal(await notes.getAttribute('title'), 'Số liệu năm 2025')

  // A pasted copy of a labelled block drops the label; the original keeps it.
  await draft.evaluate(dom => {
    const { editor } = dom
    const { from } = [...editor.state.doc.content.content.keys()].map(index => ({ index, from: editor.state.doc.content.content.slice(0, index).reduce((sum, node) => sum + node.nodeSize, 0) })).find(({ index }) => editor.state.doc.child(index).type.name === 'blockMath')
    editor.view.pasteHTML(editor.view.serializeForClipboard(editor.state.doc.slice(from, from + 1)).dom.innerHTML)
  })
  const labels = () => draft.evaluate(dom => { const found = []; dom.editor.state.doc.descendants(node => { if (node.type.name === 'blockMath') found.push(node.attrs.label) }); return found })
  assert.deepEqual((await labels()).sort(), ['', 'eq:1'])

  // Renaming a label in the block card keeps the reference; removing the target marks it.
  await draft.evaluate(dom => {
    let at
    dom.editor.state.doc.descendants((node, pos) => { if (node.attrs.label === 'eq:1') at = pos })
    dom.editor.commands.setNodeSelection(at)
  })
  await page.getByRole('textbox', { name: 'Nhãn công thức LaTeX' }).fill('eq:nang-luong')
  await page.keyboard.press('Tab')
  assert.deepEqual(await shown(references), ['1'])
  await page.getByRole('button', { name: 'Xóa khối' }).click()
  assert.equal(await references.getAttribute('data-missing'), '')
  await references.click()
  await dialog.getByText('Không tìm thấy nhãn eq:nang-luong').waitFor()
  await dialog.getByRole('button', { name: 'Xóa tham chiếu' }).click()
  assert.equal(await references.count(), 0)

  // KaTeX paints explicit tags itself. A long equation must scroll with its
  // tag after the final symbol, while short equations remain centered.
  await draft.evaluate(dom => dom.editor.commands.setContent({ type: 'doc', content: [
    { type: 'blockMath', attrs: { latex: 'x=y\\tag{4}' } },
    { type: 'blockMath', attrs: { latex: 'a+'.repeat(48) + 'z\\tag{5}' } },
  ] }))
  const equations = await draft.locator('[data-type="block-math"]').evaluateAll(async blocks => {
    await blocks[0].ownerDocument.fonts.ready
    return blocks.map(block => {
      const bases = block.querySelectorAll('.katex-html > .katex-base')
      const left = bases[0].getBoundingClientRect().left
      const right = bases[bases.length - 1].getBoundingClientRect().right
      const tag = block.querySelector('.katex-tag > .mord').getBoundingClientRect()
      const box = block.getBoundingClientRect()
      return { gap: tag.left - right, offset: (left + right - box.left - box.right) / 2, overflow: block.scrollWidth - block.clientWidth }
    })
  })
  assert.ok(equations[1].overflow > 0 && equations[1].gap > 0, 'the number follows the overflowing equation')
  assert.ok(equations[0].gap > 0 && Math.abs(equations[0].offset) < 1, 'short equations stay centered')
  assert.deepEqual(errors, [])
  console.log('Cross-references and footnotes passed.')
} finally { await browser?.close(); await server.close() }
