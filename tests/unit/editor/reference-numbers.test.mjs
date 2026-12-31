import assert from 'node:assert/strict'
import test from 'node:test'
import { Schema } from 'prosemirror-model'
import { EditorState, NodeSelection, TextSelection } from 'prosemirror-state'
import { insertInlineNode, numberReferences, referTo, renameLabel } from '../../../src/editor/ReferenceNumbers.js'
import { figureCaptionParts, isChaptered, labelledTargets, suggestLabel } from '../../../src/services/document/References.js'

const label = { label: { default: '' } }
const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: { content: 'inline*', group: 'block' },
    heading: { content: 'inline*', group: 'block', attrs: { level: { default: 1 }, ...label } },
    codeBlock: { content: 'text*', group: 'block', code: true },
    blockquote: { content: 'block+', group: 'block' },
    text: { group: 'inline' },
    blockMath: { group: 'block', atom: true, attrs: { latex: { default: '' }, ...label } },
    imageBlock: { group: 'block', atom: true, attrs: { src: { default: null }, alt: { default: '' }, filename: { default: '' }, caption: { default: '' }, ...label } },
    table: { content: 'paragraph+', group: 'block', attrs: { tableNumber: { default: null }, caption: { default: '' }, ...label } },
    crossReference: { group: 'inline', inline: true, atom: true, attrs: { target: { default: '' } } },
    footnote: { group: 'inline', inline: true, atom: true, attrs: { text: { default: '' } } },
  },
})
const h = (text, level = 1, name = '') => schema.node('heading', { level, label: name }, schema.text(text))
const p = (...content) => schema.node('paragraph', null, content.map(item => typeof item === 'string' ? schema.text(item) : item))
const eq = (latex, name = '') => schema.node('blockMath', { latex, label: name })
const ref = target => schema.node('crossReference', { target })
const note = text => schema.node('footnote', { text })
const doc = (...blocks) => schema.node('doc', null, blocks)
const numbers = (document, options) => numberReferences(document, options).targets.map(target => target.number)

test('two-column table references use the typed caption but never a preceding sentence', () => {
  const table = schema.node('table', { label: 'tab:sales' }, p())
  const target = (caption, twoColumn = true) => numberReferences(doc(p(caption), table), { twoColumn }).targets[0]
  assert.equal(target('Table 2 shows these results.').number, '')
  assert.equal(target('Bảng 2.3 trình bày số liệu.').number, '')
  assert.equal(target('Table 2. Results', false).number, '')
  assert.equal(target('Table 2. Results').number, '2')
  assert.equal(target('Bảng A.3: Dữ liệu').name, 'Dữ liệu')
})

test('targets get the number LaTeX prints for \\ref', () => {
  const document = doc(h('1 Mở đầu'), h('1.1 Phạm vi', 2), eq('a=b', 'eq:a'), eq('c=d'), schema.node('blockquote', null, [eq('e=f', 'eq:e')]), h('2 Kết quả'), h('Tài liệu tham khảo'),
    schema.node('imageBlock', { caption: 'Figure 4. Sơ đồ' }), schema.node('table', { tableNumber: 'II', caption: 'Số liệu' }, p()))
  // An unlabelled formula shows the number it would get once it is referred to.
  assert.deepEqual(numbers(document), ['1', '1.1', '1', '2', '2', '2', '4', 'II'])
  assert.deepEqual(numbers(document, { numberedEquations: true }), ['1', '1.1', '1', '2', '3', '2', '4', 'II'])
  assert.deepEqual(numberReferences(document).targets.map(target => target.name), ['Mở đầu', 'Phạm vi', 'a=b', 'c=d', 'e=f', 'Kết quả', 'Sơ đồ', 'Số liệu'])
})

test('formulas and footnotes start again in each chapter of a report', () => {
  const document = doc(h('1 Một'), eq('a', 'eq:a'), p('x', note('n1'), note('n2')), h('2 Hai'), h('2.1 Mục', 2), eq('b', 'eq:b'), eq('c\\tag{*}', 'eq:c'), p('y', note('n3')))
  assert.deepEqual(numbers(document, { chaptered: true }), ['1', '1.1', '2', '2.1', '2.1', '*'])
  assert.deepEqual(numberReferences(document, { chaptered: true }).footnotes.map(item => item.number), [1, 2, 1])
  assert.deepEqual(numberReferences(document).footnotes.map(item => item.number), [1, 2, 3])
  assert.equal(isChaptered('\\documentclass[12pt]{report}'), true)
  assert.equal(isChaptered('\\documentclass{article}'), false)
})

test('a number typed in the heading is the number a reference shows', () => {
  assert.deepEqual(numbers(doc(h('3.2 Phương pháp', 2), h('Dữ liệu', 3), h('Tiếp', 2))), ['3.2', '', ''])
})

test('referring to an unlabelled target labels it in the same step', () => {
  const document = doc(h('Giới thiệu'), h('Giới thiệu', 1, 'sec:gioi-thieu'), p('Xem mục '))
  const state = EditorState.create({ doc: document, selection: TextSelection.create(document, document.content.size - 1) })
  const next = state.apply(referTo(state, numberReferences(document).targets[0]))
  assert.equal(next.doc.child(0).attrs.label, 'sec:gioi-thieu-2')
  assert.equal(next.doc.child(2).child(1).attrs.target, 'sec:gioi-thieu-2')
  assert.equal(next.selection.from, next.doc.content.size - 1)
  const at = next.doc.content.size - 2
  const changed = next.apply(referTo(next, numberReferences(next.doc).targets[1], { pos: at }))
  assert.equal(changed.doc.nodeAt(at).attrs.target, 'sec:gioi-thieu')
})

test('inline nodes never replace the selected text or block', () => {
  const document = doc(p('abc'), eq('x'), schema.node('codeBlock', null, schema.text('code')))
  const insert = selection => {
    const state = EditorState.create({ doc: document, selection })
    return state.apply(insertInlineNode(state.tr, note('n'))).doc
  }
  assert.equal(insert(TextSelection.create(document, 1, 3)).child(0).toString(), 'paragraph("ab", footnote, "c")')
  assert.deepEqual(insert(NodeSelection.create(document, 5)).content.content.map(node => node.type.name), ['paragraph', 'blockMath', 'paragraph', 'codeBlock'])
  assert.deepEqual(insert(TextSelection.create(document, 8)).content.content.map(node => node.type.name), ['paragraph', 'blockMath', 'codeBlock', 'paragraph'])
})

test('renaming a label keeps it unique and carries its references along', () => {
  const document = doc(h('A', 1, 'sec:a'), h('B', 1, 'sec:b'), p(ref('sec:a'), ref('sec:b')))
  const state = EditorState.create({ doc: document })
  const renamed = state.apply(renameLabel(state, 0, 'sec:b')).doc
  assert.equal(renamed.child(0).attrs.label, 'sec:b-2')
  assert.deepEqual(renamed.child(2).content.content.map(node => node.attrs.target), ['sec:b-2', 'sec:b'])
  assert.equal(renameLabel(state, 0, 'sec:a'), null)
  assert.equal(state.apply(renameLabel(state, 0, '')).doc.child(2).firstChild.attrs.target, 'sec:a')
})

test('labels are suggested from the words of the target', () => {
  assert.equal(suggestLabel('heading', 'Giới thiệu'), 'sec:gioi-thieu')
  assert.equal(suggestLabel('heading', '  Đánh giá: sai số (2024) '), 'sec:danh-gia-sai-so-2024')
  assert.equal(suggestLabel('heading', '…'), 'sec:1')
  assert.equal(suggestLabel('equation', 'E=mc^2', new Set(['eq:1', 'eq:2'])), 'eq:3')
  assert.equal(suggestLabel('table', 'Số liệu', new Set(['tab:so-lieu', 'tab:so-lieu-2'])), 'tab:so-lieu-3')
  const long = suggestLabel('heading', 'Phương pháp ước lượng sai số chuẩn của trung bình mẫu trong thí nghiệm lặp')
  assert.ok(long.length <= 44 && !long.endsWith('-'), long)
})

test('a figure number is read from its caption, not from its words', () => {
  assert.deepEqual(figureCaptionParts('Figure 1. Sơ đồ  hệ thống'), { number: '1', caption: 'Sơ đồ hệ thống' })
  assert.deepEqual(figureCaptionParts('Hình 2.3: Kết quả'), { number: '2.3', caption: 'Kết quả' })
  assert.deepEqual(figureCaptionParts('Fig. IV Mạch'), { number: 'IV', caption: 'Mạch' })
  assert.deepEqual(figureCaptionParts('Hình vi khuẩn'), { number: '', caption: 'Hình vi khuẩn' })
  assert.deepEqual(figureCaptionParts('Figure ???'), { number: '', caption: 'Figure ???' })
})

test('other documents of the folder offer their labelled targets', () => {
  const document = doc(h('Một', 1, 'chapter:one'), h('Hai'), schema.node('imageBlock', { caption: 'Hình 5. Ảnh', label: 'fig:anh' })).toJSON()
  assert.deepEqual(labelledTargets(document), [{ kind: 'heading', label: 'chapter:one', number: '', name: 'Một' }, { kind: 'figure', label: 'fig:anh', number: '5', name: 'Ảnh' }])
  assert.equal(labelledTargets(document), labelledTargets(document), 'the list is read once per stored document')
})

test('references in a document from before manual numbers keep the numbers LaTeX counts', () => {
  const document = doc(h('Mở đầu'), h('Phạm vi', 2), h('4 Kết quả'), h('Bảng', 2), eq('a=b', 'eq:a'))
  assert.deepEqual(numbers(document, { automaticHeadings: true }), ['1', '1.1', '4', '4.1', '1'])
  assert.deepEqual(numbers(document, { automaticHeadings: true, ieee: true }), ['I', 'I-A', '4', 'IV-A', '1'])
  assert.equal(numbers(document, { automaticHeadings: true, chaptered: true }).at(-1), '4.1')
})
