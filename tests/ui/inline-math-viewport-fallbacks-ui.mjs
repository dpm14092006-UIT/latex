/* global window, document */
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import { createProject, createTask } from '../../src/services/workspace/WorkspaceData.js'

const server = await createServer({ server: { host: '127.0.0.1', port: 0, watch: null, hmr: false } })
await server.listen()
let browser
try {
  browser = await chromium.launch()
  const scenarios = [
    { name: 'below virtualization threshold', count: 120, accessibility: false, noObserver: false },
    { name: 'screen reader enabled', count: 300, accessibility: true, noObserver: false },
    { name: 'IntersectionObserver unavailable', count: 300, accessibility: false, noObserver: true },
  ]
  for (const scenario of scenarios) {
    const formulas = Array.from({ length: scenario.count }, (_, i) => ({
      type: 'paragraph',
      content: [
        { type: 'text', text: 'Công thức ' + (i + 1) + ': ' },
        { type: 'inlineMath', attrs: { latex: i % 2 ? 'x^2+y^2=z^2' : '\\frac{a+b}{c}' } },
      ],
    }))
    const project = createProject('Kiểm thử render công thức', createTask('Hỗ trợ truy cập', { type: 'doc', content: formulas }))
    const context = await browser.newContext({ viewport: { width: 1365, height: 900 } })
    const page = await context.newPage()
    page.setDefaultTimeout(20000)
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.addInitScript(({ project, accessibility, noObserver }) => {
      localStorage.setItem('latex-workspace-v1', JSON.stringify({ version: 1, projects: [project], activeProjectId: project.id, mode: 'write' }))
      localStorage.setItem('latex-pdf-batch-mode', 'manual')
      Object.defineProperty(window, 'desktopAPI', { value: { accessibilityEnabled: accessibility, onFlushBeforeClose: () => () => {}, completeClose: () => {} } })
      if (noObserver) window.IntersectionObserver = undefined
    }, { project, accessibility: scenario.accessibility, noObserver: scenario.noObserver })
    await page.goto(server.resolvedUrls.local[0])
    const stage = page.locator('.studio-paper-stage').first()
    await stage.waitFor()
    await page.waitForFunction(count => {
      const math = [...document.querySelectorAll('.studio-paper-stage [data-type="inline-math"]')]
      return math.length === count && math.every(node => node.querySelector('.katex-mathml') && node.querySelector('.katex-html .mord') && !node.hasAttribute('aria-label'))
    }, scenario.count)
    const result = await stage.evaluate(node => ({
      count: node.querySelectorAll('[data-type="inline-math"]').length,
      formulas: [...node.querySelectorAll('[data-type="inline-math"]')].map(el => el.dataset.latex),
      shells: node.querySelectorAll('[data-type="inline-math"][aria-label]').length,
    }))
    assert.equal(result.count, scenario.count, scenario.name)
    assert.equal(result.shells, 0, scenario.name + ' should keep full KaTeX')
    assert.deepEqual(result.formulas, Array.from({ length: scenario.count }, (_, i) => i % 2 ? 'x^2+y^2=z^2' : '\\frac{a+b}{c}'))
    assert.deepEqual(errors, [], scenario.name)
    console.log('Passed:', scenario.name, result.count, 'fully rendered formulas')
    await context.close()
  }
} finally {
  await browser?.close()
  await server.close()
}

