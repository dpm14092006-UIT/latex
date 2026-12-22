import assert from 'node:assert/strict'
import test from 'node:test'
import { documentSections, planParagraphRestore, planSectionRestore } from '../../../src/services/workspace/PartialRestore.js'

const heading = (text, level = 1) => ({ type: 'heading', attrs: { level }, content: [{ type: 'text', text }] })
const paragraph = text => ({ type: 'paragraph', content: [{ type: 'text', text }] })
const document = (...content) => ({ type: 'doc', content })
const section = (sections, title) => sections.find(item => item.title === title)

test('sections follow heading boundaries and keep nested sections inside their parent', () => {
  const doc = document(paragraph('Mở đầu'), heading('Chương I'), paragraph('A'), heading('Phần 1', 2), paragraph('B'), heading('Chương II'), paragraph('C'))
  const sections = documentSections(doc)
  assert.deepEqual(sections.map(item => [item.title, item.start, item.end]), [
    ['Phần đầu tài liệu', 0, 1], ['Chương I', 1, 5], ['Phần 1', 3, 5], ['Chương II', 5, 7],
  ])
  assert.deepEqual(section(sections, 'Chương I').paragraphIndexes, [2])
  assert.deepEqual(section(sections, 'Phần 1').paragraphIndexes, [4])
})

test('chapter restore previews replacement while preserving the current document and later chapters', () => {
  const current = document(heading('Chương I'), paragraph('Bản đang có'), heading('Chương II'), paragraph('Giữ lại'))
  const historical = document(heading('Chương I'), paragraph('Bản cũ'), heading('Chương II'), paragraph('Cũng cũ'))
  const choice = section(documentSections(historical), 'Chương I')
  const plan = planSectionRestore(current, historical, choice.key)
  assert.equal(plan.changed, true)
  assert.equal(plan.kind, 'section')
  assert.deepEqual(plan.sourceNodes, [heading('Chương I'), paragraph('Bản cũ')])
  assert.equal(plan.document.content[1].content[0].text, 'Bản cũ')
  assert.equal(plan.document.content[3].content[0].text, 'Giữ lại')
  assert.equal(current.content[1].content[0].text, 'Bản đang có')
})

test('chapter restore inserts a missing chapter between matching historical neighbors', () => {
  const current = document(heading('Chương I'), paragraph('Một'), heading('Chương III'), paragraph('Ba'))
  const historical = document(heading('Chương I'), paragraph('Một'), heading('Chương II'), paragraph('Hai'), heading('Chương III'), paragraph('Ba'))
  const choice = section(documentSections(historical), 'Chương II')
  const plan = planSectionRestore(current, historical, choice.key)
  assert.equal(plan.inserted, true)
  assert.deepEqual(plan.document.content.map(node => node.type === 'heading' ? node.content[0].text : node.content[0].text), ['Chương I', 'Một', 'Chương II', 'Hai', 'Chương III', 'Ba'])
})

test('paragraph restore replaces the same paragraph slot only inside the selected section', () => {
  const current = document(heading('Chương I'), paragraph('Mới'), heading('Phần 1', 2), paragraph('Phần con'), heading('Chương II'), paragraph('Không đổi'))
  const historical = document(heading('Chương I'), paragraph('Cũ'), heading('Phần 1', 2), paragraph('Đoạn con cũ'), heading('Chương II'), paragraph('Cũ khác'))
  const choice = section(documentSections(historical), 'Chương I')
  const plan = planParagraphRestore(current, historical, choice.key, 0)
  assert.equal(plan.kind, 'paragraph')
  assert.equal(plan.document.content[1].content[0].text, 'Cũ')
  assert.equal(plan.document.content[3].content[0].text, 'Phần con')
  assert.equal(plan.document.content[5].content[0].text, 'Không đổi')
  assert.equal(current.content[1].content[0].text, 'Mới')
})

test('paragraph restore can insert a missing historical paragraph into a matching section', () => {
  const current = document(heading('Mục'), paragraph('Một'))
  const historical = document(heading('Mục'), paragraph('Một'), paragraph('Hai'))
  const choice = section(documentSections(historical), 'Mục')
  const plan = planParagraphRestore(current, historical, choice.key, 1)
  assert.equal(plan.inserted, true)
  assert.deepEqual(plan.document.content.map(node => node.content[0].text), ['Mục', 'Một', 'Hai'])
})

test('a deleted paragraph is inserted back without overwriting its neighbours', () => {
  const texts = document => document.content.map(node => node.content[0].text)
  const historical = document(heading('Mục'), paragraph('Một'), paragraph('Hai'), paragraph('Ba'))
  const key = section(documentSections(historical), 'Mục').key
  const withoutFirst = document(heading('Mục'), paragraph('Hai'), paragraph('Ba'))
  const first = planParagraphRestore(withoutFirst, historical, key, 0)
  assert.equal(first.inserted, true)
  assert.deepEqual(texts(first.document), ['Mục', 'Một', 'Hai', 'Ba'])
  assert.equal(planParagraphRestore(withoutFirst, historical, key, 1).changed, false)
  const withoutMiddle = planParagraphRestore(document(heading('Mục'), paragraph('Một'), paragraph('Ba')), historical, key, 1)
  assert.deepEqual(texts(withoutMiddle.document), ['Mục', 'Một', 'Hai', 'Ba'])
})

test('an edited paragraph is found again after new paragraphs shift its position', () => {
  const historical = document(heading('Mục'), paragraph('Mẫu gồm ba mươi sinh viên năm nhất'), paragraph('Kết'))
  const current = document(heading('Mục'), paragraph('Đoạn thêm mới'), paragraph('Mẫu gồm bốn mươi sinh viên năm nhất'), paragraph('Kết'))
  const plan = planParagraphRestore(current, historical, section(documentSections(historical), 'Mục').key, 0)
  assert.equal(plan.inserted, false)
  assert.deepEqual(plan.document.content.map(node => node.content[0].text), ['Mục', 'Đoạn thêm mới', 'Mẫu gồm ba mươi sinh viên năm nhất', 'Kết'])
})

test('inserting a parent paragraph keeps it before nested sections', () => {
  const current = document(heading('Chương I'), heading('Phần 1', 2), paragraph('Nội dung con'))
  const historical = document(heading('Chương I'), paragraph('Nội dung chương'), heading('Phần 1', 2), paragraph('Nội dung con cũ'))
  const choice = section(documentSections(historical), 'Chương I')
  const plan = planParagraphRestore(current, historical, choice.key, 0)

  assert.deepEqual(plan.document.content.map(node => node.content[0].text), ['Chương I', 'Nội dung chương', 'Phần 1', 'Nội dung con'])
})

test('a section whose chapter no longer exists is refused instead of landing in another chapter', () => {
  const current = document(
    heading('Chương A mới'), heading('Phương pháp', 2), paragraph('Giữ chương A'),
    heading('Chương B'), heading('Phương pháp', 2), paragraph('Giữ chương B'),
  )
  const historical = document(heading('Chương A cũ'), heading('Phương pháp', 2), paragraph('Bản cũ chương A'))
  const sections = documentSections(historical)
  assert.throws(() => planSectionRestore(current, historical, section(sections, 'Phương pháp').key), /khôi phục cả chương trước/u)
  const chapter = planSectionRestore(current, historical, section(sections, 'Chương A cũ').key)
  assert.equal(chapter.inserted, true)
  assert.deepEqual(chapter.document.content.slice(0, 6), current.content)
})

test('documents without headings expose a restorable opening section and reject missing choices', () => {
  const current = document(paragraph('Mới'))
  const historical = document(paragraph('Cũ'))
  const root = documentSections(historical)[0]
  assert.equal(root.key, 'root')
  assert.equal(planParagraphRestore(current, historical, 'root', 0).document.content[0].content[0].text, 'Cũ')
  assert.throws(() => planSectionRestore(current, historical, 'unknown'), /Không tìm thấy/u)
  assert.throws(() => planParagraphRestore(current, historical, 'root', 4), /Không tìm thấy/u)
})
