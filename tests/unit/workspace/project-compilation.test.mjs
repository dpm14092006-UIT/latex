import test from 'node:test'
import assert from 'node:assert/strict'
import { compileProject } from '../../../src/services/workspace/ProjectCompilation.js'
import { createTask, createProject, editWorkspace, sanitizeWorkspace, mergeWorkspace, uniqueProjectName } from '../../../src/services/workspace/WorkspaceData.js'
import { toLatex } from '../../../src/services/latex/DocumentSerializer.js'

const doc = text => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] })
const fixture = () => {
  const project = createProject('Luận văn', createTask('Mở đầu', doc('Nội dung A')))
  project.tasks.push(createTask('Kết luận', doc('Nội dung B')))
  return { projects: [project], activeProjectId: project.id }
}

test('compilation preserves order, math and source documents; one LaTeX wrapper', () => {
  const workspace = fixture(), project = workspace.projects[0]
  project.tasks[1].compilationPageBreak = true
  project.tasks[1].document.content.push({ type: 'blockMath', attrs: { latex: 'x^2' } })
  const before = structuredClone(project)
  const result = compileProject(project)
  assert.deepEqual(result.errors, [])
  assert.deepEqual(result.document.content.map(node => node.type), ['paragraph', 'pageBreak', 'paragraph', 'blockMath'])
  const latex = toLatex(result.document, result.title, undefined, result.settings).latex
  assert.equal(latex.match(/\\begin\{document\}/g).length, 1)
  assert.ok(latex.indexOf('Nội dung A') < latex.indexOf('Nội dung B'))
  assert.match(latex, /x\^2/)
  assert.deepEqual(project, before)
})

test('selection, page breaks and order survive save, import and duplication', () => {
  let workspace = fixture(), project = workspace.projects[0], task = project.tasks[1]
  workspace = editWorkspace(workspace, 'move-task-left', project.id, task.id)
  workspace = editWorkspace(workspace, 'include-compilation', project.id, task.id)
  workspace = editWorkspace(workspace, 'page-break-compilation', project.id, task.id)
  const restored = sanitizeWorkspace(JSON.parse(JSON.stringify(workspace)))
  assert.equal(restored.projects[0].tasks[0].id, task.id)
  assert.equal(restored.projects[0].tasks[0].includeInCompilation, false)
  assert.equal(restored.projects[0].tasks[0].compilationPageBreak, true)
  assert.equal(compileProject(restored.projects[0]).document.content.length, 1)
  const imported = mergeWorkspace(restored, restored)
  assert.equal(imported.projects[1].tasks[0].includeInCompilation, false)
  const copy = editWorkspace(restored, 'duplicate-project', project.id)
  assert.equal(copy.projects[1].tasks[0].compilationPageBreak, true)
})

test('moving chapters preserves cross-reference labels and compiling one selected chapter', () => {
  const project = fixture().projects[0]
  project.tasks[0].document.content[0] = { type: 'heading', attrs: { level: 1, label: 'chapter:first' }, content: [{ type: 'text', text: 'Chương 1' }] }
  project.tasks[1].document.content = [
    { type: 'heading', attrs: { level: 1, label: 'chapter:second' }, content: [{ type: 'text', text: 'Chương 2' }] },
    { type: 'paragraph', content: [{ type: 'crossReference', attrs: { target: 'chapter:first' } }] },
  ]
  const second = project.tasks[1]
  let workspace = { projects: [project], activeProjectId: project.id }
  workspace = editWorkspace(workspace, 'move-task-left', project.id, second.id)
  const moved = workspace.projects[0]
  const all = compileProject(moved)
  assert.deepEqual(all.errors, [])
  const latex = toLatex(all.document, all.title, undefined, all.settings).latex
  assert.ok(latex.indexOf('Chương 2') < latex.indexOf('Chương 1'))
  assert.match(latex, /\\vietlatextablelabel\{Chương 2\}\{chapter:second\}/)
  assert.match(latex, /\\ref\{chapter:first\}/)

  const firstChapter = moved.tasks.find(task => task.title === 'Mở đầu')
  firstChapter.includeInCompilation = false
  const one = compileProject(moved)
  assert.deepEqual(one.errors, [])
  assert.equal(one.document.content.length, 2)
  const oneLatex = toLatex(one.document, one.title, undefined, one.settings).latex
  assert.match(oneLatex, /Chương 2/)
  assert.doesNotMatch(oneLatex, /Chương 1/)
})

test('combines references/assets, deduplicates identical entries, rejects collisions and raw source', () => {
  const project = fixture().projects[0]
  for (const task of project.tasks) {
    task.settings.bibliography = '@book{ref, title={A}, author={Nguyen}, year={2025}}'
    task.assets = [{ filename: 'notes.txt', data: btoa('same') }]
  }
  const result = compileProject(project)
  assert.deepEqual(result.errors, [])
  assert.equal(result.assets.length, 1)
  assert.equal((result.settings.bibliography.match(/@book/g) || []).length, 1)
  project.tasks[1].settings.bibliography = '@book{ref, title={B}}'
  project.tasks[1].assets[0].data = btoa('different')
  project.tasks[1].sourceEdited = true
  assert.equal(compileProject(project).errors.length, 3)
  project.tasks.forEach(task => { task.includeInCompilation = false })
  assert.match(compileProject(project).errors.join(' '), /ít nhất một tab/)
})

test('selected chapter compilation uses its own document setup and excludes other tab resources', () => {
  const workspace = fixture()
  const project = workspace.projects[0]
  const [first, second] = project.tasks
  first.settings.paper = 'letterpaper'
  first.settings.bibliography = '@book{repeated, title={Bản đầu}}'
  first.activeDocumentTemplateId = 'first-template'
  first.assets = [{ filename: 'notes.txt', data: btoa('first') }]
  first.sourceEdited = true
  first.sourceTrusted = false
  second.settings.paper = 'a5paper'
  second.settings.bibliography = '@book{repeated, title={Bản sau}}'
  second.activeDocumentTemplateId = 'second-template'
  second.assets = [{ filename: 'notes.txt', data: btoa('second') }]
  second.compilationPageBreak = true

  const selection = editWorkspace(workspace, 'include-compilation', project.id, first.id)
  const selected = compileProject(selection.projects[0])
  assert.deepEqual(selected.errors, [])
  assert.deepEqual(selected.document, doc('Nội dung B'))
  assert.deepEqual(selected.assets, second.assets)
  assert.match(selected.settings.bibliography, /Bản sau/)
  assert.doesNotMatch(selected.settings.bibliography, /Bản đầu/)
  assert.equal(selected.settings.paper, 'a5paper')
  assert.equal(selected.activeDocumentTemplateId, 'second-template')
  assert.equal(selected.sourceTrusted, true)

  const all = compileProject(editWorkspace(selection, 'include-compilation', project.id, first.id).projects[0])
  assert.equal(all.settings.paper, 'letterpaper')
  assert.equal(all.activeDocumentTemplateId, 'first-template')
  assert.deepEqual(all.document.content.map(node => node.type), ['paragraph', 'pageBreak', 'paragraph'])
  assert.equal(all.sourceTrusted, false)
  assert.deepEqual(all.errors, [
    '“Mở đầu” đang dùng mã LaTeX riêng. Chuyển sang “Dùng lại bản thảo” trong tab đó trước khi tổng hợp.',
    'Tài nguyên “notes.txt” có nội dung khác nhau giữa các tab.',
    'Trích dẫn “repeated” có nội dung khác nhau giữa các tab.',
  ])
})

test('moving a document between folders keeps it open and drops the emptied folder', () => {
  const first = createProject('Luận văn', createTask('Chương 1'))
  const second = createProject('Ghi chú', createTask('Ý tưởng'))
  let workspace = { projects: [first, second], activeProjectId: second.id }
  const moving = second.tasks[0]
  workspace = editWorkspace(workspace, 'move-task', second.id, moving.id, first.id)
  assert.equal(workspace.projects.length, 1)
  assert.equal(workspace.activeProjectId, first.id)
  const target = workspace.projects[0]
  assert.deepEqual(target.tasks.map(task => task.title), ['Chương 1', 'Ý tưởng'])
  assert.notEqual(target.tasks[1].id, moving.id)
  assert.equal(target.activeTaskId, target.tasks[1].id)
  assert.ok(sanitizeWorkspace(workspace))
})

test('folder names stay unique when created, renamed or duplicated', () => {
  const a = createProject('Thư mục mới'), b = createProject('Khác')
  const workspace = { projects: [a, b], activeProjectId: a.id }
  assert.equal(uniqueProjectName(workspace.projects, 'thư mục mới'), 'thư mục mới (2)')
  const renamed = editWorkspace(workspace, 'rename-project', b.id, undefined, 'Thư mục mới')
  assert.equal(renamed.projects[1].name, 'Thư mục mới (2)')
  const same = editWorkspace(workspace, 'rename-project', a.id, undefined, 'Thư mục mới')
  assert.equal(same.projects[0].name, 'Thư mục mới')
})

test('stored documents keep counted headings, new ones start without; one counted chapter counts the whole compilation', () => {
  const project = createProject('Luận văn', createTask('Mới'))
  assert.equal(compileProject(project).settings.automaticHeadings, false)
  const old = createTask('Cũ')
  delete old.settings.automaticHeadings
  const stored = sanitizeWorkspace({ version: 1, projects: [{ ...project, tasks: [...project.tasks, old] }], activeProjectId: project.id }).projects[0]
  assert.deepEqual(stored.tasks.map(task => task.settings.automaticHeadings), [false, true])
  assert.equal(compileProject(stored).settings.automaticHeadings, true)
})
