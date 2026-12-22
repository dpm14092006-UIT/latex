import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { KEYBOARD_SHORTCUTS } from '../../../src/services/editing/KeyboardShortcuts.js'
import { USAGE_FEATURES, featureForName, featureForShortcut } from '../../../src/services/usage/UsageCatalog.js'
import { USAGE_KEY, readUsage, recordUsage, resetUsage, usageReport, usageText } from '../../../src/services/usage/UsageMeter.js'

const memory = (initial = {}) => {
  const data = new Map(Object.entries(initial))
  return { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value) }
}

test('counts a feature and remembers when it was last used', () => {
  const storage = memory()
  recordUsage('formula', { storage, now: 1000 })
  recordUsage('formula', { storage, now: 2000 })
  recordUsage('table', { storage, now: 3000 })
  assert.deepEqual(readUsage(storage), { since: 1000, features: { formula: { count: 2, last: 2000 }, table: { count: 1, last: 3000 } } })
  const report = usageReport(readUsage(storage))
  assert.deepEqual(report.used.map(row => row.id), ['formula', 'table'])
  assert.equal(report.used.length + report.unused.length, USAGE_FEATURES.length)
  assert.match(usageText(readUsage(storage)), /Chèn công thức\tCông thức\t2\t/u)
  resetUsage({ storage, now: 4000 })
  assert.deepEqual(readUsage(storage), { since: 4000, features: {} })
})

test('only catalogue ids are stored, never text from a document', () => {
  const storage = memory()
  recordUsage('Luận văn của tôi', { storage })
  recordUsage(featureForName('Luận văn của tôi'), { storage })
  assert.equal(storage.getItem(USAGE_KEY), null)
})

test('damaged or blocked storage never stops the action', () => {
  for (const value of ['{broken', 'null', '[]', '{"features":{"formula":{"count":-1,"last":5},"lạ":{"count":2,"last":5}}}']) {
    assert.deepEqual(readUsage(memory({ [USAGE_KEY]: value })), { since: null, features: {} })
  }
  const blocked = { getItem() { throw new Error('blocked') }, setItem() { throw new Error('full') } }
  assert.doesNotThrow(() => recordUsage('formula', { storage: blocked }))
})

test('names match with their ellipsis, hint or menu path', () => {
  assert.equal(featureForName('Mẫu tài liệu…'), 'templates')
  assert.equal(featureForName('Mẫu tài liệu… · Định dạng'), 'templates')
  assert.equal(featureForName('In đậm (Ctrl + B)'), 'emphasis')
  assert.equal(featureForName(null), null)
  assert.equal(featureForShortcut('formula'), 'formula')
})

// A renamed button would silently stop being counted.
test('the catalogue has no duplicates and still names real controls', () => {
  const src = fileURLToPath(new URL('../../../src/', import.meta.url))
  const source = readdirSync(src, { recursive: true }).map(String)
    .filter(name => /\.jsx?$/u.test(name) && !name.endsWith('UsageCatalog.js'))
    .map(name => readFileSync(src + name, 'utf8')).join('\n')
  const ids = USAGE_FEATURES.map(feature => feature.id)
  assert.equal(new Set(ids).size, ids.length)
  const names = USAGE_FEATURES.flatMap(feature => feature.names || [])
  assert.equal(new Set(names).size, names.length)
  // main.jsx builds the table sizes from numbers.
  assert.ok(source.includes('${rows} hàng × ${cols} cột'))
  assert.deepEqual(names.filter(name => !source.includes(name) && !/^\d hàng × \d cột$/u.test(name)), [])
  const shortcuts = new Set(KEYBOARD_SHORTCUTS.map(shortcut => shortcut.id))
  assert.deepEqual(USAGE_FEATURES.flatMap(feature => feature.shortcuts || []).filter(id => !shortcuts.has(id)), [])
})
