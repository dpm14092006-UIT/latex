import assert from 'node:assert/strict'
import test from 'node:test'
import { menuCommands } from '../../../src/services/editing/MenuCommands.js'

test('the palette lists nested menu entries but not the ones that ask first', () => {
  const menus = [{ label: 'Chèn', items: [
    { label: 'Công thức', run: () => {} }, 'separator',
    { label: 'Bảng', items: [{ label: '3 × 3', run: () => {} }] },
    { label: 'Xóa', confirm: 'Xóa?', run: () => {} },
  ] }]
  const commands = menuCommands(menus, 'icon')
  assert.deepEqual(commands.map(command => command.label), ['Công thức · Chèn', '3 × 3 · Chèn · Bảng'])
  assert.equal(commands[0].run, menus[0].items[0].run)
})

test('an action the palette already offers is listed once', () => {
  const importWord = () => {}
  const menus = [
    { label: 'Tệp', items: [
      { label: 'Mới', items: [{ label: 'Nhập Word', run: importWord }] },
      { label: 'Nhập', items: [{ label: 'Nhập Word', run: importWord }] },
      { label: 'Thiết lập trang…', command: 'page-settings', run: () => {} },
    ] },
    { label: 'Định dạng', items: [
      { label: 'Mẫu tài liệu…', command: 'templates', run: () => {} },
      { label: 'Thiết lập trang…', command: 'page-settings', run: () => {} },
    ] },
  ]
  const commands = menuCommands(menus, 'icon', [{ id: 'templates', label: 'Mẫu tài liệu' }])
  assert.deepEqual(commands.map(command => command.label), ['Nhập Word · Tệp · Mới', 'Thiết lập trang… · Tệp'])
})
