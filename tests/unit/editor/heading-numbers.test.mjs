import test from 'node:test'
import assert from 'node:assert/strict'
import { Schema } from 'prosemirror-model'
import { EditorState } from 'prosemirror-state'
import { automaticNumbers, headingPrefix, setHeadingNumber } from '../../../src/editor/HeadingNumbers.js'

const schema = new Schema({ nodes: {
  doc: { content: 'block+' }, paragraph: { group: 'block', content: 'text*' },
  heading: { group: 'block', content: 'text*', attrs: { level: { default: 1 }, label: { default: '' } } },
  text: {},
}, marks: { bold: {} } })

test('assign, replace and clear a manual number without changing the title or its neighbour', () => {
  const title = schema.text('DATA AND METHODOLOGY', [schema.mark('bold')])
  const next = schema.node('heading', { level: 2 }, schema.text('Satellite Observational Data'))
  let state = EditorState.create({ doc: schema.node('doc', null, [schema.node('paragraph', null, [schema.text('3. '), title]), next]) })
  for (const [value, level] of [['3', 1], ['3.1', 2], ['7.2.4', 3], ['', 3]]) {
    state = state.apply(setHeadingNumber(state, 0, value))
    const heading = state.doc.firstChild
    assert.equal(heading.attrs.level, level)
    assert.equal(headingPrefix(heading).number, value)
    assert.equal(heading.textContent, (value ? value + ' ' : '') + title.text)
    assert.ok(heading.lastChild.marks.length)
    assert.ok(state.doc.lastChild.eq(next))
  }
})

test('a document from before manual numbers is counted like its PDF, going on from typed numbers', () => {
  const headings = (...items) => items.map(([level, text]) => ({ level, text }))
  assert.deepEqual(automaticNumbers(headings([1, 'Mở đầu'], [2, 'Bối cảnh'], [2, 'Mục tiêu'], [3, 'Chi tiết'], [1, 'Kết quả'], [1, 'Tài liệu tham khảo'])), ['1', '1.1', '1.2', '1.2.1', '2', ''])
  assert.deepEqual(automaticNumbers(headings([1, '3 Phương pháp'], [2, 'Dữ liệu'], [2, '3.4 Mô hình'], [2, 'Kết quả'], [1, 'Kết luận'])), ['', '3.1', '', '3.5', '4'])
  assert.deepEqual(automaticNumbers(headings([1, 'Introduction'], [1, 'Method'], [2, 'Data'], [2, 'Model'], [3, 'Loss']), true), ['I', 'II', 'A', 'B', '1'])
})
