// Compiles the same documents with the Go and the Rust backend and a real TeX
// installation, and compares every answer: status, message, log, warnings,
// line positions and the PDF itself.
//
//   cargo build --release --manifest-path rust/Cargo.toml
//   node rust/compare/compile.mjs
//
// With `--rounds=5` it measures instead: each round compiles the valid
// documents from scratch and edited, the two programs taking turns.
import console from 'node:console'
import process from 'node:process'
import { Buffer } from 'node:buffer'
import { createHash } from 'node:crypto'
import { performance } from 'node:perf_hooks'
import { spawn, spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { isDeepStrictEqual, parseArgs } from 'node:util'

const { fetch } = globalThis
const root = resolve(import.meta.dirname, '../..')
const exe = process.platform === 'win32' ? '.exe' : ''
const token = 'compare-token-0123456789abcdef-0123456789'
const rounds = Number(parseArgs({ options: { rounds: { type: 'string', default: '0' } } }).values.rounds)
const encode = (text) => Buffer.from(text).toString('base64')
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

const article = (body, preamble = '') => `\\documentclass{article}\n\\usepackage{fontspec}\n${preamble}\n\\begin{document}\n${body}\n\\end{document}\n`
const bib = '@book{knuth,\n author = {Donald Knuth},\n title = {Sách về TeX},\n publisher = {Nhà xuất bản},\n year = 1984\n}\n@article{an,\n author = {Nguyễn Văn An},\n title = {Tiếng Việt},\n journal = {Tạp chí},\n year = 2020\n}\n'
const paragraph = 'Tiếng Việt có dấu: ổ ữ ặ ệ. '.repeat(20)

/** Name, LaTeX, attached files, and what follows it as an edit. */
const documents = [
  ['one pass', article(`Xin chào. ${paragraph}`)],
  ['references', article(`\\tableofcontents\n\\section{Một}\\label{a}\nXem mục \\ref{b}.\n\\newpage\\section{Hai}\\label{b}\nXem \\ref{a}, trang \\pageref{a}.`), {}, (text) => text.replace('Xem mục', 'Xem lại mục')],
  ['headings and links', article('\\section{Một ế}\n\\href{https://example.com}{x}\n\\section{Hai}', '\\usepackage{hyperref}')],
  ['long table', article(`\\begin{longtable}{|l|p{4cm}|}\n${'a & một hàng dài \\\\ \\hline\n'.repeat(80)}\\end{longtable}`, '\\usepackage{longtable}')],
  ['TikZ on the page', article('\\begin{tikzpicture}[remember picture,overlay]\\draw (current page.north west) -- (current page.south east);\\end{tikzpicture}', '\\usepackage{tikz}')],
  ['BibTeX', article('Theo \\cite{knuth} và \\cite{an}.\n\\bibliographystyle{plain}\n\\bibliography{refs}'), { assets: [['refs.bib', encode(bib)]] }, (text) => text.replace('Theo', 'Xem')],
  ['Biber', article('Theo \\cite{knuth} và \\cite{an}.\n\\printbibliography', '\\usepackage[backend=biber]{biblatex}\n\\addbibresource{refs.bib}'), { assets: [['refs.bib', encode(bib)]] }, (text) => text.replace('Theo', 'Xem')],
  ['remote bibliography', article('\\cite{x}\\printbibliography', '\\usepackage[backend=biber]{biblatex}\n\\addbibresource[location=remote]{http://127.0.0.1:9/a.bib}')],
  ['unknown citation', article('\\cite{khong}\n\\bibliographystyle{plain}\n\\bibliography{refs}'), { assets: [['refs.bib', encode(bib)]] }],
  ['damaged bibliography', article('\\cite{knuth}\n\\bibliographystyle{plain}\n\\bibliography{refs}'), { assets: [['refs.bib', encode(bib.replace('},', '},,,{'))]] }],
  ['image', article('\\includegraphics[width=2cm]{image-1.png}', '\\usepackage{graphicx}'), { images: [['image-1.png', png]] }],
  ['included file', article('\\input{chương/một}\\ref{x}'), { assets: [['chương/một.tex', encode('\\section{Trong tệp}\\label{x}')]] }],
  ['error in an included file', article('\\input{phan/a}'), { assets: [['phan/a.tex', encode('được\n\\khongco')]] }],
  ['unknown command', article('một\n\\khongco{x}\nhai')],
  ['unknown package', article('x', '\\usepackage{goi-khong-co-that}')],
  ['unknown font', article('x', '\\setmainfont{Phông Không Có}')],
  ['unknown image', article('\\includegraphics{image-9.png}', '\\usepackage{graphicx}')],
  ['no end', '\\documentclass{article}\n\\begin{document}\nx'],
  ['not LaTeX', 'xin chào'],
  ['no pages', article('')],
  ['wide line and missing letters', article(`\\hbox to 30cm{rộng}\n中文\n${'x'.repeat(300)}`)],
  ['shell command', article('\\immediate\\write18{echo x > shell.txt}\\IfFileExists{shell.txt}{ran}{refused}')],
  ['writing outside', article('\\newwrite\\f\\immediate\\openout\\f=../vietlatex-escape.txt\\immediate\\write\\f{x}\\immediate\\closeout\\f x')],
  ['duplicate files', article('x'), { assets: [['a.tex', ''], ['A.tex', '']] }],
  ['unsafe file', article('x'), { assets: [['../a.tex', '']] }],
]

async function start(program, name) {
  // One date for the PDFs.
  const environment = { ...process.env, VIETLATEX_API_TOKEN: token, SOURCE_DATE_EPOCH: '1700000000', FORCE_SOURCE_DATE: '1' }
  const child = spawn(program, ['--listen=127.0.0.1:0'], { stdio: ['ignore', 'pipe', 'inherit'], env: environment })
  const line = await new Promise((ready, reject) => {
    child.stdout.once('data', (data) => ready(String(data)))
    child.once('exit', (code) => reject(new Error(`${name} ended with ${code}`)))
  })
  const base = `http://${JSON.parse(line.split('\n')[0]).address}`
  const stopped = new Promise((done) => child.once('exit', done))
  return { name, base, child, stopped, times: new Map() }
}

const headers = { 'x-vietlatex-token': token }
const sha256 = (data) => createHash('sha256').update(data).digest('hex')

/** With `named` the files travel as the app sends them: by hash, and once the backend asks. */
async function compile(backend, [name, latex, files = {}], fresh, named) {
  const contents = new Map()
  const list = (all = []) => all.map(([filename, data]) => {
    if (!named) return { filename, data }
    const bytes = Buffer.from(data, 'base64')
    contents.set(sha256(bytes), bytes)
    return { filename, data: `file:${sha256(bytes)}` }
  })
  const body = JSON.stringify({ latex, images: list(files.images), assets: list(files.assets), fresh })
  const started = performance.now()
  const ask = () => fetch(`${backend.base}/api/compile`, { method: 'POST', headers, body })
  let reply = await ask()
  let missing
  if (reply.status === 409) {
    ({ missing } = await reply.json())
    for (const hash of missing) await fetch(`${backend.base}/api/files/${hash}`, { method: 'PUT', headers, body: contents.get(hash) })
    reply = await ask()
  }
  const data = Buffer.from(await reply.arrayBuffer())
  const elapsed = performance.now() - started
  if (!backend.times.has(name)) backend.times.set(name, [])
  backend.times.get(name).push(elapsed)
  const answer = { missing, status: reply.status, type: reply.headers.get('content-type'), layout: reply.headers.get('x-vietlatex-layout') }
  if (reply.status !== 200) return { ...answer, body: neutral(JSON.parse(data)) }
  const digest = sha256(data)
  const positions = await fetch(`${backend.base}/api/positions/${digest}`, { headers })
  return { ...answer, positions: await positions.text(), size: data.length, pdf: data.toString('latin1') }
}

/**
 * Go names the work directory to TeX, Rust only starts it there. So the paths
 * in the log differ, and with them how much memory TeX counts for its strings.
 */
const neutral = ({ log = '', ...body }) => ({ ...body, log: log
  // TeX breaks its lines after 79 characters, wherever that is.
  .replace(/[\r\n]+/g, '')
  .replace(/(?:[A-Z]:)?[^\s()'"]*viet-latex-\w+[\\/]?/g, '')
  .replace(/\d+ [A-Z]{3} \d{4} \d\d:\d\d/g, 'DATE')
  .replace(/ \d+ (strings|string characters) out of/g, ' $1 out of') })

let failures = 0
function compare(name, want, got) {
  // Go lets Biber fetch it: biblatex does not pass on that it is remote.
  if (name.startsWith('remote') && got.status === 422 && got.body.error.includes('location=remote')) return
  if (isDeepStrictEqual(want, got)) return
  failures++
  const parts = Object.keys({ ...want, ...got }).filter((key) => !isDeepStrictEqual(want[key], got[key]))
  const show = (answer) => parts.map((key) => {
    const [mine, other] = [answer, answer === want ? got : want].map((each) => JSON.stringify(each[key]) ?? '')
    const at = [...mine].findIndex((character, index) => character !== other[index])
    return `${key}: …${mine.slice(Math.max(0, at - 80), at + 160)}`
  }).join('\n    ')
  console.log(`DIFFERENT ${name}\n  Go:   ${show(want)}\n  Rust: ${show(got)}`)
}

const middle = (values) => values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)]

const work = mkdtempSync(join(tmpdir(), 'vietlatex-compare-'))
const backends = []
try {
  const program = join(work, `backend${exe}`)
  const built = spawnSync('go', ['build', '-o', program, './cmd/vietlatex-backend'], { cwd: join(root, 'backend'), stdio: 'inherit' })
  if (built.status) throw new Error('the Go build failed')
  backends.push(await start(program, 'Go'))
  backends.push(await start(join(root, `rust/target/release/vietlatex-backend${exe}`), 'Rust'))
  const [go, rust] = backends
  const environments = await Promise.all(backends.map(async ({ base }) => (await fetch(`${base}/api/environment`, { headers })).json()))
  compare('environment', ...environments)
  if (!environments[0].compiler.available) throw new Error('these comparisons need a TeX installation')
  console.log(environments[0].compiler.version)

  for (const document of rounds ? [] : documents) {
    const [name, latex, files, edit] = document
    // First compile, one from scratch, one answered from the cache, an edit.
    const steps = [[document, false], [document, true], [document, false]]
    if (edit) steps.push([[`${name}, edited`, edit(latex), files], false])
    if (files) steps.push([[`${name}, by hash`, latex, files], false, true])
    for (const [index, [step, ...how]] of steps.entries()) {
      compare(`${step[0]} (${index + 1})`, ...await Promise.all(backends.map((backend) => compile(backend, step, ...how))))
    }
    console.log(`  ${name}`)
  }
  const valid = documents.slice(0, 7)
  for (let round = 0; round < rounds; round++) {
    for (const [name, latex, files] of valid) {
      const edited = latex.replace('\\end{document}', `Thêm ${round}.\n\\end{document}`)
      for (const backend of round % 2 ? [go, rust] : [rust, go]) {
        await compile(backend, [name, latex, files], true)
        await compile(backend, [`${name}, edited`, edited, files], false)
      }
    }
  }
  if (rounds) {
    for (const name of valid.flatMap(([name]) => [name, `${name}, edited`])) {
      const [a, b] = backends.map((backend) => middle(backend.times.get(name)).toFixed(0))
      console.log(`${name.padEnd(28)} Go ${a.padStart(6)} ms   Rust ${b.padStart(6)} ms`)
    }
  }
  for (const backend of backends) {
    const { compiler } = await (await fetch(`${backend.base}/api/health`, { headers })).json()
    const { texPasses, compileFailed, coalesced, cacheHits } = compiler
    console.log(backend.name, JSON.stringify({ texPasses, compileFailed, coalesced, cacheHits }))
    await fetch(`${backend.base}/api/shutdown`, { method: 'POST', headers })
    await backend.stopped
  }
} finally {
  for (const { child, stopped } of backends) {
    child.kill()
    await stopped
  }
  rmSync(work, { recursive: true, force: true, maxRetries: 5 })
}
console.log(failures ? `${failures} differences` : 'no differences')
process.exitCode = failures ? 1 : 0
