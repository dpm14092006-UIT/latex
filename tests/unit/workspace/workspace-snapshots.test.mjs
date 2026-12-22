import assert from 'node:assert/strict'
import test from 'node:test'
import { editorSnapshot } from '../../../src/hooks/workspace/useWorkspacePersistence.js'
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
