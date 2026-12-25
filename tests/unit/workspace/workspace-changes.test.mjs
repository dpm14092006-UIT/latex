import assert from 'node:assert/strict'
import test from 'node:test'
import { createWorkspaceChanges } from '../../../src/services/workspace/WorkspaceChanges.js'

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
