import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checkArchitectureBudget } from '../../scripts/check-architecture-budget.mjs'
import { rendererEntryBudget } from '../../scripts/renderer-entry-budget.mjs'

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'vietlatex-architecture-budget-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  return root
}

async function writeSource(root, path, content) {
  const target = join(root, path)
  await mkdir(join(target, '..'), { recursive: true })
  await writeFile(target, content)
}

const criticalPaths = [
  'src/main.jsx',
  'src/services/latex/DocumentSerializer.js',
  'src/services/citations/Bibliography.js',
  'src/components/pdf/PdfPreviewPane.jsx',
  'src/components/editor/EditorPane.jsx',
]

async function writeCompliantCritical(root, except = '') {
  for (const path of criticalPaths) if (path !== except) await writeSource(root, path, 'small source\n')
}

test('reports source sizes and passes all critical budgets in a compliant fixture', async t => {
  const root = await fixture(t)
  await writeCompliantCritical(root)
  await writeSource(root, 'src/utility.mjs', 'one\ntwo\n')

  const output = []
  const report = checkArchitectureBudget(root, line => output.push(line))
  assert.equal(report.ok, true)
  assert.deepEqual(report.violations, [])
  assert.equal(report.files.find(file => file.path === 'src/utility.mjs').lines, 2)
  assert.equal(report.files.find(file => file.path === 'src/utility.mjs').bytes, 8)
  assert.match(output.join('\n'), /Top source files by size/u)
  assert.ok(report.criticalResults.every(result => !result.missing && !result.failed))
})

test('fails when a critical source exceeds its byte budget', async t => {
  const root = await fixture(t)
  await writeCompliantCritical(root, 'src/main.jsx')
  await writeSource(root, 'src/main.jsx', 'x'.repeat(95_001))
  const output = []
  const report = checkArchitectureBudget(root, line => output.push(line))

  assert.equal(report.ok, false)
  assert.equal(report.violations.length, 1)
  assert.equal(report.violations[0].path, 'src/main.jsx')
  assert.match(output.join('\n'), /FAIL src\/main\.jsx/u)
})

test('fails when a critical source exceeds its line budget even while under the byte budget', async t => {
  const root = await fixture(t)
  await writeCompliantCritical(root, 'src/main.jsx')
  await writeSource(root, 'src/main.jsx', Array.from({ length: 1_451 }, () => 'x').join('\n'))
  const report = checkArchitectureBudget(root, () => {})

  assert.equal(report.ok, false)
  assert.equal(report.violations.length, 1)
  assert.equal(report.violations[0].path, 'src/main.jsx')
  assert.equal(report.violations[0].bytes < report.violations[0].budget.maxBytes, true)
  assert.equal(report.violations[0].lines, 1_451)
})

test('fails when tracked critical sources are missing after an unexpected split', async t => {
  const root = await fixture(t)
  await writeSource(root, 'src/utility.js', 'source\n')
  const output = []
  const report = checkArchitectureBudget(root, line => output.push(line))

  assert.equal(report.ok, false)
  assert.equal(report.violations.length, report.criticalResults.length)
  assert.ok(report.criticalResults.every(result => result.missing))
  assert.ok(output.filter(line => line.startsWith('FAIL ') && line.includes('is missing from the tracked critical-file manifest')).length >= report.criticalResults.length)
})

test('reports generic size warnings without failing the build budget', async t => {
  const root = await fixture(t)
  await writeCompliantCritical(root)
  await writeSource(root, 'src/components/LargePanel.jsx', Array.from({ length: 402 }, () => 'line').join('\n'))
  const output = []
  const report = checkArchitectureBudget(root, line => output.push(line))

  assert.equal(report.ok, true)
  assert.deepEqual(report.violations, [])
  assert.equal(report.warnings.length, 1)
  assert.equal(report.warnings[0].path, 'src/components/LargePanel.jsx')
  assert.match(output.join('\n'), /WARN src\/components\/LargePanel\.jsx/u)
})

test('renderer budget counts UTF-8 bytes of each static chunk once and excludes lazy assets', () => {
  const chunk = (fileName, code, imports = []) => ({ type: 'chunk', fileName, code, imports })
  const bundle = {
    entry: { ...chunk('entry', 'Việt', ['shared', 'nested']), isEntry: true, dynamicImports: ['lazy'] },
    shared: chunk('shared', 'x', ['nested']),
    nested: chunk('nested', 'y', ['shared']),
    lazy: chunk('lazy', 'a'.repeat(1_800_000)),
    css: { type: 'asset', source: 'abc' },
  }
  const messages = []
  const context = { info: text => messages.push(text), error: text => { throw new Error(text) } }
  rendererEntryBudget.generateBundle.handler.call(context, {}, bundle)
  assert.deepEqual(messages, ['entry and its static imports: 8/1800000 bytes (3 JS chunks)'])
  bundle.entry.imports.push('lazy')
  assert.throws(() => rendererEntryBudget.generateBundle.handler.call(context, {}, bundle), /1800008\/1800000 bytes/)
})
