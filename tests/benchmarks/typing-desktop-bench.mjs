// Run after node scripts/build-desktop.mjs. Uses a new profile per scenario.
import assert from 'node:assert/strict'
import { _electron as electron } from 'playwright'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir, cpus } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { createTask, createProject } from '../../src/services/workspace/WorkspaceData.js'
import { savedWorkspace } from '../support/saved-workspace.mjs'
import { typingStats } from './typing-stats.mjs'

const round = n => Math.round(n * 100) / 100
const DEFAULT_SIZES = [10, 400, 1000, 3000]
const LARGE_TABLE_SIZES = [10, 100, 500]
const LARGE_TEXT = 'Phân tích và trình bày dữ liệu trong tài liệu dài cần giữ nguyên nội dung, cấu trúc và tốc độ nhập liệu. '.repeat(8)
const VIETNAMESE_TEXT = 'Tiếng Việt có dấu: dữ liệu, phương pháp, kết quả, bảng biểu và công thức phải được lưu chính xác. '.repeat(4)

export const scenarios = {
  'repeated-inline': { kind: 'math', nodeType: 'inlineMath', unique: false, block: false, sizeUnit: 'formulas', maxSize: 10000 },
  'unique-inline': { kind: 'math', nodeType: 'inlineMath', unique: true, block: false, sizeUnit: 'formulas', maxSize: 10000 },
  'repeated-block': { kind: 'math', nodeType: 'blockMath', unique: false, block: true, sizeUnit: 'formulas', maxSize: 10000 },
  'unique-block': { kind: 'math', nodeType: 'blockMath', unique: true, block: true, sizeUnit: 'formulas', maxSize: 10000 },
  'large-text': { kind: 'text', textVariant: 'large', sizeUnit: 'paragraphs', maxSize: 10000 },
  'large-table': { kind: 'table', columns: 6, sizeUnit: 'data rows', maxSize: 1000, defaultSizes: LARGE_TABLE_SIZES },
  'vietnamese-text': {
    kind: 'text', textVariant: 'vietnamese', sizeUnit: 'paragraphs', maxSize: 10000,
    typingText: 'Dữ liệu tiếng Việt được đo theo từng ký tự và giữ nguyên dấu.', inputMode: 'beforeinput',
  },
}

export function parseOptions(argv, env = process.env) {
  const options = {
    scenario: env.VIETLATEX_BENCH_SCENARIO || 'repeated-inline',
    sizes: env.VIETLATEX_BENCH_SIZES ? env.VIETLATEX_BENCH_SIZES.split(',').map(Number) : null,
    output: env.VIETLATEX_BENCH_OUTPUT || '',
    help: false,
  }
  for (let index = 0; index < argv.length; index++) {
    const [flag, inlineValue] = argv[index].split('=', 2)
    if (flag === '--help' || flag === '-h') {
      options.help = true
      break
    }
    if (!['--scenario', '--sizes', '--output'].includes(flag)) throw new Error(`Unknown option ${flag}`)
    const value = inlineValue ?? argv[++index]
    if (!value) throw new Error(`Missing value for ${flag}`)
    if (flag === '--scenario') options.scenario = value
    if (flag === '--sizes') options.sizes = value.split(',').map(Number)
    if (flag === '--output') options.output = value
  }
  if (options.help) return options
  const scenario = scenarios[options.scenario]
  if (!scenario) throw new Error(`Unknown scenario ${options.scenario}. Use one of ${Object.keys(scenarios).join(', ')}`)
  options.sizes ??= [...(scenario.defaultSizes || DEFAULT_SIZES)]
  if (!options.sizes.length || options.sizes.some(size => !Number.isSafeInteger(size) || size < 1)) throw new Error('Sizes must be comma-separated positive integers')
  if (options.sizes.some(size => size > scenario.maxSize)) throw new Error(`Sizes must not exceed ${scenario.maxSize} ${scenario.sizeUnit} for ${options.scenario}`)
  options.output = resolve(options.output || (options.scenario === 'repeated-inline'
    ? 'artifacts/typing-desktop.json'
    : `artifacts/typing-desktop-${options.scenario}.json`))
  return options
}

export function makeDocumentContent(size, scenarioName) {
  const scenario = scenarios[scenarioName]
  if (!scenario) throw new Error(`Unknown scenario ${scenarioName}. Use one of ${Object.keys(scenarios).join(', ')}`)
  if (!Number.isSafeInteger(size) || size < 1 || size > scenario.maxSize) {
    throw new Error(`Size must be a positive integer no greater than ${scenario.maxSize} ${scenario.sizeUnit} for ${scenarioName}`)
  }
  const content = []
  if (scenario.kind === 'math') {
    for (let index = 0; index < size; index++) {
      const latex = scenario.unique
        ? `x_{${index + 1}}^{2}+y_{${index + 1}}^{2}=z_{${index + 1}}^{2}`
        : 'x^2+y^2=z^2'
      const formula = { type: scenario.nodeType, attrs: { latex } }
      const paragraph = {
        type: 'paragraph',
        content: [{ type: 'text', text: `Đoạn ${index + 1}. ` + 'Dữ liệu được phân tích theo phương pháp thực nghiệm. '.repeat(3) }],
      }
      if (scenario.block) content.push(paragraph, formula)
      else {
        paragraph.content.push(formula)
        content.push(paragraph)
      }
    }
    return content
  }
  if (scenario.kind === 'text') {
    const source = scenario.textVariant === 'large' ? LARGE_TEXT : VIETNAMESE_TEXT
    return Array.from({ length: size }, (_, index) => ({
      type: 'paragraph',
      content: [{ type: 'text', text: `Đoạn ${index + 1}. ${source}` }],
    }))
  }
  if (scenario.kind === 'table') {
    const rows = Array.from({ length: size + 1 }, (_, rowIndex) => ({
      type: 'tableRow',
      content: Array.from({ length: scenario.columns }, (_, columnIndex) => ({
        type: rowIndex === 0 ? 'tableHeader' : 'tableCell',
        content: [{ type: 'paragraph', content: [{
          type: 'text',
          text: rowIndex === 0 ? `Cột ${columnIndex + 1}` : `Hàng ${rowIndex}, cột ${columnIndex + 1}: giá trị dữ liệu`,
        }] }],
      })),
    }))
    return [{ type: 'table', attrs: { caption: 'Bảng dữ liệu hiệu năng' }, content: rows }]
  }
  throw new Error(`Unsupported scenario kind ${scenario.kind}`)
}

function helpText() {
  const names = Object.keys(scenarios).join('|')
  return [
    `Usage: node tests/benchmarks/typing-desktop-bench.mjs [--scenario ${names}] [--sizes 10,400,1000,3000] [--output artifacts/result.json]`,
    'large-table defaults to 10,100,500 data rows; formula/text scenarios allow up to 10000 units and large-table allows up to 1000 rows.',
    'Environment: VIETLATEX_BENCH_SCENARIO, VIETLATEX_BENCH_SIZES, VIETLATEX_BENCH_OUTPUT',
  ].join('\n')
}

function countNodeType(document, type) {
  let count = 0
  const visit = node => {
    if (!node || typeof node !== 'object') return
    if (node.type === type) count++
    for (const child of node.content || []) visit(child)
  }
  visit(document)
  return count
}

function findNode(document, type) {
  if (!document || typeof document !== 'object') return null
  if (document.type === type) return document
  for (const child of document.content || []) {
    const found = findNode(child, type)
    if (found) return found
  }
  return null
}

const bench = async (size, options) => {
  const scenario = scenarios[options.scenario]
  const typedText = scenario.typingText || 'the quick brown fox jumps over the lazy dog'
  const workUnits = scenario.kind === 'table' ? size * scenario.columns : size
  const loadTimeoutMs = Math.min(180000, Math.max(45000, workUnits * 15))
  const userData = await mkdtemp(join(tmpdir(), 'vietlatex-typing-'))
  const env = { ...process.env, VIETLATEX_USER_DATA: userData, VIETLATEX_DISABLE_UPDATE_CHECK: 'true',
    VIETLATEX_TEST_PACKAGED_RENDERER: 'true', VIETLATEX_TEST_HIDE_WINDOW: 'true' }
  delete env.ELECTRON_RUN_AS_NODE
  let instance
  const workspaceFile = join(userData, 'workspace-v1.json')
  try {
    const content = makeDocumentContent(size, options.scenario)
    const project = createProject('Đo hiệu năng', createTask('Bản thảo', { type: 'doc', content }))
    await writeFile(workspaceFile, JSON.stringify({ version: 1, projects: [project], activeProjectId: project.id, mode: 'write', pdfMode: 'manual' }))
    const start = performance.now()
    instance = await electron.launch({ args: ['.'], env, timeout: loadTimeoutMs })
    await instance.evaluate(({ BrowserWindow }) => {
      for (const w of BrowserWindow.getAllWindows()) w.webContents.setBackgroundThrottling(false)
    })
    const page = await instance.firstWindow()
    page.setDefaultTimeout(loadTimeoutMs)
    const errors = []
    page.on('pageerror', e => errors.push(e.message))
    const draft = page.locator('.tiptap')
    await draft.waitFor()
    if (scenario.kind === 'table') {
      await page.waitForFunction(({ expectedRows, columns }) => {
        const table = globalThis.document.querySelector('.tiptap table')
        const rows = table?.querySelectorAll('tr') || []
        return rows.length === expectedRows && [...rows].every(row => row.children.length === columns)
      }, { expectedRows: size + 1, columns: scenario.columns }, { timeout: loadTimeoutMs })
    } else {
      const expectedParagraphs = scenario.kind === 'math' && scenario.block ? size + 1 : size
      try {
        await page.waitForFunction(count => globalThis.document.querySelectorAll('.tiptap > p').length === count, expectedParagraphs, { timeout: loadTimeoutMs })
      } catch (error) {
        const actualParagraphs = await draft.locator(':scope > p').count()
        throw new Error(`${error.message}; expected ${expectedParagraphs} paragraphs, found ${actualParagraphs}; page errors: ${errors.join(' | ')}`, { cause: error })
      }
    }
    if (scenario.kind === 'math') {
      const formulaSelector = `[data-type="${scenario.nodeType === 'blockMath' ? 'block-math' : 'inline-math'}"]`
      await page.waitForFunction(({ selector, count }) => globalThis.document.querySelectorAll(selector).length === count,
        { selector: formulaSelector, count: size }, { timeout: loadTimeoutMs })
    }
    const readyMs = round(performance.now() - start)
    const documentShape = await draft.evaluate(element => ({
      topLevelBlocks: element.children.length,
      paragraphs: element.querySelectorAll('p').length,
      tables: element.querySelectorAll('table').length,
      tableRows: element.querySelectorAll('tr').length,
      tableCells: element.querySelectorAll('th, td').length,
      domNodes: element.querySelectorAll('*').length,
      fullKatexTrees: element.querySelectorAll('.katex-html').length,
      katexShells: element.querySelectorAll('.katex:not(:has(.katex-html))').length,
      ariaMathShells: element.querySelectorAll('[aria-label][data-type="inline-math"]').length,
      pageSpacers: element.querySelectorAll('.studio-page-spacer').length,
    }))
    const originalParagraphCount = await draft.locator('p').count()
    await draft.focus()
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowUp' : 'Control+Home')
    await wait(1200)
    const measure = () => instance.evaluate(({ app }) => app.getAppMetrics().map(({ type, cpu, memory }) =>
      ({ type, cpu: cpu.percentCPUUsage, kib: memory.workingSetSize })))
    const summary = rows => ({
      electronWorkingSetMiB: round(rows.reduce((sum, row) => sum + row.kib, 0) / 1024),
      rendererWorkingSetMiB: round(rows.filter(row => row.type === 'Tab').reduce((sum, row) => sum + row.kib, 0) / 1024),
      electronCpuPercent: round(rows.reduce((sum, row) => sum + row.cpu, 0)),
    })
    await measure()
    await wait(1500)
    const idle = summary(await measure())
    // Hidden Chromium windows can throttle rAF to one tick per second. Observe
    // edits in the manuscript itself, without claiming to measure display time.
    await draft.evaluate((el, inputMode) => {
      globalThis.benchSamples = []
      let pending
      const observer = new globalThis.MutationObserver(records => {
        if (!pending || !records.some(r => r.type === 'characterData' || r.addedNodes.length || r.removedNodes.length)) return
        globalThis.benchSamples.push({ key: pending.key, ms: performance.now() - pending.start })
        pending = null
      })
      observer.observe(el, { childList: true, characterData: true, subtree: true })
      if (inputMode === 'beforeinput') {
        el.addEventListener('beforeinput', event => {
          if (event.inputType === 'insertText' && event.data) pending = { key: event.data, start: performance.now() }
        }, true)
        // ProseMirror handles Enter on keydown and cancels its beforeinput event.
        el.addEventListener('keydown', event => {
          if (event.key === 'Enter') pending = { key: 'Enter', start: performance.now() }
        }, true)
      } else {
        el.addEventListener('keydown', event => {
          pending = { key: event.key, start: performance.now() }
        }, true)
      }
    }, scenario.inputMode || 'keydown')
    await page.keyboard.type(typedText, { delay: 50 })
    for (let index = 0; index < 10; index++) { await page.keyboard.press('Enter'); await wait(90) }
    await page.waitForFunction(count => globalThis.benchSamples.length >= count, typedText.length + 10, { polling: 50, timeout: loadTimeoutMs }).catch(async error => {
      const keys = await page.evaluate(() => globalThis.benchSamples.map(sample => sample.key).join(''))
      throw new Error(`Only these keys changed the document: ${JSON.stringify(keys)}`, { cause: error })
    })
    const typing = summary(await measure())
    const timings = await page.evaluate(() => globalThis.benchSamples)
    const stats = isEnter => {
      const times = timings.filter(({ key }) => (key === 'Enter') === isEnter).map(({ ms }) => ms)
      assert.equal(times.length, isEnter ? 10 : typedText.length)
      const { medianMs, p95Ms } = typingStats(times)
      return { n: times.length, medianMs: round(medianMs), p95Ms: round(p95Ms) }
    }
    assert.ok((await draft.innerText()).includes(typedText))
    assert.equal(await draft.locator('p').count(), originalParagraphCount + 10)
    const editorFormulaData = await draft.evaluate((element, expectedType) => {
      const latex = []
      if (expectedType) element.editor.state.doc.descendants(node => {
        if (node.type.name === expectedType) latex.push(node.attrs.latex)
      })
      return { count: latex.length, uniqueCount: new Set(latex).size }
    }, scenario.kind === 'math' ? scenario.nodeType : null)
    assert.equal(editorFormulaData.count, scenario.kind === 'math' ? size : 0, 'editor formula count should match the selected scenario')
    if (scenario.kind === 'math') assert.equal(editorFormulaData.uniqueCount, scenario.unique ? size : 1, 'formula diversity should match the selected scenario')
    await wait(1200)
    const saved = await savedWorkspace(page)
    assert.ok(JSON.stringify(saved).includes(typedText), 'autosave should include the typed text')
    const savedTask = saved.projects?.find(item => item.id === project.id)?.tasks?.find(task => task.id === project.tasks[0].id)
    assert.ok(savedTask?.document, 'autosave should include the task document')
    if (scenario.kind === 'math') {
      assert.equal(countNodeType(savedTask.document, scenario.nodeType), size, 'autosaved document should retain every generated formula')
    } else if (scenario.kind === 'table') {
      const table = findNode(savedTask.document, 'table')
      assert.equal(table?.content?.length, size + 1, 'autosaved table should retain every row')
    } else {
      assert.equal(countNodeType(savedTask.document, 'paragraph'), size + 10, 'autosaved text should retain original and newly typed paragraphs')
    }
    assert.deepEqual(errors, [])
    return {
      paragraphs: size, sizeUnit: scenario.sizeUnit, scenario: options.scenario,
      ...(scenario.kind === 'math' ? { formulas: size, formulaType: options.scenario, uniqueFormulas: editorFormulaData.uniqueCount } : {}),
      readyMs, documentShape, idle, typing, text: stats(false), enter: stats(true),
    }
  } finally {
    await instance?.close()
    // Chromium can hold its databases briefly after exit; a leftover profile must not discard the measurement.
    await rm(userData, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch(error => console.warn(`Could not remove ${userData}: ${error.code}`))
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const options = parseOptions(process.argv.slice(2))
  if (options.help) console.log(helpText())
  else {
    const samples = []
    for (const size of options.sizes) {
      const row = await bench(size, options)
      console.log(row)
      samples.push(row)
    }
    await mkdir(dirname(options.output), { recursive: true })
    await writeFile(options.output, JSON.stringify({
      measuredAt: new Date().toISOString(), platform: process.platform, logicalCpus: cpus().length,
      scenario: options.scenario, sizes: options.sizes,
      notes: 'Electron only, excludes the backend and TeX. Working sets may double-count shared pages. Hidden window, manual PDF. Timing is beforeinput-to-DOM for Vietnamese text and keydown-to-DOM for other scenarios; this does not measure IME composition or paint.',
      samples,
    }, null, 2))
    console.log('Saved benchmark results to', options.output)
  }
}
