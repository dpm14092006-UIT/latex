import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import { createProject, createTask } from '../../src/services/workspace/WorkspaceData.js'

const paragraph = text => ({ type: 'paragraph', content: [{ type: 'text', text }] })
const task = createTask('Định dạng', { type: 'doc', content: [
  { type: 'heading', attrs: { level: 2, textAlign: 'center' }, content: [{ type: 'text', text: 'Kiểm tra', marks: [{ type: 'bold' }] }] },
  { type: 'bulletList', content: [{ type: 'listItem', content: [paragraph('Nội dung')] }] },
  { type: 'table', attrs: { caption: 'Bảng 2. Dữ liệu' }, content: [{ type: 'tableRow', content: [{ type: 'tableCell', content: [paragraph('Hàng')] }] }] },
  ...Array.from({ length: 1000 }, (_, i) => paragraph('Đoạn ' + i)),
] })
const project = createProject('Kiểm tra', task)
const server = await createServer({ server: { host: '127.0.0.1', port: 0, watch: null, hmr: false } })
await server.listen()
let browser
try {
  browser = await chromium.launch()
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.addInitScript(project => {
    localStorage.setItem('latex-workspace-v1', JSON.stringify({ version: 1, projects: [project], activeProjectId: project.id, mode: 'write' }))
    localStorage.setItem('latex-pdf-batch-mode', 'manual')
  }, project)
  await page.goto(server.resolvedUrls.local[0])
  const area = page.locator('.tiptap').first()
  await area.waitFor()
  const result = await area.evaluate(async dom => {
    const { pageBlocks } = await import('/src/editor/PageLayout.js')
    const { editorFormat } = await import('/src/editor/EditorFormat.js')
    const editor = dom.editor
    const view = editor.view
    const original = view.nodeDOM.bind(view)
    let calls = 0
    view.nodeDOM = pos => { calls++; return original(pos) }
    const blocks = pageBlocks(view)
    const optimized = calls
    if (!blocks.every(block => block.dom === original(block.from))) throw new Error('Fast path returned a different node')
    // Synthetic widget forces the normal per-block lookup without modifying the editor.
    calls = 0
    const fallback = pageBlocks({ state: view.state, nodeDOM: view.nodeDOM, dom: { childNodes: { length: blocks.length + 1 } } })
    const slowCalls = calls
    if (!fallback.every((block, i) => block.dom === blocks[i].dom)) throw new Error('Widget fallback differs')
    view.nodeDOM = original
    const positions = []
    editor.state.doc.descendants((node, pos) => { if (node.isText && positions.length < 4) positions.push(pos + 1) })
    const read = () => editorFormat({ editor })
    const compare = () => {
      const format = read()
      for (const name of ['bold', 'italic', 'underline', 'superscript', 'subscript', 'bulletList', 'orderedList']) {
        if (format[name] !== editor.isActive(name)) throw new Error('Unexpected toolbar state: ' + name)
      }
      if (format.inTable !== editor.isActive('table')) throw new Error('Incorrect table state')
      if (format.fontSize !== (editor.getAttributes('textStyle').fontSize || '')) throw new Error('Unexpected font size')
      return format
    }
    const formats = positions.map(pos => { editor.commands.setTextSelection(pos); return compare() })
    editor.commands.toggleItalic()
    editor.commands.setFontSize('18pt')
    const stored = compare()
    editor.commands.setTextSelection({ from: positions[0], to: positions[3] })
    const range = compare()
    view.dispatch(view.state.tr.setMeta('testOnly', true))
    return { optimized, slowCalls, formats, stored, cached: range === read(), count: blocks.length }
  })
  assert.ok(result.count >= 1003)
  assert.ok(result.optimized <= 3)
  assert.equal(result.slowCalls, result.count)
  assert.equal(result.formats[0].paragraphStyle, 'heading-2')
  assert.equal(result.formats[0].align, 'center')
  assert.equal(result.formats[1].bulletList, true)
  assert.equal(result.formats[2].tableCaption, 'Dữ liệu')
  assert.equal(result.stored.italic, true)
  assert.equal(result.stored.fontSize, '18pt')
  assert.equal(result.cached, true)
  await area.evaluate(dom => dom.editor.commands.setContent({ type: 'doc', content: [{ type: 'table', content: [{ type: 'tableRow', content: [{ type: 'tableCell', content: [{ type: 'paragraph' }] }] }] }, { type: 'paragraph', content: [{ type: 'text', text: 'Cuối' }] }] }))
  await area.locator('p').last().click()
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowUp' : 'Control+Home')
  await page.keyboard.type('Ô đầu')
  assert.equal(await area.evaluate(dom => dom.editor.state.doc.firstChild.textContent), 'Ô đầu', 'typing after jumping to the start must reach a leading table')
  assert.deepEqual(errors, [])
  console.log('Toolbar and pagination passed. nodeDOM calls per lookup:', result.optimized, 'vs', result.slowCalls)
} finally { await browser?.close(); await server.close() }
