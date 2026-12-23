const test = require('node:test')
const assert = require('node:assert/strict')
const { mkdtemp, rm, readdir, writeFile } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { createPdfCache } = require('../../../electron/documents/pdf-cache.cjs')

const pdf = text => new TextEncoder().encode(`%PDF-1.7\n${text}\n%%EOF`)
const key = char => char.repeat(64)

async function withCache(options, run) {
  const directory = await mkdtemp(join(tmpdir(), 'vietlatex-pdf-cache-'))
  try { await run(createPdfCache({ directory, ...options }), directory) } finally { await rm(directory, { recursive: true, force: true }) }
}

test('stores and returns the last PDF of a document with its input key', () => withCache({}, async cache => {
  assert.equal(await cache.get('task-a'), null)
  assert.equal(await cache.put('task-a', key('a'), pdf('first')), true)
  assert.equal(await cache.put('task-a', key('b'), pdf('second')), true)
  const entry = await cache.get('task-a')
  assert.equal(entry.key, key('b'))
  assert.match(new TextDecoder().decode(entry.bytes), /second/)
}))

test('rejects unsafe ids, malformed keys and non-PDF bytes', () => withCache({}, async (cache, directory) => {
  assert.equal(await cache.put('../escape', key('a'), pdf('x')), false)
  assert.equal(await cache.put('task-a', 'not-a-hash', pdf('x')), false)
  assert.equal(await cache.put('task-a', key('a'), new TextEncoder().encode('<html>not a pdf</html>')), false)
  assert.equal(await cache.get('../escape'), null)
  assert.deepEqual(await readdir(directory), [])
}))

test('a damaged entry reads as missing instead of a broken PDF', () => withCache({}, async (cache, directory) => {
  await cache.put('task-a', key('a'), pdf('complete'))
  await writeFile(join(directory, 'task-a.pdf'), pdf('trunc'))
  assert.equal(await cache.get('task-a'), null)
}))

test('drops the PDFs of deleted documents only', () => withCache({}, async (cache, directory) => {
  await cache.put('task-kept', key('a'), pdf('kept'))
  await cache.put('task-deleted', key('b'), pdf('deleted'))
  await writeFile(join(directory, 'notes.txt'), 'not ours')
  await cache.retain(['task-kept', 'task-without-pdf'])
  assert.ok(await cache.get('task-kept'))
  assert.deepEqual((await readdir(directory)).sort(), ['notes.txt', 'task-kept.json', 'task-kept.pdf'])
}))

test('keeps only the most recent documents', () => withCache({ maxEntries: 2 }, async cache => {
  await cache.put('task-1', key('1'), pdf('one'))
  await new Promise(resolve => setTimeout(resolve, 5))
  await cache.put('task-2', key('2'), pdf('two'))
  await new Promise(resolve => setTimeout(resolve, 5))
  await cache.put('task-3', key('3'), pdf('three'))
  assert.equal(await cache.get('task-1'), null)
  assert.ok(await cache.get('task-2'))
  assert.ok(await cache.get('task-3'))
}))
