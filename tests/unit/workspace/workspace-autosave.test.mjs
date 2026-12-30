import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { flushBeforeClose, useWorkspacePersistence } from '../../../src/hooks/workspace/useWorkspacePersistence.js'

const doc = text => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] })

// Render once, without mounting timers. During uninterrupted typing the delayed
// docData never changes. Drive the same periodic and forced saves explicitly.
function harness(t, saveWorkspace) {
  globalThis.window = { desktopAPI: { saveWorkspace } }
  t.after(() => { delete globalThis.window })
  const editor = { state: { doc: doc('0') }, getJSON() { return this.state.doc } }
  const editorTaskIdRef = { current: 'task' }
  const workspace = { activeProjectId: 'project', projects: [{ id: 'project', tasks: [{ id: 'task' }] }] }
  const saved = []
  let hook
  function Fixture() {
    hook = useWorkspacePersistence({
      workspace, workspaceRef: { current: workspace }, editor, editorTaskIdRef, activeTaskId: 'task',
      docData: editor.state.doc, contentStamp: () => ({}), setSaved: value => saved.push(value),
      setLastSavedAt() {}, setImageError() {},
    })
    return null
  }
  renderToStaticMarkup(createElement(Fixture))
  return {
    saved, editorTaskIdRef, save: force => hook.persistWorkspaceRef.current(force),
    edit(text) { editor.state.doc = doc(text); hook.markEditorChanged() },
  }
}

const textOf = json => JSON.parse(json).projects[0].tasks[0].document.content[0].content[0].text

test('continuous typing persists live text every 1.5 seconds without writing every key', async t => {
  const writes = []
  const app = harness(t, json => { writes.push(textOf(json)); return { saved: true } })
  for (let ms = 50; ms <= 5000; ms += 50) {
    app.edit(String(ms))
    if (ms % 1500 === 0) await app.save(false)
  }
  await app.save(true)
  await app.save(false)
  assert.deepEqual(writes, ['1500', '3000', '4500', '5000'])
})

test('a slow write cannot acknowledge newer typing and a queued save reads the latest text', async t => {
  const started = Promise.withResolvers(), delayed = Promise.withResolvers()
  const writes = []
  const app = harness(t, json => {
    writes.push(textOf(json))
    started.resolve()
    return delayed.promise
  })
  app.edit('a')
  const old = app.save(true)
  await started.promise
  const next = app.save(false)
  app.edit('ab')
  delayed.resolve({ saved: true })
  await old
  assert.deepEqual(app.saved, [])
  await next
  assert.deepEqual(writes, ['a', 'ab'])
  assert.deepEqual(app.saved, [true])
})

test('a forced save never writes another tab’s editor into the active task', async t => {
  const writes = []
  const app = harness(t, json => { writes.push(textOf(json)); return { saved: true } })
  app.editorTaskIdRef.current = 'other'
  app.edit('foreign text')
  await app.save(true)
  assert.deepEqual(writes, ['0'])
})

test('close catches up once and refuses a failed or superseded final write', async () => {
  for (const [success, stillDirty, expected] of [[true, false, true], [true, true, false], [false, false, false]]) {
    const calls = [], dirty = { current: false }
    const persist = { current(force) {
      calls.push(force)
      dirty.current = force || stillDirty
      return force || success
    } }
    assert.equal(await flushBeforeClose(persist, dirty), expected)
    assert.deepEqual(calls, [true, false])
  }
})
