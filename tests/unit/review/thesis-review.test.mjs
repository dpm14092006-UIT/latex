import assert from 'node:assert/strict'
import test from 'node:test'
import { layoutReport } from '../../../src/services/latex/LayoutReport.js'
import { reviewProject } from '../../../src/services/review/ProjectReview.js'
import { createProjectReviewSnapshot } from '../../../src/services/review/ProjectReviewSnapshot.js'
import { createProject, createTask } from '../../../src/services/workspace/WorkspaceData.js'

const document = (...content) => ({ type: 'doc', content })
const paragraph = (...content) => ({ type: 'paragraph', content })
const citation = key => ({ type: 'citation', attrs: { key } })
const reference = target => ({ type: 'crossReference', attrs: { target } })
const equation = label => ({ type: 'blockMath', attrs: { latex: 'x^2', label } })

test('thesis review keeps chapter and top-level block positions for nested and cross-chapter issues', async () => {
  const table = { type: 'table', content: [{ type: 'tableRow', content: [{ type: 'tableCell', content: [
    paragraph(citation('included,missing'), reference('eq:excluded'), { type: 'inlineMath', attrs: { latex: 'x' } }),
  ] }] }] }
  const image = { type: 'imageBlock', attrs: { src: 'data:image/png;base64,iVBORw0KGgo=', alt: 'Sơ đồ' } }
  const methods = createTask('Phương pháp', document(paragraph(reference('eq:included')), table, image))
  const results = createTask('Kết quả', document(equation('eq:included')))
  results.settings.bibliography = '@article{included, title={Included}}'
  const excluded = { ...createTask('Phụ lục', document(equation('eq:excluded'))), includeInCompilation: false }
  const sourceOnly = { ...createTask('Mã riêng', document(paragraph(citation('ignored')))), sourceEdited: true }
  const project = createProject('Luận văn', methods)
  project.tasks.push(results, excluded, sourceOnly)

  const report = reviewProject(project)
  assert.deepEqual(await createProjectReviewSnapshot(project).then(reviewProject), report)
  assert.deepEqual(report.stats.map(({ math, tables, images, skipped }) => [math, tables, images, skipped]), [
    [1, 1, 1, undefined], [1, 0, 0, undefined], [0, 0, 0, 'Ngoài bản tổng hợp'], [0, 0, 0, 'Mã LaTeX riêng'],
  ])
  assert.deepEqual(report.issues.filter(issue => issue.block !== undefined).map(({ id, block, message }) => [id, block, message]), [
    [methods.id, 1, 'Bảng thiếu chú thích'],
    [methods.id, 1, 'Thiếu nguồn trích dẫn missing'],
    [methods.id, 2, 'Hình thiếu chú thích'],
    [methods.id, 1, 'Thiếu nhãn eq:excluded'],
  ])
})

test('thesis review caps displayed diagnostics and recomputes locations after a block is inserted', () => {
  const task = createTask('Chương', document(...Array.from({ length: 310 }, () => paragraph(citation('missing')))))
  const project = createProject('Luận văn', task)
  const original = reviewProject(project)
  const latest = reviewProject({
    ...project,
    tasks: [{ ...task, document: document(paragraph(), ...task.document.content) }],
  })

  assert.equal(original.issueCount, 310)
  assert.equal(latest.issueCount, 310)
  assert.deepEqual(original.issues.map(issue => issue.block), Array.from({ length: 300 }, (_, index) => index))
  assert.deepEqual(latest.issues.map(issue => issue.block), Array.from({ length: 300 }, (_, index) => index + 1))
})

test('PDF overflow messages keep source lines and cap warning count', () => {
  assert.equal(layoutReport('math:h:1..2:8,invalid:v:2:9,box:h:3:12345678'), '')
  const report = layoutReport([
    'table:h:12.5:17', 'image:v:8:0', 'math:h:2:23', ...Array(62).fill('box:v:4:24'),
  ].join(','))
  const lines = report.split('\n')
  assert.equal(lines.length, 66)
  assert.equal(lines[0], 'Kiểm tra bố cục PDF · 64+ cảnh báo')
  assert.equal(lines[1], 'Bảng · dòng LaTeX 17 · vượt chiều ngang 12,5 pt')
  assert.equal(lines[2], 'Hình ảnh · vượt chiều cao 8 pt')
  assert.equal(lines[3], 'Công thức · dòng LaTeX 23 · vượt chiều ngang 2 pt')
})
