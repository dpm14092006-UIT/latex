import assert from 'node:assert/strict'
import test from 'node:test'
import { analyzeMathSymbols, mathSymbolsToLatex, sanitizeMathSymbolMeanings, scanMathSymbols } from '../../../src/services/math/MathSymbolCatalog.js'
import { createProject, createTask, sanitizeWorkspace } from '../../../src/services/workspace/WorkspaceData.js'

const math = latex => ({ type: 'inlineMath', attrs: { latex } })
const paragraph = (...content) => ({ type: 'paragraph', content })

test('scanner catalogs Greek, operators, variables and named sets while skipping prose commands', () => {
  const rows = new Map()
  scanMathSymbols('\\alpha + x_1 + \\mathbb{R} + \\frac{a}{b} + \\text{ignore x} + \\sin(y)', { id: 't', title: 'Chương', mathPath: [0], latex: 'formula' }, rows)
  assert.deepEqual([...rows.keys()].sort(), ['\\alpha', '\\mathbb{R}', 'a', 'b', 'x', 'y'].sort())
  assert.equal(rows.get('x').occurrences[0].mathPath[0], 0)
  assert.equal(rows.get('\\alpha').occurrences[0].match, '\\alpha')
  assert.equal(rows.get('\\mathbb{R}').occurrences[0].match, '\\mathbb{R}')
  assert.equal(rows.get('x').occurrences.length, 1)
})

test('environment names, comments and text macro arguments do not leak into the catalog', () => {
  const rows = scanMathSymbols('\\begin{matrix}x&y\\\\a&b\\end{matrix} + \\textcolor{red}{c} + \\mbox{ignore q} + \\operatorname{rank} % comment z\n + \\mathrm{d}', { id: 't', mathPath: [0], latex: '' })
  assert.deepEqual([...rows.keys()].sort(), ['a', 'b', 'd', 'x', 'y'].sort())
})

test('catalog scans only included rich-text math nodes and returns navigable formula paths', () => {
  const project = createProject('Project', createTask('Included', { type: 'doc', content: [
    paragraph(math('\\alpha + x')),
    { type: 'codeBlock', content: [{ type: 'text', text: '\\beta + z' }] },
  ] }))
  project.tasks.push({ ...createTask('Excluded', { type: 'doc', content: [paragraph(math('\\beta'))] }), includeInCompilation: false })
  project.tasks.push({ ...createTask('Source', { type: 'doc', content: [paragraph(math('\\gamma'))] }), sourceEdited: true })
  project.tasks.push(createTask('Second', { type: 'doc', content: [paragraph(math('x'))] }))
  const catalog = analyzeMathSymbols(project)
  const rows = Object.fromEntries(catalog.rows.map(row => [row.symbol, row]))
  assert.deepEqual(Object.keys(rows).sort(), ['\\alpha', 'x'])
  assert.deepEqual(rows['\\alpha'].occurrences[0], {
    id: project.tasks[0].id, title: 'Included', mathPath: [0, 0], latex: '\\alpha + x', formula: 1, index: 0, match: '\\alpha',
  })
  assert.deepEqual(rows.x.occurrences.map(({ title, formula }) => [title, formula]), [['Included', 1], ['Second', 1]], 'formulas are counted per chapter')
  assert.equal(catalog.formulas, 2)
})

test('symbol assignments survive workspace sanitation with bounded valid values', () => {
  const project = createProject('P', createTask('T'))
  project.mathSymbolMeanings = {
    '\\alpha': 'Góc nghiêng',
    x: '  Biến độc lập  ',
    'evil{value}': 'Không nhận',
    y: 42,
  }
  const restored = sanitizeWorkspace({ projects: [project], activeProjectId: project.id })
  assert.deepEqual(restored.projects[0].mathSymbolMeanings, { '\\alpha': 'Góc nghiêng', x: 'Biến độc lập' })
  assert.equal(sanitizeMathSymbolMeanings({ '\\beta': 'a'.repeat(400) })['\\beta'].length, 300)
})

test('LaTeX export escapes assigned meaning and rejects unsafe symbols', () => {
  const latex = mathSymbolsToLatex([
    { symbol: '\\alpha', meaning: 'Mức _A & B%' },
    { symbol: 'x', meaning: '' },
    { symbol: '\\input', meaning: 'Không xuất' },
  ])
  assert.match(latex, /\\item\[\$\\alpha\$\] Mức \\_A \\& B\\%/u)
  assert.doesNotMatch(latex, /\\input/u)
  assert.match(latex, /bỏ qua 2 ký hiệu chưa/u)
})

test('occurrence and symbol limits bound a highly repetitive formula', () => {
  const limit = 20_000
  const rows = scanMathSymbols('x '.repeat(limit + 10), { id: 't', mathPath: [0], latex: '' })
  assert.equal(rows.get('x').occurrences.length, limit)
  assert.equal(rows.occurrenceCount, limit)
})
