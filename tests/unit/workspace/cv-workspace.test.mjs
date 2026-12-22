import assert from 'node:assert/strict'
import test from 'node:test'
import { cvSections, hideCvSections, visibleCvSource } from '../../../src/services/latex/CvSections.js'
import { addCv, addCvVersion, cvGroups, isCvProject, setCvSections } from '../../../src/services/workspace/CvWorkspace.js'
import { addTask, createProject, createTask, editWorkspace, mergeWorkspace, sanitizeWorkspace } from '../../../src/services/workspace/WorkspaceData.js'

const titles = latex => cvSections(latex).map(section => section.title)
const latex = String.raw`\documentclass{article}
\newcommand{\cvsection}[1]{\section*{#1}}
\begin{document}
\begin{paracol}{2}
\cvsection{Kinh nghiệm} % \section{ghi chú}
\begin{itemize}
  \item Tăng 20\% doanh thu \{A\}
\end{itemize}
\switchcolumn
\section*{\faIcon{x} \textbf{Kỹ năng}}
Go, React

\section{Giải thưởng}
Giải nhất
\end{paracol}
\end{document}`

test('finds CV sections and leaves the layout around them alone', () => {
  assert.deepEqual(titles(latex), ['Kinh nghiệm', 'x Kỹ năng', 'Giải thưởng'])
  const hidden = hideCvSections(latex, [0, 2])
  const visible = visibleCvSource(hidden)
  assert.ok(!visible.includes('Kinh nghiệm') && !visible.includes('Giải nhất'))
  for (const kept of ['\\begin{paracol}', '\\switchcolumn', 'Go, React', '\\end{paracol}', '\\end{document}']) assert.ok(visible.includes(kept), kept)
  assert.deepEqual(cvSections(hidden).map(section => section.hidden), [true, false, true])
  assert.equal(hideCvSections(hidden, []), latex, 'showing everything again restores the exact source')
  assert.equal(hideCvSections(hidden, [0, 2]), hidden)
})

test('neighbouring hidden sections stay separate', () => {
  const source = '\\begin{document}\n\\section{A}\na\n\\section{B}\nb\n\\end{document}'
  const both = hideCvSections(source, [0, 1])
  assert.deepEqual(cvSections(both), [{ title: 'A', hidden: true }, { title: 'B', hidden: true }])
  assert.equal(hideCvSections(both, [0]), '\\begin{document}\n%[ẩn] \\section{A}\n%[ẩn] a\n\\section{B}\nb\n\\end{document}')
})

test('section environments, one file per section and sources without sections', () => {
  assert.deepEqual(titles('\\begin{document}\n\\begin{rSection}{Học vấn}\nUIT\n\\end{rSection}\n\\end{document}'), ['Học vấn'])
  assert.deepEqual(titles('\\begin{document}\n\\makecvheader\n\\input{cv/experience.tex}\n\\input{cv/skills}\n\\end{document}'), ['experience', 'skills'])
  assert.deepEqual(titles('\\begin{document}\n\\section{A}\n\\input{a}\n\\end{document}'), ['A'])
  assert.deepEqual(titles('\\section{A}'), [])
  // An unfinished group cannot be hidden safely.
  assert.deepEqual(titles('\\begin{document}\n\\section{A\n\\end{document}'), [])
})

const cvTask = title => ({ ...createTask(title), sourceDraft: latex, sourceEdited: true })
function cvWorkspace() {
  const project = createProject('Tài liệu của tôi', createTask('Bài viết'))
  const start = addCv({ projects: [project], activeProjectId: project.id }, cvTask('CV gốc'), createProject)
  const cv = start.projects.find(isCvProject)
  return { start, cv, next: addCvVersion(start, cv.id, cv.tasks[0].id, { id: 'v1', title: 'Công ty A' }, [2]) }
}

test('a version keeps its master and only hides the chosen sections', () => {
  const { start, cv, next } = cvWorkspace()
  const [{ master, versions }] = cvGroups(next.projects)
  assert.equal(master.title, 'CV gốc')
  assert.equal(master.sourceDraft, latex)
  assert.deepEqual(versions.map(task => [task.title, cvSections(task.sourceDraft)[2].hidden]), [['Công ty A', true]])
  assert.equal(next.projects.find(isCvProject).activeTaskId, 'v1')
  assert.equal(cvGroups(setCvSections(next, cv.id, 'v1', []).projects)[0].versions[0].sourceDraft, latex)
  assert.equal(addCv(start, cvTask('CV 2'), createProject).projects.filter(isCvProject).length, 1)
  assert.deepEqual(cvGroups(sanitizeWorkspace(structuredClone(next)).projects)[0].versions.map(task => task.id), ['v1'])
})

test('copies and imported backups keep versions with their own master', () => {
  const { cv, next } = cvWorkspace()
  for (const workspace of [editWorkspace(next, 'duplicate-project', cv.id), mergeWorkspace(next, next)]) {
    const groups = cvGroups(workspace.projects)
    assert.equal(groups.length, 2)
    assert.ok(groups.every(group => group.versions.length === 1))
    assert.notEqual(groups[0].master.id, groups[1].master.id)
  }
})

test('deleting a master keeps its versions, and the last CV removes the folder', () => {
  const { cv, next } = cvWorkspace()
  const orphaned = editWorkspace(next, 'delete-task', cv.id, cv.tasks[0].id)
  assert.deepEqual(cvGroups(orphaned.projects).map(group => group.master.id), ['v1'])
  const empty = editWorkspace(orphaned, 'delete-task', cv.id, 'v1')
  assert.deepEqual(empty.projects.map(project => project.name), ['Tài liệu của tôi'])
  assert.equal(empty.activeProjectId, empty.projects[0].id)
})

test('new documents never land among the CVs', () => {
  const { cv, next } = cvWorkspace()
  const added = addTask(next, createTask('Báo cáo'))
  assert.equal(added.projects.find(project => project.id === added.activeProjectId).name, 'Tài liệu của tôi')
  const only = { projects: next.projects.filter(isCvProject), activeProjectId: cv.id }
  assert.equal(addTask(only, createTask('Báo cáo')).projects.length, 2)
  assert.equal(addTask(next, { ...cvTask('Khôi phục'), cvBase: cv.tasks[0].id }, cv.id, true).projects.find(isCvProject).tasks.length, 3)
})
