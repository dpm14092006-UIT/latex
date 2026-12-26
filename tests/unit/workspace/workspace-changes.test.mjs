import assert from 'node:assert/strict'
import test from 'node:test'
import { createWorkspaceChanges, documentEdit } from '../../../src/services/workspace/WorkspaceChanges.js'

const picture = { src: 'data:image/png;base64,iVBORw0KGgo=' }
const task = (id, text) => ({ id, document: { content: [{ type: 'imageBlock', attrs: picture }, { type: 'text', text }] }, assets: [] })
const workspace = tasks => ({ version: 1, theme: 'dark', projects: [{ id: 'p', tasks }] })
const hash = 'a'.repeat(64)

function store(...replies) {
  const calls = []
  return { calls, send: async (text, options) => { calls.push({ ...JSON.parse(text), ...options }); return replies.shift() } }
}
const sentTasks = call => call.projects[0].tasks

test('only changed documents travel, and pictures travel once', async () => {
  const changes = createWorkspaceChanges(), a = task('a', '1'), b = task('b', '1')
  const { calls, send } = store({ saved: true, stored: [hash, hash] }, { saved: true, stored: [] })
  await changes.save(workspace([a, b]), send)
  assert.equal(calls[0].whole, true)
  assert.equal(calls[0].theme, 'dark')
  assert.deepEqual(sentTasks(calls[0]), [a, b])
  await changes.save(workspace([b, task('a', '2')]), send)
  assert.equal(calls[1].whole, false)
  assert.equal(sentTasks(calls[1])[0], 'b')
  assert.equal(sentTasks(calls[1])[1].document.content[0].attrs.src, `picture:${hash}`)
  assert.equal(picture.src.startsWith('data:'), true, 'the page keeps its own copy')
})

test('a changed picture under the same attributes object is sent again', async () => {
  const changes = createWorkspaceChanges(), file = { filename: 'a.csv', data: 'YQ==' }
  const { calls, send } = store({ saved: true, stored: [hash] }, { saved: true, stored: [hash] })
  await changes.save(workspace([{ id: 'a', assets: [file] }]), send)
  file.data = 'Yg=='
  await changes.save(workspace([{ id: 'a', assets: [file] }]), send)
  assert.equal(sentTasks(calls[1])[0].assets[0].data, 'Yg==')
})

test('everything is sent when the store asks, answers without names, or fails', async () => {
  const changes = createWorkspaceChanges(), a = task('a', '1')
  const { calls, send } = store({ saved: true, stored: [hash] }, { saved: false, retry: true }, { saved: true }, { saved: true, stored: [hash] })
  await changes.save(workspace([a]), send)
  assert.deepEqual(await changes.save(workspace([a]), send), { saved: true })
  assert.deepEqual(calls.map(call => call.whole), [true, false, true])
  assert.deepEqual(sentTasks(calls[2]), [a])
  await changes.save(workspace([a]), send)
  assert.equal(calls[3].whole, true, 'saved as files, so the store knows nothing')
  await assert.rejects(changes.save(workspace([a]), async () => { throw new Error('mất kết nối') }))
  const after = store({ saved: true, stored: [hash] })
  await changes.save(workspace([a]), after.send)
  assert.equal(after.calls[0].whole, true)
})

test('a few changed blocks travel alone, on the revision the store has', async () => {
  const blocks = Array.from({ length: 10 }, (_, index) => ({ type: 'paragraph', text: `${index}` }))
  const state = content => ({ id: 'a', title: 'A', document: { type: 'doc', content } })
  const changes = createWorkspaceChanges(), added = { type: 'paragraph', text: 'mới' }
  const { calls, send } = store(
    { saved: true, stored: [], revisions: [['a', 4]] }, { saved: true, stored: [], revisions: [['a', 5]] },
    { saved: false, retry: true }, { saved: true, stored: [], revisions: [['a', 9]] }, { saved: true, stored: [], revisions: [['a', 10]] },
  )
  await changes.save(workspace([state(blocks)]), send)
  const second = blocks.toSpliced(3, 2, added)
  await changes.save(workspace([state(second)]), send)
  assert.deepEqual(sentTasks(calls[1]), [{ id: 'a', title: 'A', documentEdit: { base: 4, from: 3, remove: 2, size: 9, insert: [added] } }])
  // Refused: the whole document follows, and the next edit builds on that.
  const third = second.slice(1)
  await changes.save(workspace([state(third)]), send)
  assert.equal(sentTasks(calls[2])[0].documentEdit.base, 5)
  assert.deepEqual(sentTasks(calls[3]), [state(third)])
  await changes.save(workspace([state(third.slice(0, -1))]), send)
  assert.deepEqual(sentTasks(calls[4])[0].documentEdit, { base: 9, from: 7, remove: 1, size: 7, insert: [] })
})

test('random edits of blocks give the document back', () => {
  let state = 11
  const random = limit => { state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff; return (state >> 8) % limit }
  let content = Array.from({ length: 40 }, (_, id) => ({ id })), edits = 0
  for (let index = 0; index < 100_000; index++) {
    const from = random(content.length + 1)
    const next = content.toSpliced(from, random(4), ...Array.from({ length: random(content.length > 60 ? 2 : 5) }, (_, part) => ({ id: `${index}.${part}` })))
    const edit = documentEdit({ type: 'doc', content }, { type: 'doc', content: next })
    if (edit) {
      edits++
      const result = content.toSpliced(edit.from, edit.remove, ...edit.insert)
      assert.ok(result.length === edit.size && result.length === next.length && result.every((block, at) => block === next[at]))
    }
    content = next.length < 10 ? Array.from({ length: 40 }, (_, id) => ({ id })) : next
  }
  assert.ok(edits > 95_000, String(edits))
  assert.equal(documentEdit({ type: 'doc', content }, { type: 'doc', attrs: { a: 1 }, content }), null)
  assert.equal(documentEdit(undefined, { type: 'doc', content }), null)
})
