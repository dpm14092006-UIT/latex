import assert from 'node:assert/strict'
import test from 'node:test'
import { acquireImagePreview, imageDimensionsFromDataUrl, imagePreviewCacheStats } from '../../../src/services/images/ImagePreviewCache.js'

function pngDataUrl(width, height, seed = 0) {
  const bytes = new Uint8Array(28)
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52])
  const view = new DataView(bytes.buffer)
  view.setUint32(16, width)
  view.setUint32(20, height)
  bytes[24] = seed
  return `data:image/png;base64,${Buffer.from(bytes).toString('base64')}`
}

function orientedJpegDataUrl(width, height, orientation) {
  const exif = Uint8Array.from([
    0xff, 0xd8, 0xff, 0xe1, 0x00, 0x22,
    0x45, 0x78, 0x69, 0x66, 0, 0,
    0x49, 0x49, 0x2a, 0, 0x08, 0, 0, 0,
    1, 0, 0x12, 0x01, 0x03, 0, 1, 0, 0, 0, orientation, 0, 0, 0, 0, 0, 0, 0,
    0xff, 0xc0, 0, 8, 8, height >> 8, height & 0xff, width >> 8, width & 0xff,
  ])
  return `data:image/jpeg;base64,${Buffer.from(exif).toString('base64')}`
}

test('image dimension hints parse PNG, JPEG and EXIF orientation and reject unsupported/oversized data', () => {
  assert.deepEqual(imageDimensionsFromDataUrl(pngDataUrl(1280, 640)), { width: 1280, height: 640 })
  assert.deepEqual(imageDimensionsFromDataUrl(orientedJpegDataUrl(600, 400, 6)), { width: 400, height: 600 })
  assert.equal(imageDimensionsFromDataUrl('data:image/webp;base64,UklGRg=='), null)
  assert.equal(imageDimensionsFromDataUrl(`data:image/png;base64,${'A'.repeat(700 * 1024)}`), null)
})

test('preview decoding is shared, resized, limited by cache bytes and concurrent to two decodes', async t => {
  const originals = {
    bitmap: Object.getOwnPropertyDescriptor(globalThis, 'createImageBitmap'),
    document: Object.getOwnPropertyDescriptor(globalThis, 'document'),
    createUrl: Object.getOwnPropertyDescriptor(URL, 'createObjectURL'),
    revokeUrl: Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL'),
  }
  const revoked = []
  const resizeCalls = []
  let blobSize = 1200
  let active = 0
  let maximumActive = 0
  let nextUrl = 0
  Object.defineProperty(globalThis, 'document', { configurable: true, value: {
    createElement(name) {
      assert.equal(name, 'canvas')
      return {
        width: 0, height: 0,
        getContext() { return { drawImage() {} } },
        toBlob(resolve, type) { resolve({ size: blobSize, type }) },
      }
    },
  } })
  Object.defineProperty(globalThis, 'createImageBitmap', { configurable: true, value: async (_source, options) => {
    active++
    maximumActive = Math.max(maximumActive, active)
    resizeCalls.push(options)
    await new Promise(resolve => setTimeout(resolve, 5))
    active--
    return { width: options?.resizeWidth || 1280, height: options?.resizeHeight || 640, close() {} }
  } })
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: () => `blob:preview-${++nextUrl}` })
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: url => revoked.push(url) })
  t.after(() => {
    for (const [target, key, descriptor] of [
      [globalThis, 'createImageBitmap', originals.bitmap],
      [globalThis, 'document', originals.document],
      [URL, 'createObjectURL', originals.createUrl],
      [URL, 'revokeObjectURL', originals.revokeUrl],
    ]) {
      if (descriptor) Object.defineProperty(target, key, descriptor)
      else delete target[key]
    }
  })

  const sharedSource = pngDataUrl(1280, 640)
  const [first, second] = await Promise.all([acquireImagePreview(sharedSource), acquireImagePreview(sharedSource)])
  assert.ok(first && second)
  assert.equal(first.url, second.url)
  assert.deepEqual(resizeCalls[0], { resizeWidth: 640, resizeHeight: 320, resizeQuality: 'high' })
  first.release()
  second.release()
  assert.equal(imagePreviewCacheStats().entries, 1)
  assert.equal(imagePreviewCacheStats().bytes, 1200)

  blobSize = 9 * 1024 * 1024
  const oversized = await acquireImagePreview(pngDataUrl(1000, 500, 1))
  assert.ok(oversized)
  assert.equal(imagePreviewCacheStats().bytes, 0, 'oversized previews should not remain cached')
  oversized.release()
  assert.ok(revoked.includes(oversized.url), 'uncached preview URLs should be revoked after their last user leaves')

  blobSize = 900
  const concurrentSources = Array.from({ length: 5 }, (_, index) => pngDataUrl(1000, 500, index + 2))
  const leases = await Promise.all(concurrentSources.map(acquireImagePreview))
  assert.ok(leases.every(Boolean))
  assert.equal(maximumActive, 2)
  leases.forEach(lease => lease.release())
})
