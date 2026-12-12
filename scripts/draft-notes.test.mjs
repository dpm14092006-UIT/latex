import assert from 'node:assert/strict'
import test from 'node:test'
import { Schema } from '@tiptap/pm/model'
import { TextSelection } from '@tiptap/pm/state'
import { loadNotes, locateQuote, persistNotes, selectedQuote } from '../src/services/DraftNotes.js'

const schema = new Schema({nodes:{doc:{content:'paragraph+'}, paragraph:{content:'text*'}, text:{}}})
const documentOf = (...texts) => schema.node('doc', null, texts.map(text => schema.node('paragraph', null, [schema.text(text)])))

test('quotes follow moved paragraphs, resolve repeated words by context, and refuse ambiguity', () => {
  const original = documentOf('Một đoạn gốc')
  const anchor = selectedQuote(TextSelection.create(original, 5, 9))
  assert.equal(anchor.quote, 'đoạn')
  assert.deepEqual(locateQuote(documentOf('đoạn', 'Một đoạn gốc'), anchor), {from:11, to:15})
  assert.equal(locateQuote(documentOf('Một đoạn gốc','Một đoạn gốc'), anchor), null)
  assert.equal(locateQuote(documentOf('Đã xóa'), anchor), null)
})

test('notes stay isolated and reject stale writes and malformed data', () => {
  const values = new Map()
  const storage = {getItem:key => values.get(key) ?? null, setItem:(key,value) => values.set(key,value), removeItem:key => values.delete(key)}
  const empty = loadNotes(storage,'one')
  const note = {id:'n', text:'Review', todo:true, done:false}
  const current = persistNotes(storage,'one',empty,[note])
  assert.deepEqual(loadNotes(storage,'one').notes,[note])
  assert.deepEqual(loadNotes(storage,'two'),empty)
  assert.throws(() => persistNotes(storage,'one',empty,[]))
  persistNotes(storage,'one',current,[])
  assert.equal(values.size,0)
  storage.setItem('vls-notes-v1:one','{}')
  assert.throws(() => loadNotes(storage,'one'))
})
