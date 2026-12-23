import assert from 'node:assert/strict'
import test from 'node:test'
import { headingLabel } from '../../../src/editor/CurrentBlock.js'

test('a heading suggests a label made from its own text', () => {
  assert.equal(headingLabel('Giới thiệu'), 'sec:gioi-thieu')
  assert.equal(headingLabel('  Đánh giá: sai số (2024) '), 'sec:danh-gia-sai-so-2024')
  assert.equal(headingLabel('…'), 'sec:ten-muc')
  const long = headingLabel('Phương pháp ước lượng sai số chuẩn của trung bình mẫu trong thí nghiệm lặp')
  assert.ok(long.length <= 44 && !long.endsWith('-'), long)
})
