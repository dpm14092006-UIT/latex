import assert from 'node:assert/strict'
import test from 'node:test'
import { CURRENT_VERSION, comparisonItems, compareVersions, documentHistory, documentVersion, splitMath } from '../../../src/services/workspace/DocumentHistory.js'

const text = value => ({ type: 'text', text: value })
const math = latex => ({ type: 'inlineMath', attrs: { latex } })
const paragraph = (...content) => ({ type: 'paragraph', content: content.map(item => typeof item === 'string' ? text(item) : item) })
const heading = (value, level = 1) => ({ type: 'heading', attrs: { level }, content: [text(value)] })
const version = (content, extra) => documentVersion({ title: 'Bài', updatedAt: 1, document: { type: 'doc', content }, ...extra })
const saved = (id, createdAt, value, extra) => ({ id, createdAt, match: 'id', version: value, ...extra })

test('an edited paragraph is one row with the changed words, counted in words', () => {
  const older = version([heading('Kết quả'), paragraph('Tỷ lệ đạt 42% ở nhóm một và ổn định.')])
  const newer = version([heading('Kết quả'), paragraph('Tỷ lệ đạt 47% ở nhóm một và rất ổn định.')])
  const { rows, added, removed, groups } = compareVersions(older, newer)
  assert.deepEqual(rows.map(row => row.type), ['same', 'change'])
  assert.deepEqual(rows[1].parts.filter(part => part.type !== 'same'), [{ type: 'del', text: '42' }, { type: 'add', text: '47' }, { type: 'add', text: ' rất' }])
  assert.deepEqual([added, removed], [2, 1])
  assert.deepEqual(groups.map(group => [group.title, group.changed]), [['Kết quả', 1]])
  assert.equal(rows[1].parts.filter(part => part.type !== 'add').map(part => part.text).join(''), 'Tỷ lệ đạt 42% ở nhóm một và ổn định.')
})

test('unrelated paragraphs stay a removal and an addition; a moved neighbour does not pair with them', () => {
  const older = version([paragraph('Một hai ba bốn'), paragraph('Chung')])
  const newer = version([paragraph('Hoàn toàn khác hẳn nội dung'), paragraph('Một hai ba năm'), paragraph('Chung')])
  assert.deepEqual(compareVersions(older, newer).rows.map(row => row.type), ['add', 'change', 'same'])
})

test('changes are grouped by section, also when the heading was renamed or removed', () => {
  const older = version([paragraph('Mở'), heading('Phương pháp cũ'), paragraph('A b c'), heading('Bỏ đi'), paragraph('X y z'), heading('Kết luận'), paragraph('Hết')])
  const newer = version([paragraph('Mở'), heading('Phương pháp mới'), paragraph('A b d'), heading('Kết luận'), paragraph('Hết'), paragraph('Thêm nữa')])
  const { groups, marks } = compareVersions(older, newer)
  assert.deepEqual(groups.map(group => [group.title, group.changed, group.olderBlock]), [['', 0, -1], ['Phương pháp mới', 2, 1], ['Bỏ đi', 2, 3], ['Kết luận', 1, 5]])
  assert.ok(marks.every(mark => mark.at >= 0 && mark.at + mark.size <= 1.000001))
})

test('a formula is one token and prices are not formulas', () => {
  const older = version([paragraph('Từ $5 đến ', math('x^2'), ' đồng')]), newer = version([paragraph('Từ $5 đến ', math('x^3'), ' đồng')])
  const comparison = compareVersions(older, newer)
  assert.deepEqual(comparison.rows[0].parts.filter(part => part.type !== 'same').map(part => part.text), ['$x^2$', '$x^3$'])
  assert.deepEqual([comparison.added, comparison.removed], [1, 1])
  assert.deepEqual(splitMath('Từ $5 đến $x^2$', older.maths), [{ text: 'Từ $5 đến ' }, { text: '$x^2$', latex: 'x^2' }])
})

test('the source view groups by LaTeX section', () => {
  const older = version([], { sourceEdited: true, sourceDraft: '\\section{Một}\nabc\n\\section{Hai}\nxyz' })
  const newer = version([], { sourceEdited: true, sourceDraft: '\\section{Một}\nabc\n\\section{Hai}\nxyz mới' })
  const { groups, added } = compareVersions(older, newer, 'source')
  assert.deepEqual(groups.filter(group => group.changed).map(group => group.title), ['Hai'])
  assert.equal(added, 1)
  assert.equal(compareVersions(older, newer).note, 'Chỉ đổi mã LaTeX')
})

test('changes that leave the words alone are named', () => {
  const plain = version([paragraph('Chữ')]), bold = version([{ type: 'paragraph', content: [{ ...text('Chữ'), marks: [{ type: 'bold' }] }] }])
  assert.equal(compareVersions(plain, bold).note, 'Đổi định dạng hoặc hình, chữ giữ nguyên')
  assert.equal(compareVersions(plain, version([paragraph('Chữ')], { title: 'Khác' })).note, 'Đổi tên tài liệu')
})

test('the timeline keeps real edits, marked backups and the time of the edit', () => {
  const one = [paragraph('Một')], two = [paragraph('Một'), paragraph('Hai')]
  const list = [
    saved('d', 400, version(two)), saved('c', 300, version(two, { updatedAt: 250 })),
    saved('b', 200, version(one)), saved('a', 100, version(one, { updatedAt: 90 })), { id: 'z', createdAt: 50, version: null, missing: true },
  ]
  const history = documentHistory(version(two), list)
  assert.deepEqual(history.map(entry => [entry.id, entry.time, entry.previous?.id]), [[CURRENT_VERSION, null, 'd'], ['c', 250, 'b'], ['a', 90, undefined]])
  assert.equal(history.at(-1).created, true)
  assert.deepEqual(documentHistory(version(two), list, { labels: { b: 'Mốc' } }).map(entry => entry.id), [CURRENT_VERSION, 'c', 'b', 'a'])
  // While older backups are being read, the oldest one has nothing to compare with yet.
  assert.deepEqual(documentHistory(version(two), list.slice(0, 3), { complete: false }).map(entry => entry.id), [CURRENT_VERSION, 'c'])
})

test('a document that only shares the title joins the history when nothing matches by id', () => {
  const value = version([paragraph('Khác')])
  const same = { ...saved('b', 20, value), match: 'title' }
  assert.equal(documentHistory(version([]), [same]).length, 2)
  assert.deepEqual(documentHistory(version([]), [saved('c', 30, version([paragraph('Đúng')])), same]).map(entry => entry.id), [CURRENT_VERSION, 'c'])
})

test('unchanged stretches fold and open one at a time', () => {
  const body = Array.from({ length: 8 }, (_, index) => paragraph(`Đoạn giữ nguyên ${index}`))
  const comparison = compareVersions(version([heading('Đầu'), ...body, heading('Cuối'), paragraph('cũ')]), version([heading('Đầu'), ...body, heading('Cuối'), paragraph('mới')]))
  const items = comparisonItems(comparison)
  assert.deepEqual(items.map(item => item.type), ['fold', 'group', 'del', 'add'])
  assert.equal(items[0].count, 9)
  const opened = comparisonItems(comparison, { unfolded: new Set([items[0].from]) })
  assert.deepEqual(opened.map(item => item.type), ['group', ...Array(8).fill('same'), 'group', 'del', 'add'])
  assert.equal(comparisonItems(comparison, { whole: true }).length, comparison.rows.length)
})

test('a 5k-paragraph document compares quickly', () => {
  const body = Array.from({ length: 5000 }, (_, index) => paragraph(`Đoạn số ${index} có nội dung tiếng Việt khá bình thường`))
  const changed = body.map((node, index) => index % 50 ? node : paragraph(`Đoạn số ${index} có nội dung tiếng Việt đã sửa`))
  const started = performance.now()
  const comparison = compareVersions(version(body), version(changed))
  assert.ok(performance.now() - started < 1500)
  assert.equal(comparison.rows.filter(row => row.type === 'change').length, 100)
})
