import { MAX_DOCUMENT_IMAGE_BYTES } from '../document/DocumentLimits.js'

const MAX_SOURCE_DIMENSION = 1800
const MAX_ATTEMPTS = 10
const JPEG_FRAME_MARKERS = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf])

async function readImageDimensions(file) {
  const length = Math.min(file.size, 64 * 1024)
  const bytes = new Uint8Array(await file.slice(0, length).arrayBuffer())
  if (file.type === 'image/png' && bytes.length >= 24 &&
      bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    const width = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(16)
    const height = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(20)
    return width && height ? { width, height } : null
  }
  if (file.type !== 'image/jpeg' || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null
  let offset = 2
  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) return null
    while (bytes[offset] === 0xff) offset++
    const marker = bytes[offset++]
    if (marker === 0xd9 || marker === 0xda) return null
    if (marker === 0x01 || marker >= 0xd0 && marker <= 0xd8) continue
    const segmentLength = bytes[offset] << 8 | bytes[offset + 1]
    if (segmentLength < 2) return null
    if (JPEG_FRAME_MARKERS.has(marker)) {
      if (offset + 7 > bytes.length) return null
      const height = bytes[offset + 3] << 8 | bytes[offset + 4]
      const width = bytes[offset + 5] << 8 | bytes[offset + 6]
      return width && height ? { width, height } : null
    }
    offset += segmentLength
  }
  return null
}

async function decodeResized(bitmapFactory, file) {
  const dimensions = await readImageDimensions(file).catch(() => null)
  if (dimensions && Math.max(dimensions.width, dimensions.height) > MAX_SOURCE_DIMENSION) {
    // One side only: the header holds the stored size, and a phone photo turned
    // by its EXIF tag swaps the two. The browser keeps the shown proportions.
    const options = { [dimensions.width >= dimensions.height ? 'resizeWidth' : 'resizeHeight']: MAX_SOURCE_DIMENSION, resizeQuality: 'high' }
    try { return await bitmapFactory.call(globalThis, file, options) } catch {
      // Older browsers may not support ImageBitmap resize options.
    }
  }
  return bitmapFactory.call(globalThis, file)
}

export class ImageEncoder {
  constructor({ bitmapFactory = globalThis.createImageBitmap, documentRef = globalThis.document, FileReaderClass = globalThis.FileReader } = {}) {
    this.bitmapFactory = bitmapFactory
    this.documentRef = documentRef
    this.FileReaderClass = FileReaderClass
  }

  async encode(file) {
    if (typeof this.bitmapFactory !== 'function') {
      throw new Error('Trình duyệt này chưa hỗ trợ xử lý hình ảnh.')
    }

    // createImageBitmap is a Window method in browsers and requires its native receiver.
    const bitmap = await decodeResized(this.bitmapFactory, file)
    try {
      const scale = Math.min(1, MAX_SOURCE_DIMENSION / Math.max(bitmap.width, bitmap.height))
      let width = Math.max(1, Math.round(bitmap.width * scale))
      let height = Math.max(1, Math.round(bitmap.height * scale))
      let mime = file.type === 'image/png' ? 'image/png' : 'image/jpeg'
      let output = null
      const canvas = this.documentRef.createElement('canvas')

      for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
        canvas.width = width
        canvas.height = height
        const context = canvas.getContext('2d')
        if (!context) throw new Error('Không thể khởi tạo bộ xử lý hình ảnh.')

        context.clearRect(0, 0, width, height)
        if (mime === 'image/jpeg') {
          context.fillStyle = '#fff'
          context.fillRect(0, 0, width, height)
        }
        context.drawImage(bitmap, 0, 0, width, height)

        const quality = Math.max(0.52, 0.88 - (attempt % 6) * 0.06)
        const blob = await new Promise(resolve => canvas.toBlob(resolve, mime, mime === 'image/jpeg' ? quality : undefined))
        if (!blob) throw new Error('Không thể chuyển đổi hình ảnh.')
        if (blob.size <= MAX_DOCUMENT_IMAGE_BYTES) {
          output = blob
          break
        }

        // Keep transparent PNGs lossless when possible, then fall back to a white-backed JPEG.
        if (mime === 'image/png' && attempt >= 2) mime = 'image/jpeg'

        const shrinkFactor = attempt < 4 ? 0.84 : 0.76
        width = Math.max(1, Math.floor(width * shrinkFactor))
        height = Math.max(1, Math.floor(height * shrinkFactor))
      }

      if (!output) {
        throw new Error('Ảnh vẫn quá lớn sau khi nén. Hãy chọn ảnh nhỏ hơn.')
      }

      return await new Promise((resolve, reject) => {
        const reader = new this.FileReaderClass()
        reader.onload = () => resolve(String(reader.result))
        reader.onerror = () => reject(new Error('Không đọc được tệp ảnh.'))
        reader.readAsDataURL(output)
      })
    } finally {
      bitmap.close?.()
    }
  }
}
