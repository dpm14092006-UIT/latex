import assert from 'node:assert/strict'
import test from 'node:test'
import { Schema } from '@tiptap/pm/model'
import { EditorState, TextSelection } from '@tiptap/pm/state'
import { history, redo, undo } from '@tiptap/pm/history'
import { convertDelimitedMath, FormulaDelimiters, UnicodeScriptRecognition } from '../../../src/editor/EditorExtensions.js'
import { convertUnicodeScriptMath } from '../../../src/services/math/UnicodeScriptMath.js'

const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: { group: 'block', content: 'inline*' },
    heading: { group: 'block', content: 'inline*', attrs: { level: { default: 1 } } },
    codeBlock: { group: 'block', content: 'text*', code: true },
    text: { group: 'inline' },
    inlineMath: { group: 'inline', inline: true, atom: true, attrs: { latex: { default: '' } } },
    blockMath: { group: 'block', atom: true, attrs: { latex: { default: '' }, label: { default: '' } } },
  },
  marks: { code: { code: true }, link: { attrs: { href: {} } } },
})
const paragraph = text => schema.node('paragraph', null, text ? schema.text(text) : null)
const plugins = () => [history(),
  FormulaDelimiters.config.addProseMirrorPlugins.call({})[0],
  UnicodeScriptRecognition.config.addProseMirrorPlugins.call({})[0]]

function wholeNormalization(doc, pasted = false) {
  let state = EditorState.create({ doc })
  const delimited = convertDelimitedMath(state, { bareFormulas: pasted })
  if (delimited) state = state.apply(delimited)
  const unicode = convertUnicodeScriptMath(state)
  return unicode ? unicode.doc : state.doc
}

const blockStart = (doc, index) => doc.content.content.slice(0, index).reduce((position, node) => position + node.nodeSize, 0)

test('mapped multi-step paste in 5000 paragraphs matches whole normalization with bibliography and code exclusions', () => {
  const blocks = Array.from({ length: 5000 }, (_, index) => paragraph(`ordinary paragraph ${index}`))
  blocks[20] = schema.node('codeBlock', null, schema.text('$literal$ H₂O'))
  blocks[4900] = schema.node('heading', null, schema.text('References'))
  blocks[4999] = paragraph('$reference$')
  const doc = schema.node('doc', null, blocks)
  const state = EditorState.create({ doc, plugins: plugins() })
  const transaction = state.tr.setMeta('uiEvent', 'paste')
  for (const [index, text] of [[4800, 'value $x^2$ and H₂O'], [100, '$$a+b$$'], [2500, 'value \\(y+1\\) and NO₂']]) {
    const start = blockStart(doc, index)
    transaction.replaceWith(transaction.mapping.map(start, -1), transaction.mapping.map(start + doc.child(index).nodeSize, 1), paragraph(text))
  }
  const expected = wholeNormalization(transaction.doc, true)
  const actual = state.applyTransaction(transaction).state.doc
  assert.ok(actual.eq(expected))
  assert.ok(actual.child(20).eq(blocks[20]), 'code must remain literal')
  assert.ok(actual.lastChild.eq(blocks.at(-1)), 'bibliography delimiters must remain literal')
})

test('out-of-order deletions map both recognition ranges to the final document', () => {
  const first = 'prefix $xREMOVE$ suffix', second = 'H₂!O'
  const doc = schema.node('doc', null, [paragraph(first), paragraph(second), paragraph('untouched')])
  const state = EditorState.create({ doc, plugins: plugins() })
  const transaction = state.tr
  const unicodeAt = blockStart(doc, 1) + 1 + second.indexOf('!')
  transaction.delete(unicodeAt, unicodeAt + 1)
  const formulaAt = first.indexOf('REMOVE') + 1
  transaction.delete(transaction.mapping.map(formulaAt), transaction.mapping.map(formulaAt + 'REMOVE'.length))
  transaction.setSelection(TextSelection.atEnd(transaction.doc))
  const expected = wholeNormalization(transaction.doc)
  const actual = state.applyTransaction(transaction).state.doc
  assert.ok(actual.eq(expected))
  assert.equal(actual.child(1).firstChild.attrs.latex, String.raw`\mathrm{H}_{2}\mathrm{O}`)
})

test('paste recognition remains one undo event and redo preserves its normalized nodes', () => {
  const original = schema.node('doc', null, [paragraph('')])
  let state = EditorState.create({ doc: original, plugins: plugins() })
  state = state.applyTransaction(state.tr.insertText('value $x^2$ and H₂O').setMeta('paste', true)).state
  const normalized = state.doc
  assert.equal(normalized.firstChild.content.content.filter(node => node.type.name === 'inlineMath').length, 2)
  for (let cycle = 0; cycle < 3; cycle++) {
    assert.equal(undo(state, transaction => { state = state.applyTransaction(transaction).state }), true)
    assert.ok(state.doc.eq(original))
    assert.equal(redo(state, transaction => { state = state.applyTransaction(transaction).state }), true)
    assert.ok(state.doc.eq(normalized))
  }
})

test('deleting a paragraph boundary recognizes a formula whose delimiters lie outside the edit', () => {
  const doc = schema.node('doc', null, [paragraph('$x'), paragraph('y$')])
  const state = EditorState.create({ doc, plugins: plugins() })
  const transaction = state.tr.join(doc.firstChild.nodeSize)
  const expected = wholeNormalization(transaction.doc)
  assert.equal(expected.firstChild.firstChild.attrs.latex, 'xy')
  let updated = state.applyTransaction(transaction).state
  assert.ok(updated.doc.eq(expected))
  assert.equal(undo(updated, transaction => { updated = updated.applyTransaction(transaction).state }), true)
  assert.ok(updated.doc.eq(doc))
  assert.equal(redo(updated, transaction => { updated = updated.applyTransaction(transaction).state }), true)
  assert.ok(updated.doc.eq(expected))
})

test('undo and redo restore literal delimiters without recognizing the historical document again', () => {
  for (const text of ['$x$', String.raw`\(x^2\)`, 'H₂O']) {
    const original = schema.node('doc', null, [paragraph(text)])
    let state = EditorState.create({ doc: original, plugins: plugins() })
    state = state.applyTransaction(state.tr.insertText('ordinary', 1, text.length + 1)).state
    const edited = state.doc
    assert.equal(undo(state, transaction => { state = state.applyTransaction(transaction).state }), true)
    assert.ok(state.doc.eq(original), `undo changed the original literal ${text}`)
    assert.equal(redo(state, transaction => { state = state.applyTransaction(transaction).state }), true)
    assert.ok(state.doc.eq(edited), `redo changed the edit replacing ${text}`)
  }
})
