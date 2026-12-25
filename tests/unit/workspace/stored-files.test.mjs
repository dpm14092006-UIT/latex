import assert from 'node:assert/strict'
import test from 'node:test'
import { isValidDocument } from '../../../src/services/document/DocumentData.js'
import { imageStats } from '../../../src/services/document/DocumentHeadings.js'
import { toLatex } from '../../../src/services/latex/DocumentSerializer.js'
import { validateAssets } from '../../../src/services/workspace/ProjectAssets.js'
import { imageAddress, imageSource, openStored, rememberFiles, storeFiles, withFiles } from '../../../src/services/workspace/StoredFiles.js'

const [picture, table, lost] = ['a', 'b', 'c'].map(char => char.repeat(64))
const png = 'iVBORw0KGgo='
rememberFiles([[picture, 8, 'image/png', 40, 30], [table, 3, 'text/csv', null, null]])
const doc = src => ({ type: 'doc', content: [{ type: 'imageBlock', attrs: { src } }] })
const api = {
  storeFile: async bytes => bytes[0] === 0x89 ? [picture, 8, 'image/png', 40, 30] : [table, 3, 'application/octet-stream', null, null],
  readFile: async hash => hash === picture ? { mediaType: 'image/png', data: png } : hash === table ? { mediaType: 'text/csv', data: 'YSxi' } : null,
}

test('a name counts as its file wherever documents are checked', () => {
  assert.equal(isValidDocument(doc(`picture:${picture}`)), true)
  assert.equal(isValidDocument(doc(`picture:${table}`)), false, 'not a picture')
  assert.equal(isValidDocument(doc(`picture:${lost}`)), false, 'nobody knows it')
  assert.equal(imageStats(doc(`picture:${picture}`)).storedBytes, 8)
  assert.equal(validateAssets([{ filename: 'a.csv', data: `file:${table}` }]).length, 1)
  assert.throws(() => validateAssets([{ filename: 'a.csv', data: `file:${lost}` }]))
  assert.equal(imageAddress(`picture:${picture}`), `vietlatex://bundle/picture/${picture}`)
  assert.equal(imageAddress('data:image/png;base64,AA=='), 'data:image/png;base64,AA==')
  assert.equal(imageSource('https://example.com/a.png'), null)
})

test('a compile names the files it needs', () => {
  const { images } = toLatex(doc(`picture:${picture}`), 'Đề tài')
  assert.deepEqual(images.map(image => [image.filename, image.data]), [['image-1.png', `file:${picture}`]])
})

test('files go into the store and come back unchanged, sharing every other part', async () => {
  const task = { title: 'data', document: { type: 'doc', content: [{ type: 'paragraph' }, ...doc(`data:image/png;base64,${png}`).content] }, assets: [{ filename: 'a.csv', data: 'YSxi' }] }
  const named = await storeFiles(task, api)
  assert.equal(named.document.content[1].attrs.src, `picture:${picture}`)
  assert.equal(named.assets[0].data, `file:${table}`)
  assert.equal(named.document.content[0], task.document.content[0])
  assert.deepEqual(await withFiles(named, api), task)
  assert.equal(await withFiles(task, api), task)
  await assert.rejects(withFiles(doc(`picture:${lost}`), api), /chưa xuất/)
})

test('without the store files stay in the document', async () => {
  const value = doc(`data:image/png;base64,${png}`)
  assert.equal(await storeFiles(value, undefined), value)
  assert.equal(await storeFiles(value, { storeFile: async () => null }), value)
  assert.deepEqual(await storeFiles(value, { storeFile: async () => { throw new Error('đóng') } }), value)
})

test('a document whose picture is lost still opens and keeps the name', () => {
  const value = doc(`picture:${'d'.repeat(64)}`)
  assert.deepEqual(openStored({ ...value, storedFiles: [] }), value)
  assert.equal(isValidDocument(value), true)
})
