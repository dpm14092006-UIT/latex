const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const { once } = require('node:events')
const { mkdtemp, readFile, readdir, rm, writeFile } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const test = require('node:test')
const { keepErrorLog } = require('../../../electron/app/log-output.cjs')

const modulePath = require.resolve('../../../electron/app/log-output.cjs')

// Closes the read end of stderr, then lets the child keep logging to it.
async function exitCodeAfterPipeCloses(setup) {
  const child = spawn(process.execPath, ['-e', `${setup}
    process.stdin.once('data', () => {
      let writes = 0
      const timer = setInterval(() => { process.stderr.write('log\\n'); if (++writes === 5) { clearInterval(timer); process.exit(0) } }, 20)
    })
    process.stdout.write('ready')`], { stdio: ['pipe', 'pipe', 'pipe'] })
  const exited = once(child, 'exit')
  await once(child.stdout, 'data')
  child.stderr.destroy()
  await once(child.stderr, 'close')
  child.stdin.write('go')
  return (await exited)[0]
}

test('writing a log line to a closed pipe does not stop the process', async () => {
  assert.notEqual(await exitCodeAfterPipeCloses(''), 0, 'the pipe really is broken without the guard')
  assert.equal(await exitCodeAfterPipeCloses(`require(${JSON.stringify(modulePath)}).ignoreClosedLogOutput()`), 0)
})

async function withLog(t, options) {
  const root = await mkdtemp(join(tmpdir(), 'vietlatex-log-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const printed = []
  const target = { error: (...values) => printed.push(values), warn: (...values) => printed.push(values) }
  const directory = join(root, 'logs')
  keepErrorLog(directory, { target, ...options })
  return { root, directory, target, printed }
}

test('errors reach the log file without document text', async t => {
  const { directory, target, printed } = await withLog(t)
  const failure = Object.assign(new Error('Backend lỗi 422.', { cause: Object.assign(new Error('refused'), { code: 'ECONNREFUSED' }) }), { log: 'SECRET LaTeX log' })
  target.error('Không biên dịch được:', failure)
  try { JSON.parse('SECRET text') } catch (error) { target.warn('Đọc hỏng:', error) }
  const text = await readFile(join(directory, 'main.log'), 'utf8')
  assert.match(text, /error Không biên dịch được: Error: Backend lỗi 422\. \(Error ECONNREFUSED: refused/)
  assert.match(text, /warn Đọc hỏng: SyntaxError\n\s+at /)
  assert.doesNotMatch(text, /SECRET/)
  assert.equal(printed[0][1], failure, 'the console still gets the original values')
})

test('the log rotates and long entries are cut', async t => {
  const { directory, target } = await withLog(t, { maxBytes: 20_000 })
  for (let index = 0; index < 40; index++) target.error(`entry ${index} ${'x'.repeat(20_000)}`)
  assert.deepEqual((await readdir(directory)).sort(), ['main.log', 'main.log.1', 'main.log.2'])
  const sizes = await Promise.all((await readdir(directory)).map(async name => (await readFile(join(directory, name))).length))
  assert.ok(sizes.every(size => size < 30_000), String(sizes))
  assert.match(await readFile(join(directory, 'main.log'), 'utf8'), /entry 39 /)
})

test('an unwritable log folder does not stop the app', async t => {
  const { root, target, printed } = await withLog(t)
  await writeFile(join(root, 'logs'), 'a file is in the way')
  target.error('still printed')
  assert.deepEqual(printed, [['still printed']])
})
