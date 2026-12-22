import assert from 'node:assert/strict'
import test from 'node:test'
import { blockAtLine, blockAtPlace, blockPlaces } from '../../../src/services/pdf/BlockPlaces.js'

// Block 1 is empty and has no line of its own.
const blockLines = [10, undefined, 14, 20]
const positions = [[9, 1, 40], [10, 1, 100], [11, 1, 116], [14, 1, 150], [20, 2, 90]]

test('a LaTeX line belongs to the last block started before it', () => {
  assert.equal(blockAtLine(blockLines, 9), null)
  assert.equal(blockAtLine(blockLines, 12), 0)
  assert.equal(blockAtLine(blockLines, 20), 3)
  assert.equal(blockAtLine(null, 20), null)
})

test('a block takes the first place of its own lines and reaches down to the next block', () => {
  const places = blockPlaces(blockLines, positions)
  assert.deepEqual(places[0], { page: 1, top: 90, height: 46 })
  assert.equal(places[1], undefined)
  assert.deepEqual(places[3], { page: 2, top: 80, height: 16 })
  assert.equal(blockPlaces(blockLines, null), null)
})

test('a point of the PDF leads back to the block printed there', () => {
  const places = blockPlaces(blockLines, positions)
  assert.equal(blockAtPlace(places, 1, 95), 0)
  assert.equal(blockAtPlace(places, 1, 700), 2)
  assert.equal(blockAtPlace(places, 2, 300), 3)
  assert.equal(blockAtPlace(null, 1, 95), null)
})
