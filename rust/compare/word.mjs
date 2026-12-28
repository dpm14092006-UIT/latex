// Converts the same documents with the Go and the Rust backend and a real
// Pandoc, and compares every answer.
//
//   cargo build --release --manifest-path rust/Cargo.toml
//   PANDOC_PATH=<pandoc> node rust/compare/word.mjs
//
// With `--rounds=5` it measures instead, the two programs taking turns.
import { performance } from 'node:perf_hooks'
import { Buffer } from 'node:buffer'
import console from 'node:console'
import { spawn, spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import process from 'node:process'
import { isDeepStrictEqual, parseArgs } from 'node:util'

const { fetch } = globalThis
const root = resolve(import.meta.dirname, '../..')
const exe = process.platform === 'win32' ? '.exe' : ''
const token = 'compare-token-0123456789abcdef-0123456789'
const rounds = Number(parseArgs({ options: { rounds: { type: 'string', default: '0' } } }).values.rounds)
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

const str = (text) => text.split(' ').flatMap((word, index) => (index ? [{ t: 'Space' }] : []).concat({ t: 'Str', c: word }))
const para = (...parts) => ({ t: 'Para', c: parts.flatMap((part) => (typeof part === 'string' ? str(part) : part)) })
const attributes = (id = '') => [id, [], []]
const header = (level, id, text) => ({ t: 'Header', c: [level, attributes(id), str(text)] })
const math = (kind, text) => ({ t: 'Math', c: [{ t: kind }, text] })
const image = { t: 'Image', c: [attributes(), str('hình'), [`data:image/png;base64,${png}`, '']] }
const pageBreak = { t: 'RawBlock', c: ['openxml', '<w:p><w:r><w:br w:type="page"/></w:r></w:p>'] }
const cell = (text, rows = 1, columns = 1) => [attributes(), { t: 'AlignDefault' }, rows, columns, [{ t: 'Plain', c: str(text) }]]
const row = (...cells) => [attributes(), cells]
const table = { t: 'Table', c: [attributes('tab:a'), [null, [para('Bảng số liệu')]], [0, 0].map(() => [{ t: 'AlignLeft' }, { t: 'ColWidthDefault' }]), [attributes(), [row(cell('gộp hai cột', 1, 2))]], [[attributes(), 0, [], [row(cell('gộp hàng', 2), cell('b')), row(cell('c'))]]], [attributes(), []]] }
const cite = (key) => ({ t: 'Cite', c: [[{ citationId: key, citationPrefix: [], citationSuffix: [], citationMode: { t: 'NormalCitation' }, citationNoteNum: 1, citationHash: 0 }], str(`[${key}]`)] })
const document = (...blocks) => ({ 'pandoc-api-version': [1, 23, 1], meta: {}, blocks })
const bibliography = '@book{knuth, author = {Donald Knuth}, title = {Sách về TeX}, publisher = {NXB}, year = 1984}\n@article{an, author = {Nguyễn Văn An}, title = {Tiếng Việt}, journal = {Tạp chí}, year = 2020}\n'
const rich = document(
  header(1, 'sec:mot', 'Mục một'), para('Tiếng Việt có dấu: ổ ữ ặ ệ.', math('InlineMath', 'x^2+\\alpha')),
  { t: 'Para', c: [math('DisplayMath', '\\frac{a}{b}=\\sum_{i=1}^n i')] }, table, pageBreak,
  header(2, 'sec:hai', 'Mục hai'), para(image, { t: 'Note', c: [para('Chú thích')] }),
  para({ t: 'Link', c: [attributes(), str('xem mục một'), ['#sec:mot', '']] }),
  { t: 'BulletList', c: [[para('a')], [para('b'), { t: 'OrderedList', c: [[1, { t: 'Decimal' }, { t: 'Period' }], [[para('c')]]] }]] },
)
const long = document(...Array.from({ length: 1500 }, (_, index) => (index % 25 ? para(`Đoạn ${index}. ${'Tiếng Việt có dấu, câu dài vừa phải. '.repeat(8)}`) : header(2, `sec:${index}`, `Mục ${index}`))))
const cited = (style) => ({ ...document(para('Xem', cite('knuth'), 'và', cite('an'), cite('none'))), _bibliography: bibliography, _citationStyle: style })
const nested = (depth) => Array.from({ length: depth }).reduce((inner) => ({ t: 'BulletList', c: [[inner]] }), para('sâu'))
const broken = (block) => document(block)

/** Name, address and body. The answer to an export of Word is imported again. */
const questions = [
  ...[['rich document', rich], ['long document', long], ['nested lists', document(nested(60))], ['empty document', document()],
    ...['unsrt', 'ieee', 'plain', 'apa', 'other'].map((style) => [`citations ${style}`, cited(style)]),
    ['broken bibliography', { ...cited('ieee'), _bibliography: '@book{a, title = {' }],
    ['raw code', broken({ t: 'RawBlock', c: ['html', '<b>'] })], ['unknown block', broken({ t: 'Unknown' })],
    ['linked image', broken(para({ t: 'Image', c: [attributes(), [], ['https://example.com/a.png', '']] }))],
  ].flatMap(([name, ast]) => [[`${name} to Word`, '/api/word/export', JSON.stringify(ast)], [`${name} to Markdown`, '/api/markdown/export', JSON.stringify(ast)]]),
  ...[['text', '# Mục {#a}\n\nChữ *nghiêng* và **đậm**, `mã`, $x^2$.\n\n- a\n- b\n\n| a | b |\n|---|---|\n| 1 | 2 |\n'], ['raw code', '<script>alert(1)</script>\n\n\\input{secret}\n\n![ảnh](https://example.com/a.png)\n\n---\ntitle: x\n---\n'],
    ['empty', ''], ['long text', 'Tiếng Việt có dấu. '.repeat(20_000)], ['include', '![](C:/Windows/win.ini)\n\n[a]: file:///etc/passwd\n']].map(([name, text]) => [`Markdown ${name}`, '/api/markdown/import', text]),
  ...[['article', '\\documentclass{article}\\begin{document}\\section{Một}\\label{a}Xem \\ref{a}: $x^2$.\\begin{tabular}{ll}a&b\\\\\\end{tabular}\\end{document}'], ['macro', '\\newcommand{\\x}[1]{\\textbf{#1}}\\x{\\x{đậm}}'],
    ['endless macro', '\\newcommand{\\x}{\\x\\x}\\x'], ['include', '\\input{C:/Windows/win.ini}\\input{../secret}\\includegraphics{/etc/passwd}'], ['broken', '\\begin{itemize}\\item a {'], ['blank', ' \n'], ['long', 'Tiếng Việt. \\textbf{đậm}\n\n'.repeat(8000)]].map(([name, text]) => [`LaTeX ${name}`, '/api/latex/parse', text]),
]

async function start(program, name) {
  const child = spawn(program, ['--listen=127.0.0.1:0'], { stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, VIETLATEX_API_TOKEN: token, VIETLATEX_WARM_TEX: 'off', SOURCE_DATE_EPOCH: '1700000000' } })
  const line = await new Promise((ready, reject) => {
    child.stdout.once('data', (data) => ready(String(data)))
    child.once('exit', (code) => reject(new Error(`${name} ended with ${code}`)))
  })
  const stopped = new Promise((done) => child.once('exit', done))
  return { name, base: `http://${JSON.parse(line.split('\n')[0]).address}`, stopped, times: new Map() }
}

async function ask(backend, [name, path, body]) {
  const started = performance.now()
  const response = await fetch(backend.base + path, { method: 'POST', body, headers: { 'x-vietlatex-token': token } })
  const data = Buffer.from(await response.arrayBuffer())
  const times = backend.times.get(name) ?? []
  backend.times.set(name, [...times, performance.now() - started])
  const type = response.headers.get('content-type')
  // Go writes the letters < > & of JSON as escapes, Rust as they are.
  return { status: response.status, type, data, content: type.startsWith('application/json') ? JSON.parse(data) : data }
}

const middle = (times) => [...times].sort((a, b) => a - b)[times.length >> 1]
const work = mkdtempSync(join(tmpdir(), 'vietlatex-word-compare-'))
const backends = []
let differences = 0
try {
  const goProgram = join(work, `backend${exe}`)
  const built = spawnSync('go', ['build', '-trimpath', '-ldflags=-s -w', '-o', goProgram, './cmd/vietlatex-backend'], { cwd: join(root, 'backend'), stdio: 'inherit' })
  if (built.status) throw new Error('go build failed')
  backends.push(await start(goProgram, 'Go'), await start(join(root, 'rust/target/release', `vietlatex-backend${exe}`), 'Rust'))
  const { word } = await (await fetch(`${backends[0].base}/api/environment`, { headers: { 'x-vietlatex-token': token } })).json()
  if (!word.available) throw new Error('no Pandoc')
  console.log(word.version)
  const both = async (question, turn = 0) => {
    const answers = []
    for (const backend of turn % 2 ? [...backends].reverse() : backends) answers[backends.indexOf(backend)] = await ask(backend, question)
    return answers
  }
  for (const question of rounds ? [] : questions) {
    const chain = [question]
    for (const current of chain) {
      const [go, rust] = await both(current)
      if (!isDeepStrictEqual([go.status, go.type, go.content], [rust.status, rust.type, rust.content])) {
        differences += 1
        console.log(`DIFFERENT ${current[0]}`, ...[go, rust].map(({ status, type, data }) => `\n  ${status} ${type} ${data.length} bytes ${data.subarray(0, 300)}`))
      } else console.log(`  ${current[0]}: ${go.status}, ${go.data.length} bytes`)
      if (current[1] === '/api/word/export' && go.status === 200) chain.push([`${question[0]} and back`, '/api/word/import', go.data])
    }
  }
  const measured = questions.filter(([name]) => /^(rich|long) document|citations ieee to Word|long/.test(name))
  if (rounds) {
    const [docx] = await both(measured[2])
    measured.push(['long document from Word', '/api/word/import', docx.data])
    for (const backend of backends) backend.times.clear()
    for (let round = 0; round < rounds; round += 1) for (const question of measured) await both(question, round)
    for (const [name] of measured) {
      const [go, rust] = backends.map((backend) => middle(backend.times.get(name)).toFixed(0).padStart(6))
      console.log(`${name.padEnd(28)} Go ${go} ms   Rust ${rust} ms`)
    }
  }
} finally {
  for (const backend of backends) {
    await fetch(`${backend.base}/api/shutdown`, { method: 'POST', headers: { 'x-vietlatex-token': token } }).catch(() => {})
    await backend.stopped
  }
  rmSync(work, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
}
console.log(differences ? `${differences} differences` : 'no differences')
process.exitCode = differences ? 1 : 0
