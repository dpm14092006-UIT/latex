import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import * as sync from '../src/services/PdfTextSync.js'
import { PdfCompileScheduler } from '../src/services/PdfCompileScheduler.js'

// Repeated forward sync on page text already normalized by buildPageText.
// No browser or TeX process: observations are scoped to the JS algorithms.
const snippet = 'phương pháp giải phương trình bậc hai bằng cách hoàn thành bình phương'
const paragraphs = (snippet + '. ').repeat(25)
const pages = Array.from({ length: 250 }, (_, index) => sync.normalizeForMatch(`Trang ${index + 1}. ${paragraphs}`))
const find = sync.findNormalizedMatch || sync.findBestMatch
const times = []
for (let i = 0; i < 6; i++) {
  const start = performance.now()
  const result = find(pages, snippet, { nearPage: 213 })
  const elapsed = performance.now() - start
  assert.equal(result.page, 213)
  assert.equal(result.unique, false)
  if (i) times.push(Number(elapsed.toFixed(2)))
}

const source = { id: 'bench', source: paragraphs, pageCount: 250 }
let published = 0, compiled = 0
const scheduler = new PdfCompileScheduler({
  compile: async () => { compiled++; return new Blob(['example']) },
  onState: () => { published++ },
})
await Promise.all(Array.from({ length: 20 }, () => scheduler.request({ ...source }, { fresh: true })))
const previous = published
for (let i = 0; i < 2000; i++) scheduler.update({ ...source, source: source.source + i })
scheduler.dispose()
const report = {
  node: process.version, pages: pages.length, normalizedCharacters: pages.reduce((n, page) => n + page.length, 0),
  forwardSyncMs: times, medianMs: [...times].sort((a, b) => a - b)[2],
  simultaneousFreshRequests: 20, compileInvocations: compiled, edits: 2000, publishedForEdits: published - previous,
}
console.log(JSON.stringify(report))
if (process.argv[2]) await writeFile(process.argv[2], JSON.stringify(report, null, 2) + '\n')
