import assert from 'node:assert/strict'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { createTask, createProject, editWorkspace } from '../../src/services/workspace/WorkspaceData.js'
import { compileProject } from '../../src/services/workspace/ProjectCompilation.js'
import { toLatex } from '../../src/services/latex/DocumentSerializer.js'
import { startGoBackendForTests } from '../support/go-backend-test-client.mjs'

const text = value => ({ type: 'text', text: value })
const document = (title, formula, label) => ({ type: 'doc', content: [
  { type: 'heading', attrs: { level: 1 }, content: [text(title)] },
  { type: 'paragraph', content: [text('This section belongs to the combined manuscript.')] },
  { type: 'blockMath', attrs: { latex: formula, label } },
] })
const project = createProject('Combined manuscript', createTask('First', document('First section', 'x=1', 'eq:first')))
project.tasks.push(createTask('Second', document('Second section', 'y=2', 'eq:second')))
project.tasks[1].compilationPageBreak = true
project.tasks[0].settings.numberedEquations = true
project.tasks[1].settings.numberedEquations = true
project.tasks[0].compilationPageBreak = true
project.tasks[1].document.content.push({ type: 'paragraph', content: [text('See equation '), { type: 'crossReference', attrs: { target: 'eq:first' } }] })
const moved = editWorkspace({ projects: [project], activeProjectId: project.id }, 'move-task-left', project.id, project.tasks[1].id)
const movedProject = moved.projects[0]
const summary = compileProject(movedProject)
assert.deepEqual(summary.errors, [])
const serialization = toLatex(summary.document, summary.title, undefined, summary.settings)
const backend = await startGoBackendForTests()
let loading
try {
  const bytes = await backend.compileLatex(serialization.latex, serialization.images, { fresh: true })
  loading = getDocument({ data: new Uint8Array(bytes), useSystemFonts: true })
  const pdf = await loading.promise
  assert.equal(pdf.numPages, 2)
  const pages = []
  for (let index = 1; index <= pdf.numPages; index++) {
    const page = await pdf.getPage(index)
    pages.push((await page.getTextContent()).items.map(item => item.str).join(' '))
  }
  assert.match(pages[0], /Second section/)
  assert.match(pages[0], /\(1\)/)
  assert.match(pages[1], /First section/)
  assert.match(pages[1], /\(2\)/)
  assert.match(pages[0], /See equation\s+2/)
  assert.doesNotMatch(pages.join(' '), /\?\?/)
  const singleProject = structuredClone(movedProject)
  singleProject.tasks[0].includeInCompilation = false
  const chapter = compileProject(singleProject)
  assert.deepEqual(chapter.errors, [])
  const chapterSource = toLatex(chapter.document, chapter.title, undefined, chapter.settings)
  let chapterLoading
  try {
    const chapterBytes = await backend.compileLatex(chapterSource.latex, chapterSource.images, { fresh: true })
    chapterLoading = getDocument({ data: new Uint8Array(chapterBytes), useSystemFonts: true })
    const chapterPdf = await chapterLoading.promise
    assert.equal(chapterPdf.numPages, 1)
    const chapterPage = await chapterPdf.getPage(1)
    const chapterText = (await chapterPage.getTextContent()).items.map(item => item.str).join(' ')
    assert.match(chapterText, /First section/)
    assert.doesNotMatch(chapterText, /Second section/)
  } finally {
    await chapterLoading?.destroy()
  }
  console.log('Real compilation PDFs passed: moved chapters retain cross-references and numbering; a single selected chapter exports alone.')
} finally {
  await loading?.destroy()
  await backend.close()
}
