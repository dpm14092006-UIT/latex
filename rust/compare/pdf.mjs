// Runs the app's JavaScript and the Rust port side by side on PDFs: the same
// random steps on two cache folders, which must end up alike and be readable
// by the other one, the helpers of the PDF window, and the reader with a
// stand-in for MinerU.
//   node compare/pdf.mjs [--cases=2000] [--seed=1] [--rounds=0]
// `--rounds=N` measures large PDFs instead.
// Build first: cargo build --release --bins --examples
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { createInterface } from 'node:readline'
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { setTimeout as delay } from 'node:timers/promises'
import console from 'node:console'
import process from 'node:process'
import { Buffer } from 'node:buffer'
import { performance } from 'node:perf_hooks'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(import.meta.url)
const { createPdfCache } = require(join(root, '../electron/documents/pdf-cache.cjs'))
const { createPdfEngine } = require(join(root, '../electron/documents/pdf-engine.cjs'))
const native = require(join(root, `../electron/platform/${process.platform === 'win32' ? 'win' : 'mac'}/pdf-engine.cjs`))
const { defaultBounds, pdfWindowTitle, restorableBounds, toPdfBytes } = require(join(root, '../electron/documents/pdf-window.cjs'))
const option = (name, value) => Number(process.argv.find(arg => arg.startsWith(`--${name}=`))?.split('=')[1] ?? value)
const cases = option('cases', 2000), rounds = option('rounds', 0)
let seed = option('seed', 1)

function random() {
  seed = (seed + 0x6d2b79f5) | 0
  let value = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value
  return ((value ^ (value >>> 14)) >>> 0) / 4294967296
}
const pick = list => list[Math.floor(random() * list.length)]

const oracle = spawn(join(root, 'target/release/examples', `pdf_oracle${process.platform === 'win32' ? '.exe' : ''}`), { stdio: ['pipe', 'pipe', 'inherit'] })
const lines = createInterface({ input: oracle.stdout })[Symbol.asyncIterator]()
async function timed(ask, question) {
  oracle.stdin.write(JSON.stringify({ ask, ...question }) + '\n')
  return JSON.parse((await lines.next()).value)
}
const rust = async (ask, question) => (await timed(ask, question)).answer

let differences = 0
function same(name, question, expected, actual) {
  if (isDeepStrictEqual(actual, expected)) return
  if (++differences <= 12) console.log(`DIFFERENT ${name}\n  question ${JSON.stringify(question)}\n  script ${JSON.stringify(expected)}\n  Rust   ${JSON.stringify(actual)}`.slice(0, 2000))
}

const work = await mkdtemp(join(tmpdir(), 'vietlatex-pdf-compare-'))
const contents = async folder => {
  const files = {}
  for (const name of (await readdir(folder).catch(() => [])).sort()) {
    const text = await readFile(join(folder, name), 'utf8')
    try {
      // The order of the fields has no meaning, and the times differ a little.
      const about = JSON.parse(text)
      files[name] = about?.savedAt ? { ...about, savedAt: 'now' } : about
    } catch { files[name] = text }
  }
  return files
}

async function cache() {
  const tasks = ['a', 'b', 'c', 'D-1', 'e_2', 'f', '../a', 'a.b', '', 'ế', 'x'.repeat(128), 'x'.repeat(129)]
  const keys = ['a', 'b', '0', 'A', 'g'].map(letter => letter.repeat(64)).concat('abc')
  const pdf = () => pick(['%PDF-1.7 ', '%PDF-1.7 ', '%PDF-1.7 ', '%PDX-1.7', '%PDF-', '']) + 'x'.repeat(Math.floor(random() * 40))
  let kept = 0, read = 0
  for (let step = 0, script, folders; step < cases; step++) {
    if (step % 50 === 0) {
      folders = ['script', 'rust'].map(name => join(work, `${name}-${step}`))
      const [maxEntries, maxBytes] = [pick([3, 5, 40]), pick([60, 120, 1000])]
      script = createPdfCache({ directory: folders[0], maxEntries, maxBytes, maxFileBytes: 45 })
      await rust('open', { folder: folders[1], entries: maxEntries, bytes: maxBytes, largest: 45 })
    }
    const task = pick(tasks), kind = pick(['put', 'put', 'put', 'get', 'get', 'retain', 'damage'])
    if (kind === 'put') {
      const question = { task, key: pick(keys), contents: pdf() }
      const expected = await script.put(task, question.key, Buffer.from(question.contents))
      same('put', question, expected, await rust('put', question))
      if (expected) kept++
      // The oldest goes first, so no two may have the same time.
      await delay(2)
    } else if (kind === 'get') {
      const found = await script.get(task)
      if (found) read++
      same('get', { task }, found && { key: found.key, pdf: Buffer.from(found.bytes).toString() }, await rust('get', { task }))
    } else if (kind === 'retain') {
      if (random() < 0.7) continue
      const some = tasks.filter(() => random() < 0.7)
      await script.retain(some)
      await rust('retain', { tasks: some })
    } else {
      const names = Object.keys(await contents(folders[0]))
      if (!names.length || random() < 0.5) continue
      const name = pick(names), change = pick(['', '{', 'null', '{}', '[]', '%PDF-1.7 other', null])
      for (const folder of folders) await (change === null ? rm(join(folder, name)) : writeFile(join(folder, name), change))
    }
    same(`folder after ${kind}`, { task }, await contents(folders[0]), await contents(folders[1]))
    if (step % 50 === 49) {
      // Each reads what the other one wrote.
      const other = createPdfCache({ directory: folders[1] })
      await rust('open', { folder: folders[0], entries: 40, bytes: 1000, largest: 45 })
      for (const task of tasks) {
        const found = await other.get(task)
        same('read of the other', { task }, found && { key: found.key, pdf: Buffer.from(found.bytes).toString() }, await rust('get', { task }))
      }
    }
  }
  console.log(`cache: ${cases} steps, ${kept} PDFs kept, ${read} read`)
}

async function windows() {
  const piece = () => pick(['Luận văn', 'a', ' ', '\n', '\t', '\u0000', '\u0085', '\u00a0', '\u200b', '\u202e', '\u2066', '\u2069', '\u206a', '\ufeff', '\u2028', '\u00ad', '\u200f', '\u2010', '😀', 'ế'.repeat(60), 'x '.repeat(30), 'y'.repeat(118)])
  const number = list => pick([...list, ...list, ...list, null])
  const area = () => ({ x: pick([0, -1280, 1920, 0.5]), y: pick([0, 25, -1080]), width: pick([1920, 1280, 400, 5120, 961, 1001]), height: pick([1040, 300, 2880, 523, 1305]) })
  for (let index = 0; index < cases; index++) {
    const text = Array.from({ length: Math.floor(random() * 7) }, piece).join('')
    same('title', { text }, pdfWindowTitle(text), await rust('title', { text }))
    const data = pick(['', '%PDF', '%PDF-', '%PDF-1', ' %PDF-1', '%pdf-1'])
    let problem = null
    try { toPdfBytes(new Uint8Array(Buffer.from(data))) } catch (error) { problem = error.message }
    same('check', { text: data }, problem, await rust('check', { text: data }))
    const place = { x: number([0, 1800, 1801, -1200, 2000]), y: number([0, 960, 961, -1000]), width: number([800, 200, 199]), height: number([600, 200, 199]) }
    const screens = Array.from({ length: Math.floor(random() * 3) }, area)
    same('visible', { place, screens }, restorableBounds(place, screens) !== null, await rust('visible', { place, screens }))
    const screen = area(), size = defaultBounds(screen)
    same('size', { screen }, [size.width, size.height], await rust('size', { screen }))
  }
  console.log(`window: ${cases} titles, PDFs, places and sizes`)
}

async function reader() {
  const folder = join(work, 'reader'), engine = join(folder, 'mineru-4.4.6'), temporary = join(work, 'temporary')
  const { kit } = native.scripts(join(engine, 'venv'))
  await mkdir(dirname(kit), { recursive: true })
  await mkdir(temporary)
  await copyFile(join(root, 'target/release', `fake-engine${process.platform === 'win32' ? '.exe' : ''}`), kit)
  await writeFile(join(engine, 'ready.json'), '{}')
  const value = depth => depth && random() < 0.6
    ? random() < 0.5 ? Array.from({ length: Math.floor(random() * 4) }, () => value(depth - 1)) : Object.fromEntries(['image_base64', 'type', 'nội dung', 'blocks'].filter(() => random() < 0.5).map(name => [name, value(depth - 1)]))
    : pick([null, true, 0, -3, 1.5, 'x', 'ế😀', ''])
  const page = () => pick([value(3), { page_idx: pick([0, 7, -1, 1.5, '2', null, 1e20]), blocks: value(3) }, { page_idx: 2, blocks: value(4) }])
  const bar = () => pick(['Layout Predict', 'MFR Predict', 'OCR-det', 'OCR-rec', 'ocr-det', 'Other']) + pick([': ', ':', ' ', ':\r', ':\n']) + pick(['50%|## | 4/8 [00:02', '1/2 3/4 [', '10/12', '| 007/9 [x', 'ế 1/1 [']) + pick(['', '\r', '\n'])
  const total = Math.ceil(cases / 20)
  let read = 0
  for (let index = 0; index < total; index++) {
    const result = pick([{ pages: Array.from({ length: Math.floor(random() * 4) }, page) }, { pages: [page()] }, { pages: value(2) }, value(2)])
    const text = random() < 0.1 ? pick(['', '{', 'fail parse', '\ufeff{"pages":[]}', '{"pages":[]} x']) : JSON.stringify(result)
    const bars = Array.from({ length: 1 + Math.floor(random() * 4) }, bar).join('')
    await writeFile(join(engine, 'behave'), text)
    await writeFile(join(engine, 'bars'), bars)
    const pages = pick([1, 30, 31, 36, 37, 1000]), progress = []
    let question = null
    const log = console.error
    console.error = () => {}
    const script = createPdfEngine({ directory: folder, temporary, fetch: null, ask: async asked => { question = asked.message; return 0 }, onProgress: said => progress.push(said) })
    const found = await script.read(Buffer.from('%PDF-1.7'), pages)
    console.error = log
    if (found.pages) read++
    const expected = { pages: found.pages ? found.pages.map(item => ({ ...item, blocks: item.blocks ?? null })) : null, progress, question }
    same('read', { text, bars, pages }, expected, await rust('read', { folder, temporary, pages }))
  }
  same('temporary files', {}, [], await readdir(temporary))
  console.log(`reader: ${total} results, ${read} of them pages`)
}

async function measure() {
  const median = list => list.sort((a, b) => a - b)[list.length >> 1].toFixed(1)
  const key = 'a'.repeat(64)
  for (const megabytes of [0.2, 5, 50]) {
    const pdf = Buffer.alloc(megabytes * 1024 * 1024, 'x')
    pdf.write('%PDF-1.7')
    const file = join(work, 'large.pdf')
    await writeFile(file, pdf)
    const script = createPdfCache({ directory: join(work, 'script') })
    await rust('open', { folder: join(work, 'rust'), entries: 40, bytes: 300 * 1024 * 1024, largest: 60 * 1024 * 1024 })
    const times = { put: [[], []], get: [[], []] }
    for (let round = 0; round < rounds; round++) {
      const task = `t${round % 5}`
      // In turn, and with a pause: a virus scanner reads each new file first.
      const steps = [
        async () => {
          const started = performance.now()
          await script.put(task, key, await readFile(file))
          times.put[0].push(performance.now() - started)
        },
        async () => times.put[1].push((await timed('put-file', { task, key, file })).elapsed),
      ]
      const reads = [
        async () => {
          const started = performance.now()
          await script.get(task)
          times.get[0].push(performance.now() - started)
        },
        async () => times.get[1].push((await timed('get-size', { task })).elapsed),
      ]
      for (const pair of [steps, reads]) {
        if (round % 2) pair.reverse()
        for (const step of pair) {
          await step()
          await delay(150)
        }
      }
    }
    for (const [name, [first, second]] of Object.entries(times)) console.log(`${name} ${megabytes} MB: script ${median(first)} ms, Rust ${median(second)} ms`)
  }
}

try {
  if (rounds) await measure()
  else {
    await cache()
    await windows()
    await reader()
    console.log(differences ? `${differences} differences` : 'no differences')
  }
} finally {
  oracle.stdin.end()
  await rm(work, { recursive: true, force: true, maxRetries: 5 })
}
process.exitCode = differences ? 1 : 0
