// Row, column and delete commands: [editor command, label, destructive].
export const TABLE_MENU = [
  ['toggleHeaderRow', 'Hàng tiêu đề'], 'separator',
  ['addRowBefore', 'Thêm hàng phía trên'], ['addRowAfter', 'Thêm hàng phía dưới'], ['addColumnBefore', 'Thêm cột bên trái'], ['addColumnAfter', 'Thêm cột bên phải'], 'separator',
  ['mergeCells', 'Gộp ô'], ['splitCell', 'Tách ô'], 'separator',
  ['deleteRow', 'Xóa hàng'], ['deleteColumn', 'Xóa cột'], ['deleteTable', 'Xóa bảng', true],
]
