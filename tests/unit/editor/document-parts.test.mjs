import assert from 'node:assert/strict'
import test from 'node:test'
import { getSchema } from '@tiptap/core'
import { documentParts } from '../../../src/editor/DocumentParts.js'
import { planColumns } from '../../../src/editor/ColumnLayout.js'
import { automaticNumbers, headingCounters, headingReference } from '../../../src/editor/HeadingNumbers.js'
import { manuscriptExtensions } from '../../../src/editor/ManuscriptExtensions.js'
import { isTwoColumn } from '../../../src/services/document/References.js'
import { builtInDocumentTemplates, toLatex } from '../../../src/services/latex/DocumentSerializer.js'

const schema = getSchema(manuscriptExtensions({ current: false }, () => {}))
const heading = (text, level = 1) => ({ type: 'heading', attrs: { level }, content: [{ type: 'text', text }] })
const paragraph = text => ({ type: 'paragraph', content: [{ type: 'text', text }] })
const parts = (...content) => documentParts(schema.nodeFromJSON({ type: 'doc', content })).map(({ id, from, to, newPage }) => [id, from, to, newPage])

test('the appendix and the reference list are found by their headings', () => {
  assert.deepEqual(parts(heading('Introduction'), paragraph('a')), [['body', 0, 2, false]])
  assert.deepEqual(parts(heading('Introduction'), paragraph('a'), { type: 'pageBreak' }, heading('7. APPENDIX'), heading('Proofs'), paragraph('b'), heading('Tài liệu tham khảo'), paragraph('c')),
    [['body', 0, 2, false], ['appendix', 2, 6, true], ['references', 6, 8, false]])
  assert.deepEqual(parts(paragraph('a'), heading('References'), paragraph('b'), heading('Phụ lục A. Bảng hỏi'), heading('Câu hỏi')),
    [['body', 0, 1, false], ['references', 1, 3, false], ['appendix', 3, 5, false]])
  // References closing one chapter among others are part of the text.
  assert.deepEqual(parts(heading('One'), heading('References', 2), paragraph('b'), heading('Two')), [['body', 0, 4, false]])
  assert.deepEqual(parts(heading('Appendix of terms in use')), [['body', 0, 1, false]])
})

test('sections of the appendix are lettered in the draft and in LaTeX', () => {
  const headings = [['Intro', 1], ['Appendix', 1], ['Survey', 2], ['Deep', 3], ['Proofs', 1], ['Lemma', 2], ['References', 1]].map(([text, level]) => ({ text, level }))
  assert.deepEqual(automaticNumbers(headings), ['1', '', 'A', 'A.1', 'A', 'A.1', ''])
  assert.deepEqual(automaticNumbers(headings, true), ['I', '', 'A', '1', 'A', 'A', ''])
  assert.deepEqual(headingCounters(headings).map(own => own && headingReference(own, true)), ['I', null, 'A', 'A1', 'A', 'A-A', null])
  const doc = { type: 'doc', content: [heading('Intro'), heading('Appendix'), heading('Survey', 2), { type: 'pageBreak' }, heading('References'), paragraph('[1] A.')] }
  const ieee = builtInDocumentTemplates.find(item => item.id === 'ieee-conference').source
  const { latex } = toLatex(doc, 'T', ieee)
  assert.match(latex, /\\vietlatexappendix\n\\section\*\{Appendix\}[\s\S]*\\subsection\{Survey\}[\s\S]*\\clearpage\s+\\section\*\{References\}/)
  assert.equal(latex.match(/\\newcommand\{\\vietlatexappendix\}/g).length, 1)
  assert.doesNotMatch(toLatex(doc, 'T', ieee, { automaticHeadings: false }).latex, /vietlatexappendix/)
  assert.doesNotMatch(toLatex({ type: 'doc', content: [heading('Intro')] }, 'T', ieee).latex, /vietlatexappendix/)
})

test('two-column pages are recognised from the document class', () => {
  for (const source of ['\\documentclass[conference]{IEEEtran}', '\\documentclass[10pt,twocolumn]{article}', '\\documentclass{article}\n\\twocolumn']) assert.equal(isTwoColumn(source), true, source)
  for (const source of ['\\documentclass{article}', '\\documentclass[journal,onecolumn]{IEEEtran}', '\\documentclass[12pt]{report}\n\\usepackage{IEEEtrantools}']) assert.equal(isTwoColumn(source), false, source)
})

test('page ends of two columns leave no room unused and keep headings and captions with what follows', () => {
  const line = { height: 10, advance: 10 }, lines = count => Array.from({ length: count }, () => ({ ...line }))
  const room = () => 100
  assert.deepEqual(planColumns(lines(20), room), [])
  assert.deepEqual(planColumns(lines(45), room), [20, 40])
  // Ten lines take 50 in both columns, the table 30: four more lines fit below.
  const table = { height: 30, advance: 30, wide: true }
  assert.deepEqual(planColumns([...lines(10), table, ...lines(6)], () => 122), [])
  assert.deepEqual(planColumns([...lines(16), table, ...lines(3)], room), [16])
  assert.deepEqual(planColumns([...lines(19), { ...line, keep: true }, ...lines(3)], room), [19])
  assert.deepEqual(planColumns([...lines(16), { ...line, wide: true, keep: true }, table], room), [16])
  assert.deepEqual(planColumns([...lines(2), { ...line, breaks: true }, ...lines(2)], room), [3])
  // Something taller than a page ends the search instead of repeating it.
  assert.ok(planColumns([...lines(2), { height: 400, advance: 400 }, ...lines(2)], room).length >= 1)
})
