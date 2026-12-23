import assert from 'node:assert/strict'
import test from 'node:test'
import { menuCommands, paletteGroups } from '../../../src/services/editing/MenuCommands.js'

const names = commands => commands.map(command => command.label)

test('the palette lists nested menu entries but not the ones that ask first', () => {
  const menus = [{ label: 'Chèn', items: [
    { label: 'Công thức', run: () => {} }, 'separator',
    { label: 'Bảng', items: [{ label: '3 × 3', run: () => {} }] },
    { label: 'Xóa', confirm: 'Xóa?', run: () => {} },
    { label: 'Chuyển sang Viết để dùng', menuOnly: true, run: () => {} },
  ] }]
  const commands = menuCommands(menus, 'icon')
  assert.deepEqual(commands.map(({ label, detail }) => [label, detail]), [['Công thức', 'Chèn'], ['3 × 3', 'Chèn › Bảng']])
  assert.equal(commands[0].run, menus[0].items[0].run)
})

test('an action in two menus is listed once', () => {
  const importWord = () => {}
  const menus = [
    { label: 'Tệp', items: [
      { label: 'Mới', items: [{ label: 'Nhập Word', run: importWord }] },
      { label: 'Nhập', items: [{ label: 'Nhập Word', run: importWord }] },
      { label: 'Thiết lập trang…', command: 'page-settings', run: () => {} },
    ] },
    { label: 'Định dạng', items: [{ label: 'Thiết lập trang…', command: 'page-settings', run: () => {} }] },
  ]
  assert.deepEqual(names(menuCommands(menus, 'icon')), ['Nhập Word', 'Thiết lập trang…'])
})

test('a menu entry can carry its own palette name, and names the user typed are not counted', () => {
  const [pdf, folder] = menuCommands([{ label: 'Tệp', items: [
    { label: 'PDF (.pdf)', commandLabel: 'Xuất PDF', run: () => {} }, { label: 'Lịch sử', userNamed: true, run: () => {} },
  ] }], 'icon')
  assert.deepEqual([pdf.label, pdf.name], ['Xuất PDF', 'PDF (.pdf)'])
  assert.equal(folder.name, null)
})

const documents = Array.from({ length: 7 }, (_, index) => ({ id: `open-${index}`, label: `Chương ${index}`, detail: 'Luận văn', document: true, updatedAt: index }))
const actions = [
  { id: 'export', label: 'Xuất PDF', detail: 'Tệp › Tải xuống' }, { id: 'formula', label: 'Chèn công thức', detail: 'Chèn', disabled: true },
  { id: 'notes', label: 'Bình luận và việc cần làm', detail: 'Công cụ', keywords: 'TODO ghi chú' }, { id: 'table', label: '3 hàng × 3 cột', detail: 'Chèn › Bảng' },
]

test('an empty query offers the latest documents and the usual commands that can run', () => {
  const [recent, usual] = paletteGroups([...documents, ...actions], '')
  assert.deepEqual(names(recent.items), ['Chương 6', 'Chương 5', 'Chương 4', 'Chương 3', 'Chương 2'])
  assert.deepEqual(names(usual.items), ['Xuất PDF'])
})

test('a query ignores diacritics, matches menu paths and keywords, and puts the best group first', () => {
  const find = query => paletteGroups([...documents, ...actions], query).map(group => [group.label, names(group.items)])
  assert.deepEqual(find('xuat pdf'), [['Lệnh', ['Xuất PDF']]])
  assert.deepEqual(find('todo'), [['Lệnh', ['Bình luận và việc cần làm']]])
  assert.deepEqual(find('chen'), [['Lệnh', ['3 hàng × 3 cột', 'Chèn công thức']]], 'a disabled command comes last')
  assert.deepEqual(find('chuong 3')[0], ['Tài liệu', ['Chương 3']])
  assert.deepEqual(find('không có gì'), [])
})
