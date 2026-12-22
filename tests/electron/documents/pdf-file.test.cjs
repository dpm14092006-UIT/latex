const assert = require('node:assert/strict')
const test = require('node:test')
const { mkdtemp, readdir, readFile, rm, writeFile } = require('node:fs/promises')
const { join } = require('node:path')
const { tmpdir } = require('node:os')
const { writePdfFile } = require('../../../electron/documents/pdf-file.cjs')

async function withDirectory(run) {
  const directory = await mkdtemp(join(tmpdir(), 'vietlatex-pdf-'))
  try { await run(directory) } finally { await rm(directory, { recursive: true, force: true }) }
}

test('saves a PDF and replaces an existing file', () => withDirectory(async directory => {
  const target = join(directory, 'bai-bao.pdf')
  await writeFile(target, 'old')
  const result = await writePdfFile(target, new TextEncoder().encode('%PDF-1.7 new'))
  assert.deepEqual(result, { saved: true, name: 'bai-bao.pdf' })
  assert.equal(await readFile(target, 'utf8'), '%PDF-1.7 new')
  assert.deepEqual(await readdir(directory), ['bai-bao.pdf'])
}))

test('a locked target keeps the old PDF, removes the temporary copy and explains why', () => withDirectory(async directory => {
  const target = join(directory, 'dang-mo.pdf')
  await writeFile(target, 'old')
  const locked = Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' })
  await assert.rejects(
    writePdfFile(target, new TextEncoder().encode('%PDF new'), { rename: async () => { throw locked } }),
    error => /dang-mo\.pdf: tệp đang mở trong ứng dụng khác/.test(error.message) && error.cause === locked,
  )
  assert.equal(await readFile(target, 'utf8'), 'old')
  assert.deepEqual(await readdir(directory), ['dang-mo.pdf'])
}))

test('other write errors are passed through unchanged', () => withDirectory(async directory => {
  const failure = Object.assign(new Error('no space'), { code: 'ENOSPC' })
  await assert.rejects(
    writePdfFile(join(directory, 'a.pdf'), new Uint8Array([1]), { rename: async () => { throw failure } }),
    error => error === failure,
  )
  assert.deepEqual(await readdir(directory), [])
}))
