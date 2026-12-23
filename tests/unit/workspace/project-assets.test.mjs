import assert from 'node:assert/strict'
import test from 'node:test'
import { zipSync, strToU8 } from 'fflate'
import { isValidBase64, safeAssetPath, validateAssets, bytesToBase64, base64ToBytes } from '../../../src/services/workspace/ProjectAssets.js'
import { importLatexProject, importWorkspace, readZip } from '../../../src/services/workspace/ArchiveService.js'
import { ImageEncoder } from '../../../src/services/images/ImageEncoder.js'

function fakeImageFile(type, bytes, size = bytes.length) {
  const reads = []
  return {
    type,
    size,
    reads,
    slice(start, end) {
      reads.push([start, end])
      return { arrayBuffer: async () => bytes.slice(start, end).buffer }
    },
  }
}

function pngHeader(width, height, size = 24) {
  const bytes = new Uint8Array(size)
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52])
  const view = new DataView(bytes.buffer)
  view.setUint32(16, width)
  view.setUint32(20, height)
  return bytes
}

function jpegHeader(width, height) {
  return Uint8Array.from([
    0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0,
    0xff, 0xc0, 0, 8, 8, height >> 8, height & 0xff, width >> 8, width & 0xff,
  ])
}

function mockImageEncoder(bitmapFactory) {
  const rendered = []
  const canvas = {
    width: 0,
    height: 0,
    getContext: () => ({ clearRect() {}, fillRect() {}, drawImage(bitmap) { rendered.push({ width: canvas.width, height: canvas.height, bitmap }) } }),
    toBlob(callback, type) { callback(new Blob(['encoded'], { type })) },
  }
  class Reader {
    readAsDataURL(blob) { this.result = `data:${blob.type};base64,AA==`; this.onload() }
  }
  const encoder = new ImageEncoder({ bitmapFactory, documentRef: { createElement: () => canvas }, FileReaderClass: Reader })
  return { encoder, rendered }
}

// createImageBitmap works out the side that is not given from the picture's own shape.
function resized(width, height, { resizeWidth, resizeHeight } = {}) {
  return {
    width: resizeWidth ?? (resizeHeight ? Math.round(width * resizeHeight / height) : width),
    height: resizeHeight ?? (resizeWidth ? Math.round(height * resizeWidth / width) : height),
  }
}

test('image encoder reads PNG dimensions from a bounded header and requests an aspect-preserving resize', async () => {
  const file = fakeImageFile('image/png', pngHeader(6000, 3000, 64 * 1024), 100_000)
  const calls = []
  let closed = 0
  const { encoder, rendered } = mockImageEncoder(async (_file, options) => {
    calls.push(options)
    return { ...resized(6000, 3000, options), close() { closed++ } }
  })

  assert.equal(await encoder.encode(file), 'data:image/png;base64,AA==')
  assert.deepEqual(calls, [{ resizeWidth: 1800, resizeQuality: 'high' }])
  assert.deepEqual(file.reads, [[0, 64 * 1024]])
  assert.deepEqual(rendered.map(({ width, height }) => ({ width, height })), [{ width: 1800, height: 900 }])
  assert.equal(closed, 1)
})

test('image encoder reads JPEG frame dimensions and keeps the source aspect ratio', async () => {
  const file = fakeImageFile('image/jpeg', jpegHeader(4000, 1000))
  let options
  const { encoder, rendered } = mockImageEncoder(async (_file, resizeOptions) => {
    options = resizeOptions
    return { ...resized(4000, 1000, resizeOptions), close() {} }
  })

  await encoder.encode(file)
  assert.deepEqual(options, { resizeWidth: 1800, resizeQuality: 'high' })
  assert.deepEqual(rendered.map(({ width, height }) => ({ width, height })), [{ width: 1800, height: 450 }])
})

// A phone photo: the header says 4000 × 3000, the orientation tag turns it upright.
test('image encoder keeps the shape of a photo that its orientation tag turns', async () => {
  const { encoder, rendered } = mockImageEncoder(async (_file, options) => ({ ...resized(3000, 4000, options), close() {} }))
  await encoder.encode(fakeImageFile('image/jpeg', jpegHeader(4000, 3000)))
  const { width, height } = rendered[0]
  assert.ok(Math.abs(width / height - 3 / 4) < .01, `${width} × ${height}`)
})

test('image encoder falls back when metadata is unavailable or resize options are unsupported', async () => {
  const unknown = fakeImageFile('image/webp', new Uint8Array([0x52, 0x49, 0x46, 0x46]))
  const unknownCalls = []
  const unknownEncoder = mockImageEncoder(async (...args) => {
    unknownCalls.push(args)
    return { width: 3200, height: 1600, close() {} }
  })
  await unknownEncoder.encoder.encode(unknown)
  assert.equal(unknownCalls.length, 1)
  assert.equal(unknownCalls[0].length, 1)
  assert.deepEqual(unknownEncoder.rendered.map(({ width, height }) => ({ width, height })), [{ width: 1800, height: 900 }])

  const png = fakeImageFile('image/png', pngHeader(4000, 2000))
  const unsupportedCalls = []
  const unsupportedEncoder = mockImageEncoder(async (...args) => {
    unsupportedCalls.push(args)
    if (args.length > 1) throw new TypeError('resize options unsupported')
    return { width: 4000, height: 2000, close() {} }
  })
  await unsupportedEncoder.encoder.encode(png)
  assert.equal(unsupportedCalls.length, 2)
  assert.deepEqual(unsupportedCalls[0][1], { resizeWidth: 1800, resizeQuality: 'high' })
  assert.equal(unsupportedCalls[1].length, 1)
  assert.deepEqual(unsupportedEncoder.rendered.map(({ width, height }) => ({ width, height })), [{ width: 1800, height: 900 }])
})

// Simulates archivers (macOS Finder, older Windows tools) that store UTF-8 names without the EFS flag.
function clearUtf8Flags(archive) {
  const view = new DataView(archive.buffer, archive.byteOffset, archive.byteLength)
  for (let offset = 0; offset + 4 <= archive.length; offset++) {
    const signature = view.getUint32(offset, true)
    if (signature === 0x04034b50) view.setUint16(offset + 6, view.getUint16(offset + 6, true) & ~0x800, true)
    if (signature === 0x02014b50) view.setUint16(offset + 8, view.getUint16(offset + 8, true) & ~0x800, true)
  }
  return archive
}

test('LaTeX ZIPs keep unflagged UTF-8 names and ignore Finder/Explorer metadata', async () => {
  const archive = clearUtf8Flags(zipSync({
    'Dự án/main.tex': strToU8('\\documentclass{article}\\begin{document}\\includegraphics{Hình ảnh/biểu-đồ.png}\\end{document}'),
    'Dự án/Hình ảnh/biểu-đồ.png': new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
    'Dự án/.DS_Store': new Uint8Array([0, 1, 2]),
    '__MACOSX/Dự án/._main.tex': new Uint8Array([0, 5, 22, 7]),
  }))
  const files = await readZip(new File([archive], 'project.zip'))
  assert.ok(files['Dự án/Hình ảnh/biểu-đồ.png'])
  const imported = await importLatexProject(new File([archive], 'project.zip'))
  assert.equal(imported.title, 'main')
  assert.deepEqual(imported.assets.map(asset => asset.filename), ['Hình ảnh/biểu-đồ.png'])
})

test('resource Base64 validation matches the strict backend for padding bits', () => {
  for (const value of ['aGVsbG8=', 'YQ==', 'YWI=', '', 'AAAA']) assert.equal(isValidBase64(value), true, value)
  for (const value of ['aGVsbG9=', 'YR==', 'YWJ=', 'aGVsbG8', 'YQ=\n', 'AA=A', '====']) assert.equal(isValidBase64(value), false, value)
  const bytes = Uint8Array.from({ length: 256 }, (_, index) => index)
  for (let length = 1; length <= bytes.length; length++) {
    const value = bytesToBase64(bytes.subarray(0, length))
    assert.equal(isValidBase64(value), true)
    assert.deepEqual(base64ToBytes(value), bytes.subarray(0, length))
  }
  assert.throws(() => validateAssets([{ filename: 'refs.bib', data: 'YR==' }]), /không hợp lệ/)
})

test('resource path validation reserves compiler filenames in nested directories', () => {
  for (const path of ['document.tex', 'Document.PDF', 'nested/document.tex', 'nested/Document.PDF']) {
    assert.equal(safeAssetPath(path), false, path)
    assert.throws(() => validateAssets([{ filename: path, data: 'YQ==' }]), /không hợp lệ/)
  }
  for (const path of ['refs.bib', 'nested/chapter.tex', 'figures/photo.pdf']) assert.equal(safeAssetPath(path), true, path)
})

test('backup imports reject damaged content and assets instead of silently salvaging them', async () => {
  const snapshot = () => ({ format: 'vietlatex-workspace', version: 1, activeProjectId: 'p', projects: [{ id: 'p', name: 'Backup', activeTaskId: 't', tasks: [{ id: 't', title: 'Keep all content', document: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Preserved' }] }] }, assets: [] }] }] })
  const archive = value => new File([zipSync({ 'workspace.json': strToU8(JSON.stringify(value)) })], 'backup.vls')
  const original = snapshot()
  const restored = await importWorkspace(archive(original))
  assert.equal(restored.projects[0].tasks[0].document.content[0].content[0].text, 'Preserved')
  assert.equal(restored.projects[0].tasks[0].sourceTrusted, false)

  const invalidNode = snapshot()
  invalidNode.projects[0].tasks[0].document.content.push({ type: 'unsupportedNode', text: 'Must not disappear' })
  await assert.rejects(importWorkspace(archive(invalidNode)), /chưa nhập để tránh mất nội dung/)

  const invalidAsset = snapshot()
  invalidAsset.projects[0].tasks[0].assets.push({ filename: '../lost.bib', data: 'YQ==' })
  await assert.rejects(importWorkspace(archive(invalidAsset)), /không hợp lệ/)

  const invalidSource = snapshot()
  invalidSource.projects[0].tasks[0].sourceDraft = { text: 'Must not become empty' }
  await assert.rejects(importWorkspace(archive(invalidSource)), /source LaTeX không hợp lệ/)

  const oversizedReferences = snapshot()
  oversizedReferences.projects[0].tasks[0].settings = { bibliography: 'x'.repeat(500_001) }
  await assert.rejects(importWorkspace(archive(oversizedReferences)), /BibTeX/)

  const legacy = snapshot()
  legacy.projects[0].tasks[0].document.content[0] = { type: 'heading', attrs: { level: 6 }, content: [{ type: 'text', text: 'Legacy heading' }] }
  const migrated = await importWorkspace(archive(legacy))
  assert.equal(migrated.projects[0].tasks[0].document.content[0].attrs.level, 3)
})
