import assert from 'node:assert/strict'
import test from 'node:test'
import { diffLines, documentPlainText, findTaskInBackup } from '../../../src/services/workspace/VersionDiff.js'

const text = value => ({ type: 'text', text: value })
const paragraph = (...content) => ({ type: 'paragraph', content })

const diffStats = diff => ({ added: diff.filter(line => line.type === 'add').length, removed: diff.filter(line => line.type === 'del').length })
const apply = (oldText, diff) => {
  const rebuiltOld = diff.filter(line => line.type !== 'add').map(line => line.text)
  const rebuiltNew = diff.filter(line => line.type !== 'del').map(line => line.text)
  return { rebuiltOld, rebuiltNew }
}

test('documentPlainText flattens headings, lists, math and tables', () => {
  const document = { type: 'doc', content: [
    { type: 'heading', attrs: { level: 2 }, content: [text('Đạo hàm')] },
    paragraph(text('Cho '), { type: 'inlineMath', attrs: { latex: 'f(x)=x^2' } }, text(' thì'), { type: 'hardBreak' }, text('dòng hai')),
    { type: 'blockMath', attrs: { latex: String.raw`\int_0^1 x\,dx` } },
    { type: 'bulletList', content: [{ type: 'listItem', content: [paragraph(text('Một'))] }, { type: 'listItem', content: [paragraph(text('Hai'))] }] },
    { type: 'orderedList', attrs: { start: 3 }, content: [{ type: 'listItem', content: [paragraph(text('Ba'))] }] },
    { type: 'table', content: [{ type: 'tableRow', content: [{ type: 'tableCell', content: [paragraph(text('a'))] }, { type: 'tableCell', content: [paragraph(text('b'))] }] }] },
    paragraph(),
  ] }
  assert.equal(documentPlainText(document), [
    '## Đạo hàm', 'Cho $f(x)=x^2$ thì', 'dòng hai', String.raw`$$\int_0^1 x\,dx$$`, '- Một', '- Hai', '3. Ba', 'a | b',
  ].join('\n'))
})

test('documentPlainText handles empty and invalid input', () => {
  assert.equal(documentPlainText(null), '')
  assert.equal(documentPlainText({ type: 'doc', content: [] }), '')
  assert.equal(documentPlainText({ type: 'doc', content: [paragraph()] }), '')
})

test('diffLines finds Vietnamese insertions, deletions and edits', () => {
  const before = 'Mở đầu\nĐạo hàm là giới hạn\nKết luận cũ\nCuối'
  const after = 'Mở đầu\nĐạo hàm là giới hạn\nVí dụ mới: $x^2$\nKết luận mới\nCuối'
  const diff = diffLines(before, after)
  assert.deepEqual(diff, [
    { type: 'same', text: 'Mở đầu' },
    { type: 'same', text: 'Đạo hàm là giới hạn' },
    { type: 'del', text: 'Kết luận cũ' },
    { type: 'add', text: 'Ví dụ mới: $x^2$' },
    { type: 'add', text: 'Kết luận mới' },
    { type: 'same', text: 'Cuối' },
  ])
  assert.deepEqual(diffStats(diff), { added: 2, removed: 1 })
  const { rebuiltOld, rebuiltNew } = apply(before, diff)
  assert.deepEqual(rebuiltOld, before.split('\n'))
  assert.deepEqual(rebuiltNew, after.split('\n'))
})

test('diffLines with empty documents', () => {
  assert.deepEqual(diffLines('', ''), [])
  assert.deepEqual(diffLines('', 'a\nb'), [{ type: 'add', text: 'a' }, { type: 'add', text: 'b' }])
  assert.deepEqual(diffLines('a', ''), [{ type: 'del', text: 'a' }])
  assert.deepEqual(diffLines('x\ny', 'x\ny'), [{ type: 'same', text: 'x' }, { type: 'same', text: 'y' }])
})

test('diffLines is minimal on interleaved edits and round-trips', () => {
  const a = 'a b c d e f g h'.split(' ').join('\n')
  const b = 'a x c d y f h z'.split(' ').join('\n')
  const diff = diffLines(a, b)
  const stats = diffStats(diff)
  assert.deepEqual(stats, { added: 3, removed: 3 })
  const { rebuiltOld, rebuiltNew } = apply(a, diff)
  assert.equal(rebuiltOld.join('\n'), a)
  assert.equal(rebuiltNew.join('\n'), b)
})

test('diffLines stays fast on 5k-line documents', () => {
  const lines = Array.from({ length: 5000 }, (_, index) => `Dòng số ${index} có nội dung tiếng Việt`)
  const changed = lines.map((line, index) => index % 50 === 0 ? `${line} (đã sửa)` : line)
  changed.splice(2500, 0, 'Đoạn chèn giữa')
  let started = performance.now()
  const diff = diffLines(lines.join('\n'), changed.join('\n'))
  assert.ok(performance.now() - started < 5000, 'scattered edits diff quickly')
  assert.deepEqual(diffStats(diff), { added: 101, removed: 100 })
  const { rebuiltOld, rebuiltNew } = apply('', diff)
  assert.deepEqual(rebuiltOld, lines)
  assert.deepEqual(rebuiltNew, changed)

  const unrelated = Array.from({ length: 5000 }, (_, index) => `Khác hoàn toàn ${index}`)
  started = performance.now()
  const coarse = diffLines(lines.join('\n'), unrelated.join('\n'))
  assert.ok(performance.now() - started < 5000, 'completely different text falls back quickly')
  assert.equal(coarse.truncated, true)
  assert.deepEqual(diffStats(coarse), { added: 5000, removed: 5000 })
})

test('findTaskInBackup prefers id, then the newest same title', () => {
  const backup = { version: 1, projects: [
    { id: 'p1', name: 'A', tasks: [{ id: 't1', title: 'Luận văn', updatedAt: 1 }, { id: 't2', title: 'Ghi chú', updatedAt: 5 }] },
    { id: 'p2', name: 'B', tasks: [{ id: 't3', title: '  luận văn ', updatedAt: 9 }] },
  ] }
  const byId = findTaskInBackup(backup, 't2', 'Khác')
  assert.equal(byId.task.id, 't2')
  assert.equal(byId.match, 'id')
  assert.equal(byId.project.id, 'p1')
  const byTitle = findTaskInBackup(backup, 'missing', 'Luận Văn')
  assert.equal(byTitle.task.id, 't3')
  assert.equal(byTitle.match, 'title')
  assert.equal(findTaskInBackup(backup, 'missing', 'Không có'), null)
  assert.equal(findTaskInBackup(backup, '', ''), null)
  assert.equal(findTaskInBackup(null, 't1', 'Luận văn'), null)
})

test('findTaskInBackup reads legacy single-document snapshots by title', () => {
  const legacy = { version: 1, title: 'Bài cũ', document: { type: 'doc', content: [paragraph(text('x'))] } }
  assert.equal(findTaskInBackup(legacy, 't1', 'Bài cũ').task.document, legacy.document)
  assert.equal(findTaskInBackup(legacy, 't1', 'Bài khác'), null)
})

test('version names are local, normalized and pruned with expired snapshots', async () => {
  const { saveVersionLabel, readVersionLabels, versionLabel } = await import('../../../src/services/workspace/VersionLabels.js')
  const data = new Map()
  const storage = { setItem: (id, s) => data.set(id, s), getItem: id => data.get(id), removeItem: id => data.delete(id) }
  const backups = [{ id: 'one' }, { id: 'two' }]
  saveVersionLabel(storage, backups, 'one', '  Trước   khi gửi   ')
  assert.deepEqual(readVersionLabels(storage, backups), { one: 'Trước khi gửi' })
  assert.equal(versionLabel('a'.repeat(90)).length, 80)
  assert.throws(() => saveVersionLabel(storage, backups, 'gone', 'Đã hết hạn'))
  saveVersionLabel(storage, backups.slice(1), 'two', 'Bản sau')
  assert.deepEqual(readVersionLabels(storage, backups), { two: 'Bản sau' })
  saveVersionLabel(storage, backups, 'two', '')
  assert.equal(data.size, 0)
})
