import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'

function median(values) {
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

function readValue(row, path) {
  return path.split('.').reduce((value, key) => value?.[key], row)
}

function numeric(rows, path) {
  return rows.map(row => readValue(row, path)).filter(Number.isFinite)
}

const args = process.argv.slice(2)
const outputIndex = args.indexOf('--output')
const outputPath = outputIndex < 0 ? '' : args.splice(outputIndex, 2)[1]
const inputs = args.filter(arg => arg !== '--output')
if (inputs.length < 2 || inputs.some(arg => arg.startsWith('--'))) {
  console.error('Usage: node tests/benchmarks/summarize-typing-bench.mjs <before.json> <after-1.json> [after-2.json ...] [--output summary.json]')
  process.exit(2)
}

const files = await Promise.all(inputs.map(async path => ({ path, value: JSON.parse(await readFile(path, 'utf8')) })))
const before = files[0]
const after = files.slice(1)
const samplesFor = (file, scenario, size) => (file.value.samples || []).filter(row =>
  row.paragraphs === size && (row.formulaType || file.value.scenario || 'repeated-inline') === scenario)
const scenarios = [...new Set(files.flatMap(file => (file.value.samples || []).map(row => row.formulaType || file.value.scenario || 'repeated-inline')))]
const sizes = [...new Set(files.flatMap(file => (file.value.samples || []).map(row => row.paragraphs)))].sort((a, b) => a - b)
const metrics = [
  ['readyMs', 'Thời gian mở (ms)'],
  ['idle.electronWorkingSetMiB', 'RAM Electron nghỉ (MiB)'],
  ['typing.electronWorkingSetMiB', 'RAM Electron khi gõ (MiB)'],
  ['typing.rendererWorkingSetMiB', 'RAM renderer khi gõ (MiB)'],
  ['typing.electronCpuPercent', 'CPU khi gõ (%)'],
  ['text.medianMs', 'Gõ P50 (ms)'],
  ['text.p95Ms', 'Gõ P95 (ms)'],
  ['enter.medianMs', 'Enter P50 (ms)'],
  ['enter.p95Ms', 'Enter P95 (ms)'],
]
const comparisons = []
for (const scenario of scenarios) for (const size of sizes) {
  const baseline = samplesFor(before, scenario, size)
  const measured = after.flatMap(file => samplesFor(file, scenario, size))
  if (!baseline.length || !measured.length) continue
  const values = Object.fromEntries(metrics.map(([path, label]) => {
    const beforeValue = numeric(baseline, path)
    const afterValue = numeric(measured, path)
    return [label, beforeValue.length && afterValue.length ? {
      beforeMedian: Math.round(median(beforeValue) * 100) / 100,
      afterMedian: Math.round(median(afterValue) * 100) / 100,
      beforeRuns: beforeValue.length,
      afterRuns: afterValue.length,
    } : null]
  }))
  comparisons.push({ scenario, paragraphs: size, values })
}

assert.ok(comparisons.length, 'No matching scenario/size was found across the supplied files')
const summary = {
  createdAt: new Date().toISOString(),
  baseline: before.path,
  after: after.map(file => file.path),
  comparisons,
  caveat: 'Each metric uses the median across available runs. Compare only runs on the same machine and build configuration; this script does not normalize environmental differences.',
}
console.log(JSON.stringify(summary, null, 2))
if (outputPath) await writeFile(outputPath, JSON.stringify(summary, null, 2) + '\n')
