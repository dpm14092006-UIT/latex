import assert from 'node:assert/strict'
import test from 'node:test'
import { zipSync, strToU8 } from 'fflate'
import { importWorkspace, readZip } from '../../../src/services/workspace/ArchiveService.js'

const zipFile = bytes => new File([bytes], 'archive.vls')
const archiveWorkspace = raw => zipFile(zipSync({ 'workspace.json': strToU8(JSON.stringify(raw)) }))

function legacyWorkspace(document = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Legacy content' }] }] }) {
  return {
    format: 'vietlatex-workspace',
    version: 1,
    activeProjectId: 'legacy-project',
    projects: [{
      id: 'legacy-project',
      name: 'Dự án cũ',
      activeTaskId: 'legacy-task',
      tasks: [{
        id: 'legacy-task',
        title: 'Bản thảo cũ',
        document,
        sourceDraft: '',
        sourceEdited: false,
        settings: {},
        assets: [],
      }],
    }],
  }
}

function renameZipEntry(bytes, oldName, newName) {
  const source = new TextEncoder().encode(oldName)
  const replacement = new TextEncoder().encode(newName)
  assert.equal(source.length, replacement.length)
  const result = new Uint8Array(bytes)
  let replacements = 0
  for (let offset = 0; offset <= result.length - source.length; offset++) {
    if (!source.every((byte, index) => result[offset + index] === byte)) continue
    result.set(replacement, offset)
    replacements++
    offset += source.length - 1
  }
  assert.equal(replacements, 2, 'ZIP entry name should occur in both the local header and central directory')
  return result
}

function signatureOffset(bytes, signature) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  for (let offset = 0; offset <= bytes.length - 4; offset++) if (view.getUint32(offset, true) === signature) return offset
  throw new Error(`ZIP signature ${signature.toString(16)} not found`)
}

function appendZip64Directory(bytes) {
  const classicOffset = signatureOffset(bytes, 0x06054b50)
  const sourceView = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const centralSize = sourceView.getUint32(classicOffset + 12, true)
  const centralOffset = sourceView.getUint32(classicOffset + 16, true)
  const prefix = bytes.subarray(0, classicOffset)
  const zip64 = new Uint8Array(56)
  const zip64View = new DataView(zip64.buffer)
  zip64View.setUint32(0, 0x06064b50, true)
  zip64View.setBigUint64(4, 44n, true)
  zip64View.setUint16(12, 45, true)
  zip64View.setUint16(14, 45, true)
  zip64View.setBigUint64(24, 1n, true)
  zip64View.setBigUint64(32, 1n, true)
  zip64View.setBigUint64(40, BigInt(centralSize), true)
  zip64View.setBigUint64(48, BigInt(centralOffset), true)

  const locator = new Uint8Array(20)
  const locatorView = new DataView(locator.buffer)
  locatorView.setUint32(0, 0x07064b50, true)
  locatorView.setBigUint64(8, BigInt(prefix.length), true)
  locatorView.setUint32(16, 1, true)

  const end = new Uint8Array(22)
  const endView = new DataView(end.buffer)
  endView.setUint32(0, 0x06054b50, true)
  endView.setUint16(8, 0xffff, true)
  endView.setUint16(10, 0xffff, true)
  endView.setUint32(12, 0xffffffff, true)
  endView.setUint32(16, 0xffffffff, true)
  return Uint8Array.from([...prefix, ...zip64, ...locator, ...end])
}

test('rejects empty, random and truncated ZIP archives', async () => {
  await assert.rejects(readZip(zipFile(new Uint8Array())), /ZIP không hợp lệ/u)
  await assert.rejects(readZip(zipFile(new TextEncoder().encode('not a ZIP archive'))), /ZIP không hợp lệ/u)

  const valid = zipSync({ 'readme.txt': strToU8('valid') })
  await assert.rejects(readZip(zipFile(valid.slice(0, valid.length - 8))))
})

test('rejects traversal paths and duplicate entries that differ only by case', async () => {
  const traversal = zipFile(zipSync({ '../outside.txt': strToU8('must not escape') }))
  await assert.rejects(readZip(traversal), /Đường dẫn ZIP không an toàn/u)

  const twoEntries = zipSync({ 'Aa.txt': strToU8('first'), 'bb.txt': strToU8('second') })
  const duplicate = renameZipEntry(twoEntries, 'bb.txt', 'aa.txt')
  await assert.rejects(readZip(zipFile(duplicate)), /tên tệp trùng/u)
})

test('rejects archives whose declared uncompressed size exceeds the caller limit', async () => {
  const bomb = zipFile(zipSync({ 'large.dat': new Uint8Array(64 * 1024) }))
  assert.ok(bomb.size < 1024 * 1024, 'fixture should fit under the compressed-input allowance')
  await assert.rejects(readZip(bomb, 1024), /vượt dung lượng giải nén/u)
})

test('rejects ZIP entries with a CRC that does not match the entry data', async () => {
  const bytes = new Uint8Array(zipSync({ 'payload.txt': strToU8('Integrity matters') }))
  const local = signatureOffset(bytes, 0x04034b50)
  const central = signatureOffset(bytes, 0x02014b50)
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  view.setUint32(local + 14, view.getUint32(local + 14, true) ^ 1, true)
  view.setUint32(central + 16, view.getUint32(central + 16, true) ^ 1, true)

  await assert.rejects(readZip(zipFile(bytes)), /CRC|checksum|integrity|invalid|corrupt/iu)
})

test('rejects multi-disk and ZIP64 archive layouts', async () => {
  const ordinary = new Uint8Array(zipSync({ 'payload.txt': strToU8('single disk') }))
  const multiDisk = ordinary.slice()
  const multiDiskEnd = signatureOffset(multiDisk, 0x06054b50)
  new DataView(multiDisk.buffer).setUint16(multiDiskEnd + 4, 1, true)
  await assert.rejects(readZip(zipFile(multiDisk)), /ZIP không hợp lệ hoặc có nhiều phần/u)

  await assert.rejects(readZip(zipFile(appendZip64Directory(ordinary))), /ZIP có quá nhiều tệp/u)
})

test('rejects encrypted ZIP entries using the general-purpose bit flag', async () => {
  const bytes = new Uint8Array(zipSync({ 'secret.txt': strToU8('encrypted payload') }))
  const local = signatureOffset(bytes, 0x04034b50)
  const central = signatureOffset(bytes, 0x02014b50)
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  view.setUint16(local + 6, view.getUint16(local + 6, true) | 1, true)
  view.setUint16(central + 8, view.getUint16(central + 8, true) | 1, true)

  await assert.rejects(readZip(zipFile(bytes)), /mã hóa/u)
})

test('rejects ZIP archives with more than 300 entries', async () => {
  const entries = Object.fromEntries(Array.from({ length: 301 }, (_, index) => [`entry-${index}.txt`, new Uint8Array([index & 0xff])]))
  const archive = zipFile(zipSync(entries))

  await assert.rejects(readZip(archive), /quá nhiều tệp/u)
})

test('rejects a ZIP symlink entry from the Unix external-attributes mode', async () => {
  const bytes = new Uint8Array(zipSync({ 'link.txt': strToU8('target') }))
  const central = signatureOffset(bytes, 0x02014b50)
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  view.setUint32(central + 38, 0xa1ff0000, true)

  await assert.rejects(readZip(zipFile(bytes)), /liên kết không được hỗ trợ/u)
})

test('rejects legacy workspace archives whose image data does not match the declared media type', async () => {
  const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4])
  const document = { type: 'doc', content: [{ type: 'imageBlock', attrs: {
    src: `data:image/jpeg;base64,${Buffer.from(png).toString('base64')}`,
    alt: 'Ảnh khai báo sai định dạng',
    caption: 'Ảnh cũ',
  } }] }
  await assert.rejects(importWorkspace(archiveWorkspace(legacyWorkspace(document))), /nội dung tài liệu không hợp lệ/u)
})

test('imports a valid version-one .vls archive and migrates legacy heading levels', async () => {
  const raw = legacyWorkspace({ type: 'doc', content: [{
    type: 'heading',
    attrs: { level: 6 },
    content: [{ type: 'text', text: 'Legacy heading' }],
  }] })
  const imported = await importWorkspace(archiveWorkspace(raw))

  assert.equal(imported.projects[0].id, 'legacy-project')
  assert.equal(imported.projects[0].tasks[0].id, 'legacy-task')
  assert.equal(imported.projects[0].tasks[0].title, 'Bản thảo cũ')
  assert.equal(imported.projects[0].tasks[0].document.content[0].attrs.level, 3)
  assert.equal(imported.projects[0].tasks[0].sourceTrusted, false)
})
