/* global document */
// The IEEE draft: two balanced columns, tables fitted to them, and the
// appendix and the references in tabs of their own.
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import { createProject, createTask } from '../../src/services/workspace/WorkspaceData.js'

const words = 'evidence from regional agriculture demonstrates the consequences of measuring these conditions'.split(' ')
const text = (index, count) => Array.from({ length: count }, (_, word) => words[(index + word) % words.length]).join(' ')
const paragraph = value => ({ type: 'paragraph', content: [{ type: 'text', text: value }] })
const heading = (value, level = 1) => ({ type: 'heading', attrs: { level }, content: [{ type: 'text', text: value }] })
const table = rows => ({ type: 'table', content: rows.map((row, index) => ({ type: 'tableRow', content: row.map(cell => ({ type: index ? 'tableCell' : 'tableHeader', content: [paragraph(cell)] })) })) })
const narrow = table([['Component', 'National', 'Regional'], ['Dependent variable', 'National GDP growth (YoY)', 'National GDP growth (YoY)'], ['Economic indicators', '23', '23']])
const wide = table([['Window', 'Model', 'RMSE', 'MAE', 'MAPE', 'R2 OOS', 'Rank', 'Total p'], ...Array.from({ length: 9 }, (_, index) => ['2013Q1', `ExtraTrees ${index}`, '0.0322', '0.0212', '31.97', '0.1165', '1', '13'])])
const body = Array.from({ length: 60 }, (_, index) => index % 12 === 0 ? [heading(`Section ${index / 12 + 1}`), paragraph(text(index, 60))]
  : index % 12 === 4 ? [paragraph(`Table ${index}. Narrow`), narrow]
    : index % 12 === 8 ? [paragraph(`Table ${index}. Wide`), wide, paragraph('Note. Values are rounded.')]
      : index % 12 === 10 ? [{ type: 'blockMath', attrs: { latex: index === 10 ? 'a+'.repeat(15) + 'z\\tag{5}' : '\\int_0^1 f(x)\\,dx' } }]
        : [paragraph(text(index, 40 + (index * 37) % 140))]).flat()
const makeTask = (title, content, template) => ({ ...createTask(title, { type: 'doc', content }), activeDocumentTemplateId: template })
const ieee = makeTask('IEEE', body, 'ieee-conference')
const article = makeTask('Article', [heading('Introduction'), paragraph('One column.'), heading('References'), paragraph('[1] Typed before tabs.')], 'research-article')
const project = { ...createProject('Two columns', ieee), tasks: [ieee, article] }

const server = await createServer({ server: { host: '127.0.0.1', port: 0, watch: null, hmr: false }, logLevel: 'error' })
let browser
try {
  await server.listen()
  browser = await chromium.launch()
  const errors = []
  const open = async activeTaskId => {
    const page = await browser.newPage({ viewport: { width: 1500, height: 900 } })
    page.on('pageerror', error => errors.push(error.message))
    page.setDefaultTimeout(15000)
    await page.addInitScript(value => {
      localStorage.setItem('latex-workspace-v1', JSON.stringify(value))
      localStorage.setItem('latex-pdf-batch-mode', 'manual')
    }, { version: 1, projects: [{ ...project, activeTaskId }], activeProjectId: project.id, mode: 'write' })
    // Exercise an initial column pass with fallback glyphs, before KaTeX arrives.
    if (activeTaskId === ieee.id) await page.route('**/KaTeX*.woff2*', async route => {
      await new Promise(resolve => setTimeout(resolve, 400))
      await route.continue()
    })
    await page.goto(server.resolvedUrls.local[0])
    await page.waitForSelector('.part-tabs')
    await page.waitForTimeout(1800)
    return page
  }
  const tab = (page, name) => page.getByRole('tab', { name, exact: true })
  const blocks = page => page.evaluate(() => {
    const list = []
    document.querySelector('.tiptap').editor.state.doc.forEach(node => list.push(node.type.name === 'pageBreak' ? '—' : node.textContent))
    return list
  })
  const shown = page => page.evaluate(() => [...document.querySelector('.tiptap').children].filter(node => node.offsetParent && !node.classList.contains('studio-page-spacer')).map(node => node.textContent))

  const page = await open(ieee.id)
  const checkPages = async label => {
    const formulas = await page.locator('.tiptap [data-type="block-math"]').evaluateAll(nodes =>
      nodes.map(node => ({ overflow: node.scrollWidth - node.clientWidth, size: node.style.fontSize })))
    assert.equal(formulas.length, 5)
    assert.ok(formulas[0].size && formulas[0].overflow === 0, `${label}: a long equation and its explicit tag fit the column`)
    assert.equal(formulas[1].size, '', `${label}: short equations keep their natural size`)
    const layout = await page.evaluate(() => {
      const paper = document.querySelector('.studio-paper'), root = document.querySelector('.tiptap')
      const zoom = parseFloat(paper.style.zoom) || 1, origin = paper.getBoundingClientRect(), left = root.getBoundingClientRect().left
      const boxes = [...root.children].filter(node => node.offsetParent && !node.classList.contains('studio-page-spacer')).flatMap(node => [...node.getClientRects()].map(rect => ({
        top: (rect.top - origin.top) / zoom, bottom: (rect.bottom - origin.top) / zoom, left: (rect.left - left) / zoom, width: rect.width / zoom, wide: node.classList.contains('is-wide'), table: node.classList.contains('tableWrapper'),
      }))).filter(box => box.bottom - box.top > 1)
      return { boxes, tables: [...root.querySelectorAll('.tableWrapper')].map(node => ({ wide: node.classList.contains('is-wide'), over: node.querySelector('table').getBoundingClientRect().width / zoom - node.getBoundingClientRect().width / zoom })) }
    })
    assert.equal(layout.tables.filter(item => item.wide).length, 5, `${label}: only the eight-column tables span`)
    assert.equal(layout.tables.length, 10)
    for (const item of layout.tables) assert.ok(item.over <= 1, `${label}: a table is ${item.over}px wider than its place`)
    const used = new Map()
    for (const box of layout.boxes) {
      const sheet = Math.floor(Math.max(0, box.top - 50) / 1276)
      assert.ok(box.top >= sheet * 1276 + 50 && box.bottom <= sheet * 1276 + 58 + 1086 + 6, `${label}: text leaves page ${sheet + 1}: ${JSON.stringify(box)}`)
      assert.ok(Math.abs(box.width - (box.wide ? 805 : 393)) <= 3, `${label}: ${JSON.stringify(box)}`)
      if (!box.wide) (used.get(sheet) || used.set(sheet, new Set()).get(sheet)).add(box.left > 200)
    }
    const sheets = [...used.keys()].sort((a, b) => a - b)
    assert.ok(sheets.length > 3)
    for (const sheet of sheets.slice(0, -1)) assert.equal(used.get(sheet).size, 2, `${label}: page ${sheet + 1} fills one column only`)
  }
  await checkPages('opened')
  await page.evaluate(count => {
    const { editor } = document.querySelector('.tiptap')
    let position = 0
    for (let index = 0; index < 5; index += 1) position += editor.state.doc.child(index).nodeSize
    editor.commands.insertContentAt(position + 1, 'inserted words '.repeat(count))
  }, 60)
  await page.waitForTimeout(1500)
  await checkPages('edited')
  await page.setViewportSize({ width: 900, height: 900 })
  await page.waitForTimeout(1200)
  await checkPages('narrow window')
  await page.setViewportSize({ width: 1500, height: 900 })
  await page.waitForTimeout(800)

  // Tabs create their part in print order, hide the others and keep the caret in.
  const before = await blocks(page)
  await tab(page, 'Tài liệu tham khảo').click()
  await page.keyboard.type('[1] A. Author, 2020.')
  await tab(page, 'Phụ lục').click()
  await page.keyboard.type('Survey questions')
  assert.deepEqual((await blocks(page)).slice(before.length), ['Appendix', 'Survey questions', 'References', '[1] A. Author, 2020.'])
  assert.deepEqual(await shown(page), ['Appendix', 'Survey questions'])
  await page.waitForTimeout(100)
  assert.equal(await page.evaluate(() => [...document.querySelectorAll('.studio-page-spacer')].filter(node => node.offsetParent).length), 0, 'page ends of the text do not show in the appendix')
  await page.keyboard.press('Control+a')
  await page.keyboard.press('Delete')
  await page.keyboard.press('Backspace')
  for (let index = 0; index < 3; index += 1) await page.keyboard.press('Backspace')
  for (const key of ['Delete', 'ArrowDown', 'ArrowUp', 'ArrowUp']) await page.keyboard.press(key)
  assert.equal(await tab(page, 'Phụ lục').getAttribute('aria-selected'), 'true')
  assert.deepEqual((await blocks(page)).slice(0, before.length), before, 'deleting inside a tab leaves the text alone')
  assert.deepEqual((await blocks(page)).slice(-2), ['References', '[1] A. Author, 2020.'])
  // The outline opens the tab a heading is in; an appendix left empty does not print.
  await page.evaluate(() => {
    const { editor } = document.querySelector('.tiptap')
    editor.commands.setTextSelection(editor.state.doc.content.size - 2)
  })
  assert.equal(await tab(page, 'Tài liệu tham khảo').getAttribute('aria-selected'), 'true')
  await page.close()

  // A list typed before there were tabs moves into its tab; one-column papers start the new part on a page of its own.
  const plain = await open(article.id)
  assert.deepEqual(await shown(plain), ['Introduction', 'One column.'])
  await tab(plain, 'Tài liệu tham khảo').click()
  assert.deepEqual(await shown(plain), ['References', '[1] Typed before tabs.'])
  await tab(plain, 'Phụ lục').click()
  assert.deepEqual(await blocks(plain), ['Introduction', 'One column.', '—', 'Appendix', '', 'References', '[1] Typed before tabs.'])
  assert.deepEqual(await shown(plain), ['Appendix', ''])
  await tab(plain, 'Bài viết').click()
  assert.deepEqual(await blocks(plain), ['Introduction', 'One column.', 'References', '[1] Typed before tabs.'], 'an empty appendix is removed again')
  await tab(plain, 'Tài liệu tham khảo').click()
  await plain.getByRole('button', { name: 'Vị trí trong PDF' }).click()
  await plain.getByRole('menuitem', { name: 'Bắt đầu ở trang mới' }).click()
  assert.deepEqual(await blocks(plain), ['Introduction', 'One column.', '—', 'References', '[1] Typed before tabs.'])
  assert.deepEqual(errors, [])
} finally {
  await browser?.close()
  await server.close()
}
