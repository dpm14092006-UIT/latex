import assert from 'node:assert/strict'
import test from 'node:test'
import { Schema } from '@tiptap/pm/model'
import { TextSelection } from '@tiptap/pm/state'
import { workspaceArchive, importWorkspace } from '../../../src/services/workspace/ArchiveService.js'
import { createTask, createProject, mergeWorkspace } from '../../../src/services/workspace/WorkspaceData.js'
import { workspaceRecords, pdfRecordInput, rebaseSyncWorkspace } from '../../../src/services/sync/LanSyncData.js'
import { checkNotesSnapshot, loadNotes, locateQuote, mergeNotes, notesBackup, readNotesBackup, selectedQuote } from '../../../src/services/document/DraftNotes.js'

const schema = new Schema({nodes:{doc:{content:'paragraph+'}, paragraph:{content:'text*'}, text:{}}})
const documentOf = (...texts) => schema.node('doc', null, texts.map(text => schema.node('paragraph', null, [schema.text(text)])))

const sample = { id:'n1', text:'Xem lại', todo:true, done:false, anchor:{quote:'đoạn',before:'Một ',after:' gốc'} }

function workspaceWithNotes() {
  const task = createTask('Bản nháp', documentOf('Một đoạn gốc').toJSON())
  task.notes = [structuredClone(sample)]
  const project = createProject('Báo cáo', task)
  return {version:1,projects:[project],activeProjectId:project.id}
}

test('.vls validates and restores notes with remapped task IDs', async () => {
  const workspace = workspaceWithNotes()
  const incoming = await importWorkspace(await workspaceArchive(workspace))
  const merged = mergeWorkspace(workspace, incoming)
  const copy = merged.projects[1].tasks[0]
  assert.notEqual(copy.id,workspace.projects[0].tasks[0].id)
  assert.deepEqual(copy.notes,[sample])
  assert.deepEqual(locateQuote(schema.nodeFromJSON(copy.document),copy.notes[0].anchor),{from:5,to:9})
  workspace.projects[0].tasks[0].notes.push(sample)
  await assert.rejects(importWorkspace(await workspaceArchive(workspace)), /trùng lặp/)
})

test('live note edits survive incoming content and conflicting deletion retains a recovery copy', () => {
  const base = workspaceWithNotes(), ours = structuredClone(base), theirs = structuredClone(base)
  const task = workspace => workspace.projects[0].tasks[0]
  task(ours).notes[0].done = true
  task(theirs).title = 'Đã đổi'
  const merged = rebaseSyncWorkspace(base, ours, theirs)
  assert.equal(merged.recovered,0)
  assert.equal(task(merged.workspace).notes[0].done,true)
  assert.equal(task(merged.workspace).title,'Đã đổi')
  const pdf = workspace => pdfRecordInput(workspaceRecords(workspace), task(workspace).id)
  assert.deepEqual(pdf(base),pdf(ours))
  task(theirs).notes = []
  assert.equal(rebaseSyncWorkspace(base, ours, theirs).recovered,1)
})

test('portable JSON preserves anchors and local resolutions, ignores unknown fields and repeated IDs', async () => {
  const file = notesBackup('chapter1', [sample, { ...sample, id:'n2', extra:'ignored' }, sample])
  const incoming = await readNotesBackup(file)
  assert.equal(incoming.taskId, 'chapter1')
  assert.deepEqual(incoming.notes[0], sample)
  assert.equal(Object.hasOwn(incoming.notes[1], 'extra'), false)
  const current = [{ ...sample, done:true, text:'Nội dung hiện tại' }]
  const result = mergeNotes(current, incoming.notes)
  assert.deepEqual(result, { notes:[current[0], incoming.notes[1]], added:1, skipped:2 })
  assert.equal(current.length, 1)
  assert.equal(mergeNotes(result.notes, incoming.notes).added, 0)
})

test('reject invalid notes backups as a whole before merging', async () => {
  const valid = JSON.parse(await notesBackup('chapter1', [sample]).text())
  for (const invalid of [
    {version:2}, {format:'another app'}, {taskId:''}, {notes:{}},
    ...[{id:''}, {text:'x'.repeat(2001)}, {done:1}, {anchor:false}, {anchor:{...sample.anchor, before:'x'.repeat(25)}}]
      .map(change => ({notes:[sample, {...sample, ...change}]})),
  ]) {
    await assert.rejects(readNotesBackup(new Blob([JSON.stringify({...valid,...invalid})])))
  }
  await assert.rejects(readNotesBackup(new Blob([Uint8Array.of(255)])), /JSON/)
  await assert.rejects(readNotesBackup({ size:17 * 1024 * 1024 }), /16 MB/)
})

test('quotes follow moved paragraphs, resolve repeated words by context, and refuse ambiguity', () => {
  const original = documentOf('Một đoạn gốc')
  const anchor = selectedQuote(TextSelection.create(original, 5, 9))
  assert.equal(anchor.quote, 'đoạn')
  assert.deepEqual(locateQuote(documentOf('đoạn', 'Một đoạn gốc'), anchor), {from:11, to:15})
  assert.equal(locateQuote(documentOf('Một đoạn gốc','Một đoạn gốc'), anchor), null)
  assert.equal(locateQuote(documentOf('Đã xóa'), anchor), null)
})

test('legacy local notes remain isolated, workspace writes reject stale snapshots', () => {
  const values = new Map()
  const storage = {getItem:key => values.get(key) ?? null, setItem:(key,value) => values.set(key,value), removeItem:key => values.delete(key)}
  const empty = loadNotes(storage,'one')
  const note = {id:'n', text:'Review', todo:true, done:false}
  storage.setItem('vls-notes-v1:one',JSON.stringify([note]))
  assert.deepEqual(loadNotes(storage,'one').notes,[note])
  assert.deepEqual(loadNotes(storage,'two'),empty)
  assert.throws(() => checkNotesSnapshot({notes:[note]},[]))
  assert.doesNotThrow(() => checkNotesSnapshot({notes:[{done:false,...sample}]},[sample]))
  assert.throws(() => checkNotesSnapshot(null,[]))
  storage.setItem('vls-notes-v1:one','{}')
  assert.throws(() => loadNotes(storage,'one'))
})
