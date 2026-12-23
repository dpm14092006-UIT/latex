import test from 'node:test'
import assert from 'node:assert/strict'
import { addTask, createProject, createTask, documentTasks, updateWorkspaceTask } from '../../../src/services/workspace/WorkspaceData.js'
import { editWorkspaceTasks } from '../../../src/services/workspace/WorkspaceBulkEdit.js'

function workspace() {
  const first = createProject('Luận văn', createTask('Một'))
  first.tasks.push(createTask('Hai'), createTask('Ba'))
  const second = createProject('Bài báo', createTask('Bốn'))
  return { version: 1, projects: [first, second], activeProjectId: first.id }
}
const pick = (data, ...titles) => data.projects.flatMap(project => project.tasks.filter(task => titles.includes(task.title)).map(task => ({ projectId: project.id, taskId: task.id })))
const titles = data => Object.fromEntries(data.projects.map(project => [project.name, project.tasks.map(task => task.title)]))

test('several documents are deleted across folders and the rest stays', () => {
  const data = workspace(), before = structuredClone(data)
  const next = editWorkspaceTasks(data, 'delete-task', pick(data, 'Một', 'Ba', 'Bốn'))
  assert.deepEqual(titles(next)['Luận văn'], ['Hai'])
  assert.equal(next.projects[1].tasks.length, 1, 'an emptied folder keeps one blank document')
  assert.notEqual(next.projects[1].tasks[0].title, 'Bốn')
  assert.equal(next.projects[0].activeTaskId, next.projects[0].tasks[0].id)
  assert.deepEqual(data, before, 'the original workspace is untouched')
})

test('an empty folder accepts a new document or edits to its blank page', () => {
  const data = workspace()
  const empty = editWorkspaceTasks(data, 'delete-task', pick(data, 'Bốn'))
  const folder = empty.projects[1]
  assert.deepEqual(documentTasks(folder), [])
  const blank = createTask()
  assert.deepEqual(addTask(empty, blank, folder.id).projects[1].tasks, [blank])
  const moved = editWorkspaceTasks(empty, 'move-task', pick(data, 'Hai'), folder.id).projects[1]
  assert.deepEqual(moved.tasks.map(task => task.title), ['Hai'])
  assert.equal(moved.activeTaskId, moved.tasks[0].id)
  const document = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Viết tiếp' }] }] }
  const edited = updateWorkspaceTask(empty, folder.id, folder.activeTaskId, { document })
  assert.deepEqual(documentTasks(addTask(edited, blank, folder.id).projects[1]).map(task => task.document), [document, blank.document])
})

test('several documents move to one folder; those already there stay', () => {
  const data = workspace()
  const next = editWorkspaceTasks(data, 'move-task', pick(data, 'Hai', 'Ba', 'Bốn'), data.projects[1].id)
  assert.deepEqual(titles(next), { 'Luận văn': ['Một'], 'Bài báo': ['Bốn', 'Hai', 'Ba'] })
})

test('copying several documents keeps the open one open', () => {
  const data = workspace()
  const next = editWorkspaceTasks(data, 'duplicate-task', pick(data, 'Hai', 'Bốn'))
  assert.deepEqual(titles(next), { 'Luận văn': ['Một', 'Hai', 'Ba', 'Hai — bản sao'], 'Bài báo': ['Bốn', 'Bốn — bản sao'] })
  assert.equal(next.activeProjectId, data.activeProjectId)
  assert.equal(next.projects[0].activeTaskId, data.projects[0].activeTaskId)
})
