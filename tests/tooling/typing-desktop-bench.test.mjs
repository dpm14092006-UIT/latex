import assert from 'node:assert/strict'
import test from 'node:test'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { makeDocumentContent, parseOptions, scenarios } from '../benchmarks/typing-desktop-bench.mjs'
import { median, typingStats } from '../benchmarks/typing-stats.mjs'

test('typing medians average both middle values and p95 uses nearest rank', () => {
  assert.equal(median([13, 9]), 11)
  assert.equal(median([13, 9, 10]), 10)
  const times = Array.from({ length: 20 }, (_, i) => 20 - i)
  assert.deepEqual(typingStats(times), { medianMs: 10.5, p95Ms: 19, slowMs: 18 })
  assert.equal(times[0], 20)
})

const benchmark = fileURLToPath(new URL('../benchmarks/typing-desktop-bench.mjs', import.meta.url))

function invoke(...args) {
  return spawnSync(process.execPath, [benchmark, ...args], { encoding: 'utf8', timeout: 15000 })
}

function countType(nodes, type) {
  let count = 0
  const visit = node => {
    if (!node || typeof node !== 'object') return
    if (node.type === type) count++
    for (const child of node.content || []) visit(child)
  }
  for (const node of nodes) visit(node)
  return count
}

test('typing benchmark help exits before starting a desktop run', () => {
  const result = invoke('--help')
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /repeated-inline\|unique-inline\|repeated-block\|unique-block\|large-text\|large-table\|vietnamese-text/u)
  assert.match(result.stdout, /up to 10000 units/u)
  assert.match(result.stdout, /up to 1000 rows/u)
  assert.match(result.stdout, /VIETLATEX_BENCH_SIZES/u)
})

test('typing benchmark rejects unknown scenarios before starting a desktop run', () => {
  const result = invoke('--scenario', 'not-a-scenario')
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /Unknown scenario not-a-scenario/u)
})

test('typing benchmark rejects invalid sizes before starting a desktop run', () => {
  const result = invoke('--sizes', '10,0')
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /Sizes must be comma-separated positive integers/u)

  const formulaLimit = invoke('--scenario', 'repeated-inline', '--sizes', '10001')
  assert.notEqual(formulaLimit.status, 0)
  assert.match(formulaLimit.stderr, /must not exceed 10000 formulas/u)

  const tableLimit = invoke('--scenario', 'large-table', '--sizes', '1001')
  assert.notEqual(tableLimit.status, 0)
  assert.match(tableLimit.stderr, /must not exceed 1000 data rows/u)
})

test('typing benchmark accepts an on-demand 10000-formula scenario without building a desktop', () => {
  const options = parseOptions(['--scenario', 'repeated-inline', '--sizes', '10000'], {})
  const content = makeDocumentContent(options.sizes[0], options.scenario)

  assert.equal(content.length, 10000)
  assert.equal(countType(content, 'inlineMath'), 10000)
  assert.equal(countType(content, 'paragraph'), 10000)
  assert.equal(makeDocumentContent(10000, 'unique-inline').at(-1).content.at(-1).attrs.latex, 'x_{10000}^{2}+y_{10000}^{2}=z_{10000}^{2}')
})

test('typing benchmark generates bounded large-text, balanced-table, and Vietnamese workloads on demand', () => {
  const largeText = makeDocumentContent(2, 'large-text')
  const table = makeDocumentContent(2, 'large-table')
  const vietnamese = makeDocumentContent(2, 'vietnamese-text')

  assert.equal(largeText.length, 2)
  assert.ok(largeText[0].content[0].text.length > 700)
  assert.equal(table.length, 1)
  assert.equal(table[0].content.length, 3)
  assert.ok(table[0].content.every(row => row.content.length === scenarios['large-table'].columns))
  assert.ok(table[0].content[0].content.every(cell => cell.type === 'tableHeader'))
  assert.ok(table[0].content.slice(1).every(row => row.content.every(cell => cell.type === 'tableCell')))
  assert.equal(vietnamese.length, 2)
  assert.match(vietnamese[0].content[0].text, /Tiếng Việt có dấu/u)
  assert.match(scenarios['vietnamese-text'].typingText, /Dữ liệu tiếng Việt/u)
  assert.equal(scenarios['vietnamese-text'].inputMode, 'beforeinput')
})

test('typing benchmark enforces per-scenario upper bounds in CLI options and fixture generation', () => {
  assert.equal(parseOptions(['--scenario', 'large-table'], {}).sizes.at(-1), 500)
  assert.equal(parseOptions(['--scenario', 'large-table', '--sizes', '1000'], {}).sizes[0], 1000)
  assert.throws(() => parseOptions(['--scenario', 'repeated-inline', '--sizes', '10001'], {}), /not exceed 10000 formulas/u)
  assert.throws(() => parseOptions(['--scenario', 'large-table', '--sizes', '1001'], {}), /not exceed 1000 data rows/u)
  assert.throws(() => makeDocumentContent(10001, 'large-text'), /no greater than 10000 paragraphs/u)
  assert.throws(() => makeDocumentContent(1.5, 'repeated-inline'), /positive integer/u)
})
