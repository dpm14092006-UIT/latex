import test from 'node:test'
import assert from 'node:assert/strict'
import { headingNumbers } from '../../../src/editor/HeadingNumbers.js'

const heading = (level, text) => ({ level, text })

test('headings are numbered like the printed document', () => {
  assert.deepEqual(headingNumbers([heading(1, 'Mở đầu'), heading(2, 'Bối cảnh'), heading(2, 'Mục tiêu'), heading(3, 'Chi tiết'), heading(1, 'Kết quả'), heading(2, 'Bảng'), heading(1, 'Tài liệu tham khảo')]),
    ['1', '1.1', '1.2', '1.2.1', '2', '2.1', ''])
})

test('a number typed by the author is kept and counting goes on from it', () => {
  assert.deepEqual(headingNumbers([heading(1, '3 Phương pháp'), heading(2, 'Dữ liệu'), heading(2, '3.4 Mô hình'), heading(2, 'Kết quả'), heading(1, 'Kết luận')]),
    ['', '3.1', '', '3.5', '4'])
})

test('IEEE papers use Roman numerals and letters', () => {
  assert.deepEqual(headingNumbers([heading(1, 'Introduction'), heading(1, 'Method'), heading(2, 'Data'), heading(2, 'Model'), heading(3, 'Loss')], true), ['I', 'II', 'A', 'B', '1'])
})
