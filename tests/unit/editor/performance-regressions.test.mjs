import assert from 'node:assert/strict'
import test from 'node:test'
import katex from 'katex'
import { Schema } from 'prosemirror-model'
import { EditorState, TextSelection } from 'prosemirror-state'
import { DecorationSet } from '@tiptap/pm/view'
import { createPageSpacersPlugin, setPageSpacers } from '../../../src/editor/PageSpacers.js'
import { FormulaDelimiters, UnicodeScriptRecognition } from '../../../src/editor/EditorExtensions.js'
import { renderMathHtml } from '../../../src/services/math/CachedMath.js'

const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: { content: 'inline*', group: 'block' },
    text: { group: 'inline' },
    inlineMath: { group: 'inline', inline: true, atom: true, attrs: { latex: { default: '' } } },
    blockMath: { group: 'block', atom: true, attrs: { latex: { default: '' }, label: { default: '' } } },
  },
})

test('page marks stay on blocks and line widgets follow edits without rescanning every mark per child', () => {
  const plugin = createPageSpacersPlugin()
  const paragraph = schema.node('paragraph', null, schema.text('example'))
  const doc = schema.node('doc', null, Array(100).fill(paragraph))
  const view = {
    state: EditorState.create({ doc, plugins: [plugin] }),
    dispatch(tr) { this.state = this.state.apply(tr) },
  }
  const spacers = []
  doc.forEach((node, from, index) => {
    const to = from + node.nodeSize
    if (index % 4 === 1) spacers.push({ kind: 'block', from, to, space: 80 })
    if (index % 4 === 3) spacers.push({ kind: 'line', from: from + 3, block: { from, to }, space: 75 })
  })
  const verify = expectedWidgets => {
    const set = plugin.props.decorations(view.state)
    const standard = DecorationSet.create(view.state.doc, set.find())
    assert.ok(standard.eq(set))
    let widgets = 0
    view.state.doc.forEach((node, from) => {
      const child = set.forChild(from, node)
      assert.ok(standard.forChild(from, node).eq(child))
      widgets += child.find().length
    })
    assert.equal(widgets, expectedWidgets)
    // Reading a child's decorations must not visit its siblings' block marks.
    const probe = Object.create(set, { local: { get() { throw new Error('scanned root marks') } } })
    probe.forChild(0, paragraph)
  }
  setPageSpacers(view, spacers, { keepMarks: false })
  verify(25)
  view.dispatch(view.state.tr.insertText('abc', 1))
  verify(25)
  setPageSpacers(view, [], { keepMarks: true })
  verify(0)
  const formerBlocks = () => plugin.props.decorations(view.state).find(undefined, undefined, spec => spec.formerBlock)
  assert.equal(formerBlocks().length, 50)
  // Moving the first line break retains the other marks until the next full pass.
  const line = spacers[1]
  const moved = [{ ...line, from: line.from + 3, block: { from: line.block.from + 3, to: line.block.to + 3 } }]
  setPageSpacers(view, moved, { keepMarks: true })
  assert.equal(formerBlocks().length, 49)
  setPageSpacers(view, moved, { keepMarks: false })
  assert.equal(formerBlocks().length, 0)
  verify(1)
  const [widget] = plugin.props.decorations(view.state).find().filter(item => item.from === item.to)
  assert.equal(widget.from, line.from + 3)
  const settled = view.state
  setPageSpacers(view, moved, { keepMarks: false })
  assert.equal(view.state, settled)
})

test('ordinary typing in a large document keeps formula recognition inside the changed range', () => {
  const doc = schema.node('doc', null, Array.from({ length: 5000 }, (_, index) =>
    schema.node('paragraph', null, schema.text(`ordinary paragraph ${index}`))))
  const lastStart = doc.content.size - doc.lastChild.nodeSize
  const selection = TextSelection.create(doc, lastStart + 1 + doc.lastChild.textContent.length)
  const state = EditorState.create({ doc, selection })
  const transaction = state.tr.insertText('x')
  const updated = state.apply(transaction)
  let visited = 0
  let ranges = 0
  const originalNodesBetween = updated.doc.nodesBetween
  updated.doc.nodesBetween = function (from, to, callback, ...args) {
    ranges++
    return originalNodesBetween.call(this, from, to, (node, position, parent, index) => {
      visited++
      return callback(node, position, parent, index)
    }, ...args)
  }
  updated.doc.forEach = () => { throw new Error('typing must not iterate every top-level block') }
  updated.doc.descendants = () => { throw new Error('typing must not descend through the whole document') }

  const formulaPlugin = FormulaDelimiters.config.addProseMirrorPlugins.call({})[0]
  const unicodePlugin = UnicodeScriptRecognition.config.addProseMirrorPlugins.call({})[0]

  assert.equal(formulaPlugin.spec.appendTransaction([transaction], state, updated), null)
  assert.ok(visited <= 2, `formula delimiter recognition visited ${visited} nodes`)
  assert.ok(ranges <= 1, `formula delimiter recognition made ${ranges} document-range queries`)

  visited = 0
  ranges = 0
  assert.equal(unicodePlugin.spec.appendTransaction([transaction], state, updated), null)
  assert.ok(visited <= 2, `Unicode recognition visited ${visited} nodes`)
  assert.ok(ranges <= 1, `Unicode recognition made ${ranges} document-range queries`)
})

test('KaTeX cache evicts old HTML at its budget while keeping recent formulas reusable', () => {
  const originalRender = katex.renderToString
  let renderCalls = 0
  katex.renderToString = (...args) => {
    renderCalls++
    return originalRender(...args)
  }

  try {
    const formulas = Array.from({ length: 8 }, (_, formulaIndex) => Array.from({ length: 300 }, (_, termIndex) => {
      const variable = formulaIndex * 1000 + termIndex
      return `x_{${variable}}+\\alpha_{${variable}}`
    }).join('+'))
    const rendered = formulas.map(latex => renderMathHtml(latex))

    assert.ok(rendered.every(html => html?.includes('class="katex-mathml"') && html.includes('class="katex-html"')))
    assert.ok(rendered.reduce((total, html) => total + html.length, 0) > 4 * 1024 * 1024)
    assert.equal(renderCalls, formulas.length)

    renderMathHtml(formulas.at(-1))
    assert.equal(renderCalls, formulas.length, 'the most recent formula should remain cached')
    renderMathHtml(formulas[0])
    assert.equal(renderCalls, formulas.length + 1, 'an old formula should be rendered again after eviction')
    renderMathHtml(formulas.at(-1))
    assert.equal(renderCalls, formulas.length + 1, 're-rendering an old formula should not evict the recent one')
  } finally {
    katex.renderToString = originalRender
  }
})

