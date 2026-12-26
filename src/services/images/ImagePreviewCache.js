import { imageAddress, storedFile } from '../workspace/StoredFiles.js'

const MAX_PREVIEW_EDGE = 640
const MAX_FALLBACK_DECODE_EDGE = 1800
const MAX_CACHE_BYTES = 8 * 1024 * 1024
const MAX_CACHE_ENTRIES = 48
const MAX_CONCURRENT_DECODES = 2
const MAX_SOURCE_DATA_URL_CHARS = 650 * 1024
const JPEG_FRAME_MARKERS = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf])
const cache = new Map()
const pending = new Map()
const queue = []
let cacheBytes = 0
let activeDecodes = 0

export function imagePreviewCacheStats() {
  return { bytes: cacheBytes, entries: cache.size, queued: queue.length, pending: pending.size, activeDecodes }
}

function dataUrlParts(src) {
  if (typeof src !== 'string' || src.length > MAX_SOURCE_DATA_URL_CHARS) return null
  const prefix = /^data:image\/(png|jpeg);base64,/u.exec(String(src || ''))
  if (!prefix) return null
  const payloadStart = prefix[0].length
  const payload = src.slice(payloadStart, payloadStart + 64 * 1024)
  if (!/^[A-Za-z0-9+/=]+$/u.test(payload)) return null
  const binary = atob(payload)
  return { mime: prefix[1] === 'png' ? 'image/png' : 'image/jpeg', bytes: Uint8Array.from(binary, char => char.charCodeAt(0)) }
}

function exifOrientation(bytes, segmentOffset) {
  const start = segmentOffset + 2
  if (String.fromCharCode(...bytes.subarray(start, start + 6)) !== 'Exif\0\0') return 1
  const tiff = start + 6
  const littleEndian = bytes[tiff] === 0x49 && bytes[tiff + 1] === 0x49
  if (!littleEndian && !(bytes[tiff] === 0x4d && bytes[tiff + 1] === 0x4d)) return 1
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const read16 = offset => offset + 2 <= bytes.length ? view.getUint16(offset, littleEndian) : 0
  const read32 = offset => offset + 4 <= bytes.length ? view.getUint32(offset, littleEndian) : 0
  if (read16(tiff + 2) !== 42) return 1
  const ifd = tiff + read32(tiff + 4)
  const count = Math.min(read16(ifd), 256)
  for (let index = 0; index < count; index++) {
    const entry = ifd + 2 + index * 12
    if (read16(entry) === 0x0112) return read16(entry + 8) || 1
  }
  return 1
}

function dimensionsFromBytes(mime, bytes) {
  if (mime === 'image/png' && bytes.length >= 24 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    const width = view.getUint32(16), height = view.getUint32(20)
    return width && height ? { width, height } : null
  }
  if (mime !== 'image/jpeg' || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null
  let orientation = 1
  let offset = 2
  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) return null
    while (bytes[offset] === 0xff) offset++
    const marker = bytes[offset++]
    if (marker === 0xd9 || marker === 0xda) return null
    if (marker === 0x01 || marker >= 0xd0 && marker <= 0xd8) continue
    const segmentLength = bytes[offset] << 8 | bytes[offset + 1]
    if (segmentLength < 2) return null
    if (marker === 0xe1) orientation = exifOrientation(bytes, offset)
    if (JPEG_FRAME_MARKERS.has(marker)) {
      if (offset + 7 > bytes.length) return null
      let height = bytes[offset + 3] << 8 | bytes[offset + 4]
      let width = bytes[offset + 5] << 8 | bytes[offset + 6]
      if (orientation >= 5 && orientation <= 8) [width, height] = [height, width]
      return width && height ? { width, height } : null
    }
    offset += segmentLength
  }
  return null
}

export function imageDimensions(src) {
  const file = storedFile(src)
  if (file) return file.width && file.height ? { width: file.width, height: file.height } : null
  try {
    const parts = dataUrlParts(src)
    return parts ? dimensionsFromBytes(parts.mime, parts.bytes) : null
  } catch { return null }
}

function releaseEntry(entry) {
  if (entry.cached || entry.refs) return
  URL.revokeObjectURL(entry.url)
}

function evictFor(incomingBytes) {
  while (cache.size >= MAX_CACHE_ENTRIES || cacheBytes + incomingBytes > MAX_CACHE_BYTES) {
    const victim = [...cache.entries()].find(([, entry]) => entry.refs === 0)
    if (!victim) return false
    const [key, entry] = victim
    cache.delete(key)
    cacheBytes -= entry.bytes
    entry.cached = false
    releaseEntry(entry)
  }
  return true
}

function lease(entry) {
  entry.refs++
  let released = false
  return {
    url: entry.url,
    release({ invalidate = false } = {}) {
      if (released) return
      released = true
      if (invalidate && entry.cached) {
        cache.delete(entry.key)
        cacheBytes -= entry.bytes
        entry.cached = false
      }
      entry.refs = Math.max(0, entry.refs - 1)
      releaseEntry(entry)
    },
  }
}

async function sourceBlob(src, type) {
  if (storedFile(src)) return (await fetch(imageAddress(src))).blob()
  return new Blob([Uint8Array.from(atob(src.slice(src.indexOf(',') + 1)), char => char.charCodeAt(0))], { type })
}

async function createPreview(src) {
  if (typeof globalThis.createImageBitmap !== 'function' || typeof globalThis.URL?.createObjectURL !== 'function') return null
  const dimensions = imageDimensions(src)
  if (!dimensions) return null
  const type = storedFile(src)?.mediaType || dataUrlParts(src).mime
  const source = await sourceBlob(src, type)
  const scale = Math.min(1, MAX_PREVIEW_EDGE / Math.max(dimensions.width, dimensions.height))
  const options = {
    resizeWidth: Math.max(1, Math.round(dimensions.width * scale)),
    resizeHeight: Math.max(1, Math.round(dimensions.height * scale)),
    resizeQuality: 'high',
  }
  let bitmap
  let canvas
  try {
    try { bitmap = await globalThis.createImageBitmap(source, options) } catch {
      if (Math.max(dimensions.width, dimensions.height) > MAX_FALLBACK_DECODE_EDGE) return null
      bitmap = await globalThis.createImageBitmap(source)
    }
    const outputWidth = Math.max(1, Math.round(bitmap.width * Math.min(1, MAX_PREVIEW_EDGE / Math.max(bitmap.width, bitmap.height))))
    const outputHeight = Math.max(1, Math.round(bitmap.height * Math.min(1, MAX_PREVIEW_EDGE / Math.max(bitmap.width, bitmap.height))))
    canvas = document.createElement('canvas')
    canvas.width = outputWidth
    canvas.height = outputHeight
    const context = canvas.getContext('2d')
    if (!context) return null
    context.drawImage(bitmap, 0, 0, outputWidth, outputHeight)
    const blob = await new Promise(resolve => canvas.toBlob(resolve, type, type === 'image/jpeg' ? 0.84 : undefined))
    if (!blob) return null
    const url = URL.createObjectURL(blob)
    return { url, bytes: blob.size, refs: 0, cached: false }
  } catch {
    return null
  } finally {
    bitmap?.close?.()
    if (canvas) canvas.width = canvas.height = 0
  }
}

function pump() {
  while (activeDecodes < MAX_CONCURRENT_DECODES && queue.length) {
    const request = queue.shift()
    activeDecodes++
    createPreview(request.src).then(entry => {
      if (entry && evictFor(entry.bytes)) {
        entry.cached = true
        entry.key = request.src
        cache.set(request.src, entry)
        cacheBytes += entry.bytes
      }
      request.resolve(entry)
    }).catch(() => request.resolve(null)).finally(() => {
      pending.delete(request.src)
      activeDecodes--
      pump()
    })
  }
}

export function acquireImagePreview(src) {
  const cached = cache.get(src)
  if (cached) {
    cache.delete(src)
    cache.set(src, cached)
    return Promise.resolve(lease(cached))
  }
  let request = pending.get(src)
  if (!request) {
    let resolve
    const promise = new Promise(done => { resolve = done })
    request = { src, promise, resolve }
    pending.set(src, request)
    queue.push(request)
    pump()
  }
  return request.promise.then(entry => entry ? lease(entry) : null)
}
