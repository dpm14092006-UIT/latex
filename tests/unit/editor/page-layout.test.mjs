import assert from 'node:assert/strict'
import test from 'node:test'
import { Schema } from '@tiptap/pm/model'
import { changedBlocks } from '../../../src/editor/PageLayout.js'

const schema = new Schema({ nodes: {
  doc: { content: 'block+' }, text: {},
  paragraph: { group: 'block', content: 'text*' },
  heading: { group: 'block', content: 'text*', attrs: { level: { default: 1 } } },
} })
const p = text => schema.node('paragraph', null, schema.text(text))
const h = level => schema.node('heading', { level }, schema.text('Mục'))
const doc = (...blocks) => schema.node('doc', null, blocks)
const [a, b, c] = [p('một'), p('hai'), p('ba')]

test('only the edited blocks are reported', () => {
  assert.deepEqual(changedBlocks(doc(a, b, c), doc(a, p('hai!'), c)), { start: 1, end: 2, restyled: false })
  assert.deepEqual(changedBlocks(doc(a, b, c), doc(p('x'), b, p('y'))), { start: 0, end: 3, restyled: false })
  assert.deepEqual(changedBlocks(doc(a, b), doc(a, b)), { start: 2, end: 2, restyled: false })
})

test('added, removed or restyled blocks are marked', () => {
  assert.deepEqual(changedBlocks(doc(a, c), doc(a, b, c)), { start: 1, end: 2, restyled: true })
  assert.deepEqual(changedBlocks(doc(a, b, c), doc(a, c)), { start: 1, end: 1, restyled: true })
  assert.deepEqual(changedBlocks(doc(a, a), doc(a)), { start: 1, end: 1, restyled: true })
  assert.deepEqual(changedBlocks(doc(a, h(1)), doc(a, h(2))), { start: 1, end: 2, restyled: true })
})
