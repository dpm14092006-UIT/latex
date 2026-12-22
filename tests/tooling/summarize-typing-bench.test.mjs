import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'

const summarizer = fileURLToPath(new URL('../benchmarks/summarize-typing-bench.mjs', import.meta.url))

async function withInputs(t, values) {
  const directory = await mkdtemp(join(tmpdir(), 'vietlatex-typing-summary-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const paths = []
  for (let index = 0; index < values.length; index++) {
    const path = join(directory, `${index}.json`)
    await writeFile(path, JSON.stringify(values[index]))
    paths.push(path)
  }
  return paths
}

function summarize(paths) {
  return spawnSync(process.execPath, [summarizer, ...paths], { encoding: 'utf8' })
}

test('uses medians from at least three matching runs and preserves matching scenario and size counts', async t => {
  const baseRun = (paragraphs, scenario, ms) => ({
    paragraphs,
    formulaType: scenario,
    readyMs: ms,
    typing: { electronWorkingSetMiB: ms + 100 },
    text: { medianMs: ms / 10, p95Ms: ms / 5 },
  })
  const paths = await withInputs(t, [
    { samples: [
      baseRun(100, 'repeated-inline', 30),
      baseRun(100, 'repeated-inline', 10),
      baseRun(100, 'repeated-inline', 20),
      baseRun(200, 'repeated-inline', 999),
      baseRun(100, 'unique-inline', 888),
    ] },
    { samples: [
      baseRun(100, 'repeated-inline', 50),
      baseRun(100, 'repeated-inline', 30),
      baseRun(100, 'unique-inline', 777),
      baseRun(300, 'repeated-inline', 666),
    ] },
    { scenario: 'repeated-inline', samples: [
      { paragraphs: 100, readyMs: 40, typing: { electronWorkingSetMiB: 140 }, text: { medianMs: 4, p95Ms: 8 } },
      baseRun(200, 'repeated-inline', 555),
    ] },
  ])
  const result = summarize(paths)

  assert.equal(result.status, 0, result.stderr)
  const report = JSON.parse(result.stdout)
  assert.deepEqual(report.comparisons.map(({ scenario, paragraphs }) => ({ scenario, paragraphs })), [
    { scenario: 'repeated-inline', paragraphs: 100 },
    { scenario: 'repeated-inline', paragraphs: 200 },
    { scenario: 'unique-inline', paragraphs: 100 },
  ])
  const values = report.comparisons[0].values
  assert.deepEqual(values['Thời gian mở (ms)'], { beforeMedian: 20, afterMedian: 40, beforeRuns: 3, afterRuns: 3 })
  assert.deepEqual(values['RAM Electron khi gõ (MiB)'], { beforeMedian: 120, afterMedian: 140, beforeRuns: 3, afterRuns: 3 })
  assert.deepEqual(values['Gõ P50 (ms)'], { beforeMedian: 2, afterMedian: 4, beforeRuns: 3, afterRuns: 3 })
  assert.deepEqual(report.comparisons[1].values['Thời gian mở (ms)'], { beforeMedian: 999, afterMedian: 555, beforeRuns: 1, afterRuns: 1 })
  assert.deepEqual(report.comparisons[2].values['Thời gian mở (ms)'], { beforeMedian: 888, afterMedian: 777, beforeRuns: 1, afterRuns: 1 })
})

test('omits missing metric samples from counts and returns null when one side has no numeric values', async t => {
  const paths = await withInputs(t, [
    { samples: [
      { paragraphs: 50, formulaType: 'unique-block', readyMs: 15, typing: { electronCpuPercent: 1 }, text: { medianMs: 5 } },
      { paragraphs: 50, formulaType: 'unique-block', readyMs: 25, typing: {}, text: { medianMs: 7 } },
      { paragraphs: 50, formulaType: 'unique-block', readyMs: 35, typing: { electronCpuPercent: 3 }, text: {} },
    ] },
    { scenario: 'unique-block', samples: [
      { paragraphs: 50, readyMs: 20, typing: { electronCpuPercent: 2 }, text: { medianMs: 6 } },
      { paragraphs: 50, readyMs: 30, typing: {}, text: { medianMs: 8 } },
      { paragraphs: 50, readyMs: 40, typing: { electronCpuPercent: 4 }, text: {} },
    ] },
  ])
  const result = summarize(paths)
  assert.equal(result.status, 0, result.stderr)
  const report = JSON.parse(result.stdout)
  const values = report.comparisons[0].values

  assert.deepEqual(values['Thời gian mở (ms)'], { beforeMedian: 25, afterMedian: 30, beforeRuns: 3, afterRuns: 3 })
  assert.deepEqual(values['CPU khi gõ (%)'], { beforeMedian: 2, afterMedian: 3, beforeRuns: 2, afterRuns: 2 })
  assert.deepEqual(values['Gõ P50 (ms)'], { beforeMedian: 6, afterMedian: 7, beforeRuns: 2, afterRuns: 2 })
  assert.equal(values['RAM renderer khi gõ (MiB)'], null)
})

test('fails with a clear error when there is no matching scenario and size', async t => {
  const paths = await withInputs(t, [
    { scenario: 'repeated-inline', samples: [{ paragraphs: 100 }] },
    { scenario: 'unique-inline', samples: [{ paragraphs: 100 }] },
  ])
  const result = summarize(paths)

  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /No matching scenario\/size was found/u)
})
