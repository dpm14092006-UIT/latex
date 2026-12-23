const test = require('node:test')
const assert = require('node:assert/strict')
const { mkdir, mkdtemp, readFile, readdir, rm, writeFile } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { createPdfEngine } = require('../../../electron/documents/pdf-engine.cjs')
const windows = require('../../../electron/platform/win/pdf-engine.cjs')
const mac = require('../../../electron/platform/mac/pdf-engine.cjs')

const PDF = Buffer.from('%PDF-1.7\n%%EOF')
const RESULT = JSON.stringify({ pages: [{ page_idx: 0, blocks: [{ type: 'equation', content: 'x', image_base64: 'AAAA' }] }] })

// Node stands in for the engine: `script` runs with the arguments the engine would get.
async function withEngine({ script, installed = true, choices = [], ...options }, run) {
  const directory = await mkdtemp(join(tmpdir(), 'vietlatex-pdf-engine-test-'))
  const native = process.platform === 'win32' ? windows : mac
  const root = join(directory, 'engine', 'mineru-4.4.6'), temporary = join(directory, 'temporary')
  const preload = join(directory, 'fake.cjs')
  await mkdir(root, { recursive: true })
  await mkdir(temporary)
  await writeFile(preload, `const args = process.argv.slice(1); try { ${script}; process.exit(0) } catch (error) { console.error(error); process.exit(3) }`)
  if (installed) await writeFile(join(root, 'ready.json'), '{}')
  const asked = [], progress = []
  const engine = createPdfEngine({
    directory: join(directory, 'engine'), temporary, arch: 'test', platformName: 'win32',
    // NODE_OPTIONS makes the Node binary run the fake before it looks for its script.
    env: { ...process.env, NODE_OPTIONS: `--require ${JSON.stringify(preload.replaceAll('\\', '/'))}`, PYTHONPATH: 'elsewhere', MINERU_API_KEY: 'secret' },
    platform: { ...native, scripts: () => ({ python: process.execPath, kit: process.execPath }), uv: { test: { url: 'https://example.invalid/uv', sha256: 'none', member: 'uv' } } },
    fetch: async () => { throw new Error('mất mạng') }, freeBytes: async () => 1e12,
    ask: async question => { asked.push(question); return choices.shift() ?? 0 },
    onProgress: text => progress.push(text),
    ...options,
  })
  const log = console.error
  console.error = () => {}
  try { await run({ engine, root, temporary, asked, progress }) } finally { console.error = log; await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }) }
}
const writeResult = `const { writeFileSync } = require('node:fs'); writeFileSync(args[args.indexOf('-o') + 1], ${JSON.stringify(RESULT)});`

test('reads a PDF offline, reports progress and cleans up', () => withEngine({
  script: `${writeResult}
    const env = process.env
    if (env.PYTHONPATH || env.MINERU_API_KEY || env.HF_HUB_OFFLINE !== '1' || env.MINERU_TELEMETRY_DISABLED !== '1' || args.includes('--remote')) throw new Error('environment')
    process.stderr.write('MFR Predict:  50%|#####     | 4/8 [00:02<00:02,  2.0it/s]')`,
}, async ({ engine, temporary, asked, progress }) => {
  assert.deepEqual(await engine.read(PDF, 3), { status: 'done', pages: [{ page_idx: 0, blocks: [{ type: 'equation', content: 'x' }] }] })
  assert.deepEqual(asked, [])
  assert.ok(progress.includes('Đang đọc PDF: nhận dạng công thức 4/8…'))
  assert.deepEqual(await readdir(temporary), [])
}))

test('a failing or damaged engine falls back to the text layer', async () => {
  await withEngine({ script: `throw new Error('boom')` }, async ({ engine }) => {
    const result = await engine.read(PDF, 1)
    assert.equal(result.status, 'text')
    assert.match(result.reason, /mã 3/u)
  })
  await withEngine({ script: `require('node:fs').writeFileSync(args[args.indexOf('-o') + 1], '{"pages":1}')` }, async ({ engine }) => {
    assert.match((await engine.read(PDF, 1)).reason, /định dạng/u)
  })
})

test('cancel stops the running process and allows another read', () => withEngine({ script: `Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 60000)` }, async ({ engine, temporary }) => {
  const started = Date.now()
  const reading = engine.read(PDF, 1)
  await assert.rejects(engine.read(PDF, 1), /PDF khác/u)
  setTimeout(() => engine.cancel(), 300)
  assert.deepEqual(await reading, { status: 'cancelled' })
  assert.ok(Date.now() - started < 15_000)
  await engine.whenIdle()
  assert.deepEqual(await readdir(temporary), [])
}))

test('a silent engine is stopped', () => withEngine({ script: `Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 60000)`, idleMs: { install: 300, convert: 300 } }, async ({ engine }) => {
  assert.match((await engine.read(PDF, 1)).reason, /không phản hồi/u)
}))

test('asks before installing and before a long read', async () => {
  await withEngine({ script: writeResult, installed: false, choices: [1, 2] }, async ({ engine, asked, root }) => {
    assert.deepEqual(await engine.read(PDF, 1), { status: 'text' })
    assert.deepEqual(await engine.read(PDF, 1), { status: 'cancelled' })
    assert.match(asked[0].detail, /1 GB/u)
    assert.deepEqual(await readdir(root), [])
  })
  await withEngine({ script: writeResult, choices: [1] }, async ({ engine, asked }) => {
    assert.deepEqual(await engine.read(PDF, 120), { status: 'text' })
    assert.match(asked[0].message, /120 trang.*20 phút/u)
  })
})

test('install failures are reported and never leave a ready engine', async () => {
  const bytes = Buffer.from('not the published file')
  const failures = [
    [{}, /Kiểm tra mạng/u],
    // A download that stalls ends by itself.
    [{ idleMs: { install: 50, convert: 1000 }, fetch: (url, { signal }) => new Promise((resolve, reject) => { const alive = setTimeout(resolve, 20_000); signal.addEventListener('abort', () => { clearTimeout(alive); reject(signal.reason) }) }) }, /Kiểm tra mạng/u],
    [{ fetch: async () => ({ ok: false, status: 503 }) }, /HTTP 503/u],
    [{ freeBytes: async () => 1000 }, /2,5 GB/u],
    [{ fetch: async () => ({ ok: true, arrayBuffer: async () => bytes }) }, /mã kiểm tra/u],
  ]
  for (const [options, reason] of failures) await withEngine({ script: writeResult, installed: false, ...options }, async ({ engine, root }) => {
    assert.match((await engine.read(PDF, 1)).reason, reason)
    assert.deepEqual(await readdir(root), [])
  })
})

test('rejects files that are not a PDF and skips machines without an engine', () => withEngine({ script: writeResult }, async ({ engine }) => {
  await assert.rejects(engine.read(Buffer.from('<html>'), 1), /không hợp lệ/u)
  const intel = createPdfEngine({ directory: tmpdir(), arch: 'x64', platform: mac, fetch, ask: assert.fail })
  assert.deepEqual(await intel.read(PDF, 1), { status: 'text' })
}))

test('both platforms pin the installer and every package by hash', async () => {
  for (const [platform, name] of [[windows, 'win32'], [mac, 'darwin']]) for (const [arch, source] of Object.entries(platform.uv)) {
    assert.match(source.sha256, /^[0-9a-f]{64}$/u)
    assert.ok(source.url.startsWith('https://github.com/astral-sh/uv/releases/download/'))
    const lock = await readFile(join(__dirname, '../../../electron/documents/pdf-engine', `${name}-${arch}.txt`), 'utf8')
    const packages = lock.split(/\n(?=\S)/u).filter(Boolean)
    assert.ok(packages.some(item => item.startsWith('mineru==4.4.6')))
    for (const item of packages) assert.match(item, /^\S+==\S+.*--hash=sha256:[0-9a-f]{64}/su)
  }
})
