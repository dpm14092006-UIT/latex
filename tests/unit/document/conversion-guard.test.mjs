import assert from 'node:assert/strict'
import test from 'node:test'
import { checkWordExport, matchingConversion } from '../../../src/services/document/ConversionGuard.js'

test('a conversion belongs to one task, source, document and set of assets', () => {
  const doc = {}, assets = [], status = { kind: 'ready' }
  const last = { taskId: 'a', sourceDraft: 'x', doc, assets, status }
  assert.equal(matchingConversion(last, 'a', 'x', doc, assets), status)
  for (const args of [['b', 'x', doc, assets], ['a', 'y', doc, assets], ['a', 'x', {}, assets], ['a', 'x', doc, []]]) {
    assert.equal(matchingConversion(last, ...args), null)
  }
})

test('Word cannot export a stale draft, a blank custom source or an invalid summary', () => {
  assert.throws(() => checkWordExport({ source: null, errors: ['Tab lỗi'] }), /Tab lỗi/)
  assert.throws(() => checkWordExport({ source: '  ' }), /trống/)
  for (const kind of ['ready', 'idle', 'pending']) {
    assert.throws(() => checkWordExport({ source: 'x', status: { kind } }), /Đang cập nhật/)
  }
  assert.throws(() => checkWordExport({ source: 'x', status: { kind: 'error', text: 'Lỗi nhập' } }), /Lỗi nhập/)
})

test('normal Word exports proceed, lossy conversion needs confirmation', () => {
  assert.equal(checkWordExport({ source: null }), '')
  assert.equal(checkWordExport({ source: 'x', conversion: { kind: 'ready' } }), '')
  assert.match(checkWordExport({ source: 'x', conversion: { kind: 'warning', text: 'Thiếu ảnh' } }), /Thiếu ảnh/)
})
