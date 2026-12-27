// Compare a one-block edit, never repeated serialization of an identical doc.
// Synthetic immutable snapshots; no personal data or generated fixtures.
import assert from 'node:assert/strict'
import { builtInDocumentTemplates, createLatexSerializer, toLatex } from '../../src/services/latex/DocumentSerializer.js'

const paragraph = index => ({ type: 'paragraph', content: [{ type: 'text',
  text: 'Phương pháp phân tích dữ liệu cần giữ nguyên tiếng Việt, dấu câu và cấu trúc của tài liệu. '.repeat(4) + index }] })
const median = values => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]
const stats = values => {
  const sorted = [...values].sort((a, b) => a - b)
  return { medianMs: +median(values).toFixed(2), p95Ms: +sorted[Math.floor(sorted.length * 0.95)].toFixed(2) }
}
const rich = process.argv.includes('--rich')
const block = index => {
  if (!rich) return paragraph(index)
  if (index % 149 === 0) return { type: 'imageBlock', attrs: { src: 'data:image/png;base64,iVBORw0KGgo=', caption: 'Hình ' + index } }
  if (index % 257 === 0) return { type: 'table', content: [
    { type: 'tableRow', content: ['A', 'B'].map(text => ({ type: 'tableHeader', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] })) },
    { type: 'tableRow', content: ['1', '2'].map(text => ({ type: 'tableCell', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] })) },
  ] }
  const node = paragraph(index)
  if (index % 31 === 0) node.content[0].marks = [{ type: 'bold' }]
  if (index % 47 === 0) node.content.push({ type: 'inlineMath', attrs: { latex: '\\frac{x}{2}' } })
  return node
}
const results = []
for (const size of [350, 3000]) for (const template of [{ id: 'default', source: undefined }, ...builtInDocumentTemplates]) {
  const serialize = createLatexSerializer()
  let doc = { type: 'doc', content: Array.from({ length: size }, (_, index) => block(index)) }
  serialize(doc, 'Đo D7', template.source)
  const baseline = [], incremental = []
  for (let run = 0; run < 35; run++) {
    const content = [...doc.content]
    let at = run * 97 % size
    while (content[at].type !== 'paragraph') at = (at + 1) % size
    content[at] = paragraph(size + run)
    doc = { ...doc, content }
    let original, reused
    const measure = (fn, values) => {
      const started = performance.now(), result = fn()
      if (run >= 5) values.push(performance.now() - started)
      return result
    }
    // Alternate the order to reduce a warm-cache/GC advantage for either path.
    if (run % 2) {
      reused = measure(() => serialize(doc, 'Đo D7', template.source), incremental)
      original = measure(() => toLatex(doc, 'Đo D7', template.source), baseline)
    } else {
      original = measure(() => toLatex(doc, 'Đo D7', template.source), baseline)
      reused = measure(() => serialize(doc, 'Đo D7', template.source), incremental)
    }
    assert.deepEqual(reused, original)
  }
  results.push({ blocks: size, template: template.id, baseline: stats(baseline), incremental: stats(incremental) })
}
console.log(JSON.stringify({ node: process.versions.node, platform: process.platform, dataset: rich ? 'mixed' : 'prose', samples: 30, results }, null, 2))
if (results.some(row => row.blocks === 3000 && row.incremental.medianMs >= 10)) process.exitCode = 1
