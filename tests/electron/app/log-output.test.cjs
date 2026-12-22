const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const { once } = require('node:events')
const test = require('node:test')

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
