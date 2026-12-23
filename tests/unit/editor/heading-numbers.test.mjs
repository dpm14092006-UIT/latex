import test from 'node:test'
import assert from 'node:assert/strict'
import { Schema } from 'prosemirror-model'
import { EditorState } from 'prosemirror-state'
import { headingPrefix, setHeadingNumber } from '../../../src/editor/HeadingNumbers.js'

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
