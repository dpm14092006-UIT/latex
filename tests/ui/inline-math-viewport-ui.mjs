/* global window, document, Element, requestAnimationFrame */
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import { createProject, createTask } from '../../src/services/workspace/WorkspaceData.js'

const repeatedCount = 400
const count = repeatedCount + 1
const repeatedFormula = 'x^2+y^2=z^2'
const content = Array.from({ length: count }, (_, i) => ({
  type: 'paragraph', content: [
    { type: 'text', text: 'Ví dụ ' + (i + 1) + '. Xét công thức ' },
    { type: 'inlineMath', attrs: { latex: i === 200 ? 'k_{200}' : repeatedFormula } },
    { type: 'text', text: ' trong trường hợp này.' },
  ],
}))
const project = createProject('Thử cuộn', createTask('Công thức', { type: 'doc', content }))
const server = await createServer({ server: { host: '127.0.0.1', port: 0, watch: null, hmr: false } })
await server.listen()
let browser
try {
  browser = await chromium.launch()
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 } })
  page.setDefaultTimeout(20000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.addInitScript(project => {
    const replaceChildren = Element.prototype.replaceChildren
    window.__inlineMathShellReplacements = 0
    Element.prototype.replaceChildren = function (...children) {
      if (this.matches?.('[data-type="inline-math"]') && this.hasAttribute('aria-label')) window.__inlineMathShellReplacements += 1
      return replaceChildren.apply(this, children)
    }
    localStorage.setItem('latex-workspace-v1', JSON.stringify({ version: 1, projects: [project], activeProjectId: project.id, mode: 'write' }))
    localStorage.setItem('latex-pdf-batch-mode', 'manual')
  }, project)
  await page.goto(server.resolvedUrls.local[0])
  const stage = page.locator('.studio-paper-stage').first()
  await stage.waitFor()
  await stage.locator('[data-type="inline-math"][aria-label]').first().waitFor({ state: 'attached' })
  await stage.locator('[data-page-break-before]').first().waitFor({ state: 'attached' })
  await page.evaluate(async () => {
    await document.fonts.ready
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  })
  const initialShellReplacements = await page.evaluate(() => window.__inlineMathShellReplacements)
  assert.ok(initialShellReplacements <= repeatedCount * 2, `Expected one pooled measurement and at most one deduplicated font-ready remeasurement for ${repeatedCount} repeated formulas, got ${initialShellReplacements} shell replacements`)
  console.log('Initial virtualized shell replacements:', initialShellReplacements)
  const heights = []
  for (const position of [0, 1, 0.5, 0]) {
    const sample = await stage.evaluate(async (node, pos) => {
      await node.ownerDocument.fonts.ready
      node.scrollTo({ top: (node.scrollHeight - node.clientHeight) * pos, behavior: 'instant' })
      const start = performance.now()
      let stable = 0, previous = 0
      while (performance.now() - start < 4000) {
        await new Promise(resolve => globalThis.requestAnimationFrame(resolve))
        const box = node.getBoundingClientRect()
        const math = [...node.querySelectorAll('[data-type="inline-math"]')]
        const visible = math.filter(el => {
          const rect = el.getBoundingClientRect()
          return rect.top < box.bottom && rect.bottom > box.top
        })
        const full = el => el.querySelector('.katex-mathml') && el.querySelector('.katex-html .mord') && !el.hasAttribute('aria-label')
        const ready = visible.length > 0 && visible.every(full)
        stable = ready && previous === node.scrollHeight ? stable + 1 : 0
        previous = node.scrollHeight
        if (stable >= 8 && performance.now() - start > 400) {
          return {
            height: previous, count: math.length, visible: visible.length, unique: Boolean(full(math[200])),
            shells: math.filter(el => el.getAttribute('aria-label') === el.dataset.latex && !el.querySelector('.katex-mathml')).length,
            first: visible.includes(math[0]), last: visible.includes(math.at(-1)),
          }
        }
      }
      throw new Error('Visible equations failed to render at ' + pos)
    }, position)
    console.log(position, sample)
    assert.equal(sample.count, count)
    assert.equal(sample.unique, true)
    assert.ok(sample.shells > count / 2)
    assert.equal(sample.first, position === 0)
    assert.equal(sample.last, position === 1)
    heights.push(sample.height)
  }
  assert.ok(Math.max(...heights) - Math.min(...heights) <= 1, 'Layout drift in px: ' + heights.join(', '))
  assert.deepEqual(errors, [])
} finally { await browser?.close(); await server.close() }
