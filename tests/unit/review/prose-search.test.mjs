import assert from 'node:assert/strict'
import test from 'node:test'
import { Schema } from '@tiptap/pm/model'
import { createProject, createTask } from '../../../src/services/workspace/WorkspaceData.js'
import { planReplacement } from '../../../src/services/review/ProjectReview.js'
import { locateProse } from '../../../src/services/review/ProseSearch.js'

test('ignoring Vietnamese accents is explicit, case-aware and never rewrites a regex', () => {
  const text = 'ĐÁ. đá. da. dạ! đá.'.normalize('NFD')
  const project = createProject('p', createTask('a', { type:'doc', content:[
    { type:'paragraph', content:[{ type:'text', text }] },
  ] }))
  const options = { ignoreAccents: true }
  const search = (query, matchCase, regex) => planReplacement(project,query,'x',matchCase,'',regex,'all',options)
  assert.equal(planReplacement(project,'da.','x').count, 1)
  assert.equal(search('da.', false, true).count, 2)
  assert.equal(search('da', false, true).count, 2)
  assert.equal(search('DA.', true).count, 1)
  assert.equal(search('đá.'.normalize('NFD'), true).count, 3)
  const plan = search('da.')
  assert.equal(plan.count, 4)
  assert.equal(plan.project.tasks[0].document.content[0].content[0].text, 'x x x dạ! x'.normalize('NFD'))
  assert.equal(plan.rows.at(-1).offset, text.lastIndexOf('đ'))
})

test('project replacement keeps original offsets and starting marks across formatted Vietnamese runs', () => {
  const document = { type: 'doc', content: [
    { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'Trường đại học' }] },
    { type: 'paragraph', content: [
      { type: 'text', text: 'Đến tr', marks: [{ type: 'bold' }] },
      { type: 'text', text: 'ường'.normalize('NFD') + ' thôi.', marks: [{ type: 'italic' }] },
    ] },
  ] }
  const project = createProject('Từ điển', createTask('Chương', document))

  const plan = planReplacement(project, 'truong', 'đại học', false, '', false, 'body', { ignoreAccents: true })
  assert.equal(plan.count, 1)
  assert.equal(plan.rows[0].match.normalize('NFC'), 'trường')
  assert.equal(plan.rows[0].kind, 'body')

  const edited = plan.project.tasks[0].document.content[1].content
  assert.deepEqual(edited, [
    { type: 'text', text: 'Đến đại học', marks: [{ type: 'bold' }] },
    { type: 'text', text: ' thôi.', marks: [{ type: 'italic' }] },
  ])

  const schema = new Schema({
    nodes: {
      doc: { content: 'block+' },
      heading: { group: 'block', content: 'inline*', attrs: { level: { default: 1 } } },
      paragraph: { group: 'block', content: 'inline*' },
      text: { group: 'inline' },
    },
    marks: { bold: {}, italic: {} },
  })
  const originalDoc = schema.nodeFromJSON(document)
  const location = locateProse(originalDoc, plan.rows[0])
  assert.ok(location)
  assert.equal(originalDoc.textBetween(location.from, location.to, '', '\uFFFC').normalize('NFC'), 'trường')
})
