import assert from 'node:assert/strict'
import test from 'node:test'
import { Schema } from '@tiptap/pm/model'
import { findTextMatches, foldSearchText, matchesSearchQuery } from '../../../src/services/editing/TextSearch.js'

const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: { group: 'block', content: 'inline*' },
    text: { group: 'inline' },
    math: { group: 'inline', inline: true, atom: true },
  },
  marks: { bold: {} },
})
const paragraph = (...content) => schema.node('paragraph', null, content)
const text = (value, bold) => schema.text(value, bold ? [schema.marks.bold.create()] : [])

test('a query may cross formatting boundaries', () => {
  const doc = schema.node('doc', null, [paragraph(text('Phương trình số '), text('bậc', true), text(' hai'))])
  const [match] = findTextMatches(doc, 'số bậc')
  assert.equal(doc.textBetween(match.from, match.to), 'số bậc')
})

test('decomposed Vietnamese matches a precomposed query, case-insensitively', () => {
  const doc = schema.node('doc', null, [paragraph(text('Từ khóa'.normalize('NFD'))), paragraph(text('TỪ KHÓA'))])
  const matches = findTextMatches(doc, 'từ khóa')
  assert.equal(matches.length, 2)
  assert.equal(doc.textBetween(matches[0].from, matches[0].to).normalize('NFC'), 'Từ khóa')
})

test('matches never cross inline objects or paragraphs', () => {
  const doc = schema.node('doc', null, [paragraph(text('ab'), schema.node('math'), text('cd')), paragraph(text('b')), paragraph(text('c'))])
  assert.equal(findTextMatches(doc, 'bc').length, 0)
  assert.equal(findTextMatches(doc, '').length, 0)
})

test('emoji and mathematical letters before a match do not shift its range', () => {
  const doc = schema.node('doc', null, [paragraph(text('😀 𝑥𝑦 nghiệm số'))])
  const [match] = findTextMatches(doc, 'nghiệm')
  assert.equal(doc.textBetween(match.from, match.to), 'nghiệm')
})

test('a query may be limited to its exact case and to whole words', () => {
  const doc = schema.node('doc', null, [paragraph(text('An toàn, an-ten, ẩn, Lan và an'))])
  const found = options => findTextMatches(doc, 'an', options).map(match => match.from)
  assert.deepEqual(found(), [1, 10, 23, 29])
  assert.deepEqual(found({ matchCase: true }), [10, 23, 29])
  assert.deepEqual(found({ wholeWord: true }), [1, 10, 29])
  // A match refused as part of a word must not hide the one that overlaps it.
  const overlapping = schema.node('doc', null, [paragraph(text('ba a a'))])
  assert.deepEqual(findTextMatches(overlapping, 'a a', { wholeWord: true }).map(match => match.from), [4])
})

test('name search ignores case and Vietnamese diacritics', () => {
  assert.equal(foldSearchText('  Tài liệu ĐỒ ÁN  '), 'tai lieu do an')
  assert.equal(matchesSearchQuery('Tài liệu tham khảo', 'tai lieu'), true)
  assert.equal(matchesSearchQuery('Đề cương luận văn', 'de cuong'), true)
  // Text pasted from macOS/PDF uses combining marks (NFD).
  assert.equal(matchesSearchQuery('Ta\u0300i lie\u0323\u0302u', 'tài liệu'), true)
  assert.equal(matchesSearchQuery('Xuất PDF', 'word'), false)
  assert.equal(matchesSearchQuery('Bất kỳ', '   '), true)
})
