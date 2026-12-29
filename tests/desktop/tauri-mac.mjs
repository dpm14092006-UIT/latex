// The app of rust/app on macOS, where no tool can drive its page: a script runs
// in the page and hands its findings over as a file. Real keys, also through
// the Vietnamese Telex keyboard of macOS, come from System Events.
/* global document, window, indexedDB, Image */
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

if (process.platform !== 'darwin') throw new Error('This test is for macOS.')
const root = fileURLToPath(new URL('../..', import.meta.url))
const profile = await mkdtemp(join(tmpdir(), 'vietlatex-tauri-')), saves = join(profile, 'saves')
await mkdir(saves)
const artifacts = join(root, 'artifacts', 'tauri-mac')
await mkdir(artifacts, { recursive: true })

/** What runs in the page before a script: `report` hands a value over. */
function helpers() {
  window.report = value => Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([JSON.stringify(value)])), download: 'report.json' }).click()
  window.until = async (what, find) => {
    for (let round = 0; round < 300; round++) {
      const found = await find()
      if (found) return found
      await new Promise(done => setTimeout(done, 100))
    }
    throw new Error(`${what} did not come`)
  }
  window.problems = []
  window.addEventListener('error', event => window.problems.push(String(event.message)))
  window.addEventListener('unhandledrejection', event => window.problems.push(String(event.reason)))
}
let app
async function open(name, script) {
  const file = join(profile, `${name}.js`), report = join(saves, 'report.json')
  await rm(report, { force: true })
  await writeFile(file, `\n;(${helpers})();window.addEventListener('DOMContentLoaded', () => { (${script})().then(value => report({ value, problems }), error => report({ error: String(error?.stack ?? error), problems })) })\n`)
  const child = spawn(join(root, 'rust/target/debug/vietlatex-app'), [], {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, VIETLATEX_APP_PATH: root, VIETLATEX_USER_DATA: profile, VIETLATEX_TEST_SAVE_FOLDER: saves, VIETLATEX_TEST_SCRIPT: file },
  })
  let output = ''
  for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { output += chunk })
  app = { child, output: () => output, exited: new Promise(done => child.once('exit', done)) }
  for (let round = 0; round < 1200 && !existsSync(report); round++) {
    assert.equal(child.exitCode, null, output)
    await wait(100)
  }
  assert.ok(existsSync(report), `No report from ${name}: ${output}`)
  await wait(200)
  const { value, error, problems } = JSON.parse(await readFile(report, 'utf8'))
  assert.equal(error, undefined, `${error}\n${output}`)
  assert.deepEqual(problems, [])
  return value
}
const ended = async how => {
  const code = await Promise.race([app.exited, wait(25_000).then(() => 'still running')])
  assert.equal(code, 0, `${how}: ${app.output()}`)
}
const events = script => execFileSync('/usr/bin/osascript', ['-e', `tell application "System Events"\n${script}\nend tell`], { encoding: 'utf8', timeout: 60_000 })
const front = () => events(`set frontmost of (first process whose unix id is ${app.child.pid}) to true`)
async function type(text) {
  front()
  await wait(1000)
  // One key at a time, as a person types: a fast burst may overtake the input method.
  events([...text].map(key => `keystroke ${JSON.stringify(key)}\ndelay 0.06`).join('\n'))
  await wait(500)
}

try {
  const first = await open('first', async function () {
    const { until } = window, api = window.desktopAPI
    await until('the editor', () => document.querySelector('.tiptap')?.editor)
    const environment = await api.environment()
    const compile = (text, id) => api.compileLatex(String.raw`\documentclass{article}\usepackage{fontspec}\begin{document}${text}\end{document}`, [], id, [], true)
    const good = await compile('Xin chào', 'smoke'), bad = await compile(String.raw`\nothing`, 'bad')
    const word = await api.convertWord('markdown-export', { 'pandoc-api-version': [1, 23, 1], meta: {}, blocks: [{ t: 'Para', c: [{ t: 'Str', c: 'Chữ' }] }] })
    const canvas = Object.assign(document.createElement('canvas'), { width: 3, height: 2 })
    canvas.getContext('2d').fillRect(0, 0, 3, 2)
    const picture = await new Promise(done => canvas.toBlob(done, 'image/png'))
    const [hash] = await api.storeFile(new Uint8Array(await picture.arrayBuffer()))
    const image = new Image()
    image.src = api.pictures + hash
    await image.decode()
    await api.pdfWindow.show(good.pdf ?? new Uint8Array(), 'Thử')
    const closed = new Promise(done => api.pdfWindow.onClosed(() => done(true)))
    await new Promise(done => setTimeout(done, 1500))
    await api.pdfWindow.close()
    const big = new Uint8Array(10 * 1024 * 1024)
    big.set(new TextEncoder().encode('%PDF-'))
    const started = performance.now()
    await api.pdfCache.put('big', 'a'.repeat(64), big)
    const back = await api.pdfCache.get('big')
    const time = Math.round(performance.now() - started)
    // The math field and drawing of formulas.
    const { editor } = document.querySelector('.tiptap')
    editor.commands.setContent({ type: 'doc', content: [{ type: 'blockMath', attrs: { latex: 'x^2' } }, { type: 'paragraph' }] })
    await until('the formula', () => document.querySelector('.tiptap .katex'))
    editor.commands.focus('end')
    return {
      platform: environment.platform, compiler: environment.compiler.available, word: environment.word.available,
      secure: window.isSecureContext && Boolean(window.crypto.subtle), clipboard: typeof navigator.clipboard?.writeText, database: typeof indexedDB,
      pdf: good.pdf ? String.fromCharCode(...good.pdf.slice(0, 5)) : good.error, failed: !bad.ok && Boolean(bad.error && bad.log),
      text: new TextDecoder().decode(word.bytes).trimEnd(), picture: [image.width, image.height],
      closed: await closed, same: back?.bytes.length === big.length, time, agent: navigator.userAgent,
    }
  })
  const { time, agent, ...found } = first
  console.log(`10 MB to the app and back: ${time} ms; ${agent}`)
  assert.deepEqual(found, {
    platform: 'darwin', compiler: true, word: true, secure: true, clipboard: 'function', database: 'object',
    pdf: '%PDF-', failed: true, text: 'Chữ', picture: [3, 2], closed: true, same: true,
  })
  await type('Plain keys.')
  execFileSync('/usr/sbin/screencapture', ['-x', join(artifacts, 'window.png')])
  // Typed right before the end: the page is asked to save first.
  app.child.kill('SIGTERM')
  await ended('SIGTERM')

  const lines = async function () {
    await window.until('the document', () => document.querySelector('.tiptap')?.editor?.getText().includes('Plain keys.'))
    const { editor } = document.querySelector('.tiptap')
    const text = editor.getText({ blockSeparator: '\n' })
    editor.chain().focus('end').splitBlock().run()
    localStorage.setItem('latex-smoke', 'giữ')
    return text
  }
  assert.match(await open('second', lines), /Plain keys\./)
  const swift = execFileSync('/usr/bin/swift', [join(root, 'tests/support/telex.swift')], { encoding: 'utf8' })
  console.log(swift.trim())
  // The input method starts with its first key and may hand that one over late.
  await type('x')
  events('key code 51')
  await wait(1000)
  await type('Tieengs Vieetj cos daaus, dduwowngf ddi.')
  execFileSync('/usr/sbin/screencapture', ['-x', join(artifacts, 'telex.png')])
  // Quit, as in the menu.
  events(`tell (first process whose unix id is ${app.child.pid}) to keystroke "q" using command down`)
  await ended('Quit')

  const last = await open('third', async function () {
    await window.until('the document', () => document.querySelector('.tiptap')?.editor?.getText().includes('Plain keys.'))
    return { text: document.querySelector('.tiptap').editor.getText({ blockSeparator: '\n' }), kept: localStorage.getItem('latex-smoke') }
  })
  console.log(JSON.stringify(last.text))
  assert.equal(last.text.trim().split('\n').at(-1), 'Tiếng Việt có dấu, đường đi.')
  assert.equal(last.kept, 'giữ')
  app.child.kill('SIGTERM')
  await ended('SIGTERM')
  console.log('Tauri on macOS passed: TeX, Pandoc, pictures, the PDF window, Telex, saving at the end and opening again.')
} catch (error) {
  console.error(app?.output())
  // Readable without signing in to GitHub.
  if (process.env.CI) console.log(`::error::${String(error?.message ?? error).replaceAll('%', '%25').replaceAll('\n', '%0A').slice(0, 3000)}`)
  try { execFileSync('/usr/sbin/screencapture', ['-x', join(artifacts, 'failure.png')]) } catch { /* no screen */ }
  throw error
} finally {
  if (app?.child.exitCode === null) app.child.kill('SIGKILL')
  await rm(profile, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 })
}
