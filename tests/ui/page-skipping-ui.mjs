/* global document, window, requestAnimationFrame, MutationObserver, getComputedStyle */
// Off-screen paragraphs are skipped between page passes. Every quick pass must
// place the same page breaks as a pass that renders the whole manuscript.
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import { createProject, createTask } from '../../src/services/workspace/WorkspaceData.js'

const words = 'Phương trình vi phân mô tả sự thay đổi của hệ theo thời gian'.split(' ')
const text = (index, count) => Array.from({ length: count }, (_, word) => words[(index + word) % words.length]).join(' ')
const content = Array.from({ length: 160 }, (_, index) => index % 20 === 0
  ? { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: `Phần ${index / 20 + 1}` }] }
  : index % 20 === 9 ? { type: 'blockMath', attrs: { latex: `\\int_0^{${index}} x\\,dx` } }
    : { type: 'paragraph', content: [{ type: 'text', text: text(index, 20 + (index * 37) % 90) + ' ' }, { type: 'inlineMath', attrs: { latex: `x_{${index}}^2` } }] })
const task = createTask('Bài dài', { type: 'doc', content })
const project = createProject('Chia trang', task)
const workspace = { version: 1, projects: [project], activeProjectId: project.id, mode: 'write' }

const server = await createServer({ server: { host: '127.0.0.1', port: 0, watch: null, hmr: false }, logLevel: 'error' })
let browser
try {
  await server.listen()
  browser = await chromium.launch()
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.setDefaultTimeout(15000)
  await page.addInitScript(value => {
    localStorage.setItem('latex-workspace-v1', JSON.stringify(value))
    localStorage.setItem('latex-pdf-batch-mode', 'manual')
  }, workspace)
  await page.goto(server.resolvedUrls.local[0])
  await page.waitForFunction(count => document.querySelector('.tiptap')?.childElementCount >= count, content.length)

  const skipping = () => page.waitForFunction(() => document.querySelector('.studio-paper.skips-offscreen'))
  const settle = () => page.waitForTimeout(1300)
  // Breaks as document offsets and heights, plus what the reader sees.
  const breaks = () => page.evaluate(() => {
    const root = document.querySelector('.tiptap')
    const paperTop = document.querySelector('.studio-paper').getBoundingClientRect().top
    return {
      blocks: [...root.querySelectorAll(':scope > [data-page-break-before]')].map(node => [[...root.children].indexOf(node), Math.round(parseFloat(node.style.getPropertyValue('--page-break-space')))]),
      lines: [...root.querySelectorAll('.studio-page-spacer')].map(node => [root.editor.view.posAtDOM(node, 0), Math.round(parseFloat(node.style.height))]),
      tops: [...root.children].map(node => Math.round(node.getBoundingClientRect().top - paperTop)),
      pages: document.querySelector('.studio-page-indicator').textContent.split('/')[1],
    }
  })
  const compare = async label => {
    await settle()
    const quick = await breaks()
    assert.ok(quick.blocks.length + quick.lines.length > 3, `${label}: the manuscript must span pages`)
    await page.evaluate(() => window.dispatchEvent(new Event('resize')))
    await settle()
    await skipping()
    const full = await breaks()
    for (const key of ['pages', 'blocks', 'lines']) assert.deepEqual(quick[key], full[key], `${label}: ${key}`)
    const drift = Math.max(...quick.tops.map((top, index) => Math.abs(top - full.tops[index])))
    assert.ok(drift <= 1, `${label}: blocks drifted ${drift}px`)
  }
  const edit = (name, run, argument) => page.evaluate(([source, value]) => {
    const editor = document.querySelector('.tiptap').editor
    new Function('editor', 'value', source)(editor, value)
  }, [run, argument]).then(() => compare(name))
  const caretIn = index => page.evaluate(position => {
    const editor = document.querySelector('.tiptap').editor
    let from = 0
    for (let block = 0; block < position; block++) from += editor.state.doc.child(block).nodeSize
    editor.chain().focus().setTextSelection(from + 5).scrollIntoView().run()
  }, index)

  await skipping()
  const skipped = await page.evaluate(() => {
    const blocks = [...document.querySelectorAll('.tiptap > p')]
    return { total: blocks.length, skipped: blocks.filter(node => getComputedStyle(node).contentVisibility === 'auto').length }
  })
  assert.ok(skipped.skipped > skipped.total * 0.7, `only ${skipped.skipped}/${skipped.total} paragraphs can be skipped`)
  await compare('opening')

  // One character keeps every height: no page pass may run. A paragraph split between
  // two pages is measured again on purpose, so take one that lies on a single page.
  const whole = await page.evaluate(() => [...document.querySelectorAll('.tiptap > *')].findIndex((node, index) => index >= 40 && node.tagName === 'P' && !node.hasAttribute('data-page-break-before') && !node.querySelector('[class*="page-break"], [class*="spacer"]')))
  await caretIn(whole)
  await page.waitForTimeout(1200)
  await page.evaluate(() => {
    window.__passes = 0
    new MutationObserver(list => { window.__passes += list.some(item => document.querySelector('.studio-paper').classList.contains('is-measuring-pages') || item.oldValue?.includes('is-measuring-pages')) }).observe(document.querySelector('.studio-paper'), { attributeFilter: ['class'], attributeOldValue: true })
  })
  await page.keyboard.type('a')
  await settle()
  assert.equal(await page.evaluate(() => window.__passes), 0, 'a keystroke that moves nothing must not measure the pages again')
  await compare('one character')

  await page.keyboard.type(' thêm nhiều chữ để đoạn văn này dài thêm vài dòng nữa rồi xuống hàng tiếp theo'.repeat(3))
  await compare('typing new lines')
  await page.keyboard.press('Enter')
  await page.keyboard.type('Đoạn mới')
  await compare('a new paragraph')
  for (const index of await page.evaluate(() => [...document.querySelectorAll('.tiptap > [data-page-split]')].slice(0, 2).map(node => [...node.parentNode.children].indexOf(node)))) {
    await caretIn(index)
    await page.keyboard.type('chữ chèn vào đoạn nằm giữa hai trang để dời chỗ ngắt dòng ')
    await compare(`a paragraph split between pages (${index})`)
  }
  await caretIn(60)
  await page.keyboard.type('gõ thêm vài dòng rồi cuộn đi ngay trước khi chia lại trang '.repeat(3))
  await page.evaluate(() => document.querySelector('.studio-paper-stage').scrollTo({ top: 0, behavior: 'instant' }))
  await compare('scrolling away right after typing')
  await edit('an edit far off screen', "editor.commands.insertContentAt(editor.state.doc.content.size - 5, value)", text(3, 120))
  await edit('several paragraphs added off screen', 'editor.commands.insertContentAt(editor.state.doc.content.size, value)', Array.from({ length: 12 }, (_, index) => ({ type: 'paragraph', content: [{ type: 'text', text: text(index, 60) }] })))
  await edit('undo', 'editor.commands.undo()')
  await page.evaluate(() => document.querySelector('.studio-paper-stage').scrollTo({ top: 1e6, behavior: 'instant' }))
  await compare('after scrolling to the end')
  await page.setViewportSize({ width: 1000, height: 800 })
  await settle(); await skipping()
  await compare('a narrower window')

  await page.evaluate(() => new Promise(done => requestAnimationFrame(done)))
  assert.deepEqual(errors, [])
  console.log('Page skipping passed: quick passes match full passes after typing, splitting, off-screen edits, undo, scrolling and resizing.')
} finally {
  await browser?.close()
  await server.close()
}
