// Runs every file in tests/ui, a few at a time, so none can be left out of a list.
// `npm run test:ui -- citation spell` runs the files whose names contain a word.
import { spawn } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const jobs = Number(process.env.UI_TEST_JOBS) || Math.min(4, Math.max(2, Math.floor(availableParallelism() / 4)))
const timeoutMs = 240_000
const words = process.argv.slice(2)
const names = readdirSync(`${root}tests/ui`).filter(name => name.endsWith('.mjs') && (!words.length || words.some(word => name.includes(word)))).map(name => name.slice(0, -4)).sort()
if (!names.length) throw new Error(`No file in tests/ui matches: ${words.join(', ')}`)

function run(name, lane) {
  const started = Date.now()
  return new Promise(resolve => {
    const child = spawn(process.execPath, [`tests/ui/${name}.mjs`], {
      cwd: root, timeout: timeoutMs, stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, VIETLATEX_VITE_CACHE: `node_modules/.vite-ui-${lane}` },
    })
    let output = ''
    const read = chunk => { output = (output + chunk).slice(-20_000) }
    child.stdout.on('data', read)
    child.stderr.on('data', read)
    child.once('error', error => { output += error.message })
    child.once('close', (code, signal) => resolve({ name, passed: code === 0, seconds: Math.round((Date.now() - started) / 1000), output: signal ? `${output}\nStopped by ${signal}` : output }))
  })
}

// Logs of a public repository need a sign-in; annotations do not.
function annotate(level, title, text) {
  if (!process.env.GITHUB_ACTIONS) return
  const message = text.trim().slice(-3000).replaceAll('%', '%25').replaceAll('\r', '').replaceAll('\n', '%0A')
  console.log(`::${level} title=${title}::${message}`)
}

const waiting = [...names], failed = []
await Promise.all(Array.from({ length: jobs }, async (_, lane) => {
  for (let name; (name = waiting.shift());) {
    const result = await run(name, lane)
    if (result.passed) console.log(`PASS ${name} (${result.seconds} s)`)
    else failed.push(result)
  }
}))

// A test that only fails beside another one is reported, but does not stop a release.
for (const first of failed) {
  const again = await run(first.name, 0)
  console.log(`${again.passed ? 'PASS on the second run' : 'FAIL'} ${first.name} (${again.seconds} s)\n${(again.passed ? first : again).output.slice(-4000)}`)
  annotate(again.passed ? 'warning' : 'error', `${first.name} ${again.passed ? 'failed once' : 'failed'}`, (again.passed ? first : again).output)
  if (!again.passed) process.exitCode = 1
}
console.log(`${names.length} UI tests, ${failed.length} needed a second run${process.exitCode ? ', some failed' : ''}`)
