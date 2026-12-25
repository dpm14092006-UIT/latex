import assert from 'node:assert/strict'
import test from 'node:test'
import { Schema } from '@tiptap/pm/model'
import { EditorState } from '@tiptap/pm/state'
import { documentJson, editorSnapshot } from '../../../src/hooks/workspace/useWorkspacePersistence.js'
import { createSerializer } from '../../../src/hooks/pdf/useCompileInput.js'
import { reconcileSource } from '../../../src/hooks/editor/useSourceConversion.js'

test('one JSON and LaTeX snapshot per immutable editor state, refreshed on edits', () => {
  const paragraph = text => ({ type:'paragraph', content:[{ type:'text', text }] })
  let reads = 0
  const editor = {
    state:{ doc:{ type:'doc', content:Array.from({length:400}, (_, i) => paragraph('Đoạn ' + i)) } },
    getJSON() { reads++; return structuredClone(this.state.doc) },
  }
  const serialize = createSerializer(undefined, {})
  const initial = serialize(editorSnapshot(editor), 'Tiêu đề')
  for (let i = 0; i < 20; i++) {
    editor.state = {...editor.state, selection:i}
    assert.equal(serialize(editorSnapshot(editor), 'Tiêu đề'), initial)
  }
  assert.equal(reads,1)
  editor.state = {doc:{ type:'doc', content:[paragraph('Nội dung mới')] }}
  const latest = serialize(editorSnapshot(editor), 'Tiêu đề')
  assert.match(latest.latex, /Nội dung mới/)
  assert.doesNotMatch(latest.latex, /Đoạn 399/)
  assert.notEqual(serialize(editorSnapshot(editor), 'Tên khác'), latest)
  assert.equal(reads,2)
})

test('fast source path preserves unmanaged images but removes obsolete editor markers', () => {
  const manual = '\\includegraphics{user.png}'
  assert.equal(reconcileSource(manual, [], []).source, manual)
  for (const marker of ['editor-image','editor-images']) {
    const managed = '%<vietlatex:' + marker + ':start>\nobsolete\n%<vietlatex:' + marker + ':end>\n'
    assert.equal(reconcileSource(managed + manual, [], []).source,manual)
  }
})

test('a new snapshot equals the whole JSON and keeps the objects of untouched blocks', () => {
  const schema = new Schema({ nodes: { doc: { content: 'paragraph+', attrs: { lang: { default: 'vi' } } }, paragraph: { content: 'text*' }, text: {} } })
  const paragraph = text => schema.node('paragraph', null, text ? [schema.text(text)] : [])
  let state = EditorState.create({ doc: schema.node('doc', null, Array.from({ length: 30 }, (_, index) => paragraph(`Đoạn ${index}`))) })
  let earlier = { doc: state.doc, json: state.doc.toJSON() }
  const change = make => {
    state = state.apply(make(state.tr))
    const json = documentJson(state.doc, earlier)
    assert.deepEqual(json, state.doc.toJSON())
    assert.equal(JSON.stringify(json), JSON.stringify(state.doc.toJSON()))
    const kept = json.content.filter(block => earlier.json.content.includes(block)).length
    earlier = { doc: state.doc, json }
    return kept
  }
  assert.equal(change(tr => tr.insertText('gõ', 3)), 29)
  assert.equal(change(tr => tr.split(5)), 29)
  assert.equal(change(tr => tr.delete(0, state.doc.child(0).nodeSize)), 30)
  assert.equal(change(tr => tr.insert(tr.doc.content.size, paragraph('Cuối'))), 30)
  assert.equal(change(tr => tr.insert(0, [paragraph('a'), paragraph('')])), 31)
  assert.equal(change(tr => tr.replaceWith(0, tr.doc.content.size, paragraph('Còn một'))), 0)
})
