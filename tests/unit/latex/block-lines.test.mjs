import assert from 'node:assert/strict'
import test from 'node:test'
import { toLatex, builtInDocumentTemplates } from '../../../src/services/latex/DocumentSerializer.js'

const text = value => ({ type: 'text', text: value })
const paragraph = value => ({ type: 'paragraph', content: value ? [text(value)] : [] })
const cell = value => ({ type: 'tableCell', content: [paragraph(value)] })
const doc = { type: 'doc', content: [
  { type: 'heading', attrs: { level: 1 }, content: [text('Mở đầu')] },
  paragraph('Đoạn thứ nhất.'), paragraph(''), paragraph(''),
  { type: 'blockMath', attrs: { latex: 'x = 1' } },
  { type: 'table', content: [{ type: 'tableRow', content: [cell('Trái'), cell('Phải')] }] },
  { type: 'bulletList', content: [{ type: 'listItem', content: [paragraph('Mục đầu')] }] },
  paragraph('Đoạn cuối.'),
] }

test('every non-empty block reports the line where its LaTeX starts', () => {
  for (const template of [undefined, ...builtInDocumentTemplates.map(item => item.source)]) {
    const { latex, blockLines } = toLatex(doc, 'Thử', template, {})
    const lines = latex.split('\n')
    const from = (index, wanted) => assert.ok(lines.slice(blockLines[index] - 1, blockLines[index] + 24).join('\n').includes(wanted), `block ${index}`)
    assert.doesNotMatch(latex, /[\u{F0000}-\u{FFFFD}]/u)
    assert.match(lines[blockLines[1] - 1], /Đoạn thứ nhất/)
    assert.equal(blockLines[2], undefined)
    assert.match(lines[blockLines[4] - 1], /\\\[|\\begin\{equation\}/)
    from(5, 'Trái')
    assert.match(lines[blockLines[6] - 1], /itemize/)
    assert.match(lines[blockLines[7] - 1], /Đoạn cuối/)
  }
})

test('a document that already uses private characters keeps them', () => {
  const special = `Ký hiệu ${String.fromCodePoint(0xF0001)} riêng`
  const { latex, blockLines } = toLatex({ type: 'doc', content: [paragraph(special)] }, 'Thử')
  assert.ok(latex.includes(special))
  assert.equal(blockLines, null)
})
