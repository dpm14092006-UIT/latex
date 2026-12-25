// Asks the app's JavaScript and the Rust port the same questions about Zotero,
// Gemini and releases, against one stand-in server on this computer.
//   node compare/net.mjs [--cases=2000] [--seed=1]
// Build first: cargo build --release --examples
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { createInterface } from 'node:readline'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import console from 'node:console'
import process from 'node:process'
import { Buffer } from 'node:buffer'
import { performance } from 'node:perf_hooks'

const { fetch, URL } = globalThis
const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(import.meta.url)
const electron = join(root, '..', 'electron')
const option = (name, value) => Number(process.argv.find(arg => arg.startsWith(`--${name}=`))?.split('=')[1] ?? value)
const cases = option('cases', 2000)
let seed = option('seed', 1)

function random() {
  seed = (seed + 0x6d2b79f5) | 0
  let value = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value
  return ((value ^ (value >>> 14)) >>> 0) / 4294967296
}
const below = count => Math.floor(random() * count)
const pick = list => list[below(list.length)]
const some = (count, make) => Array.from({ length: below(count + 1) }, make)

// The server answers whatever the current question put here.
let reply = () => ({ status: 200, body: '{}' })
let asked = []
const server = createServer((request, response) => {
  const chunks = []
  request.on('data', chunk => chunks.push(chunk)).on('end', () => {
    const body = Buffer.concat(chunks).toString()
    asked.push([request.method, request.url, request.headers['x-goog-api-key'], request.headers['zotero-api-version'], body && JSON.parse(body)])
    const { status, headers, body: answer } = reply(new URL(request.url, 'http://x'))
    response.writeHead(status, headers).end(answer)
  })
})
await new Promise(done => server.listen(0, '127.0.0.1', done))
const address = `http://127.0.0.1:${server.address().port}`

const oracle = spawn(join(root, 'target/release/examples', `net_oracle${process.platform === 'win32' ? '.exe' : ''}`), { stdio: ['pipe', 'pipe', 'inherit'] })
const lines = createInterface({ input: oracle.stdout })[Symbol.asyncIterator]()
async function rust(question) {
  oracle.stdin.write(JSON.stringify(question) + '\n')
  return JSON.parse((await lines.next()).value)
}

const spaces = ['', '', ' ', '\u00a0', '\ufeff', '\n', '\u0085']
const odd = () => pick([null, 0, 5, 10.5, '', ' ', true, false, [], {}, ['a'], 'x'])
const word = () => pick(['Luận văn', 'Đọc sau', 'a', 'Tiếng 😀', 'ISBN', 'x'.repeat(199), '😀'.repeat(101), 'Ä b', 'mục'])
const doi = () => pick(spaces) + pick(['', 'https://doi.org/', 'HTTP://DX.DOI.ORG/', 'doi:', 'DOI : ']) + pick(['10.1/a', '10.1/AB', '10.1/a.b', '10.12/É', '10.1/']) + pick(['', '.', ' ;', ',\ufeff'])
const isbn = () => pick(['978-1-2345-6789-0', '9781234567890', 'ISBN: 123456789x', '1234 5678 9X', '123', 'isbn'])
const maybe = make => (random() < 0.12 ? odd() : make())
const strip = object => Object.fromEntries(Object.entries(object).filter(() => random() > 0.12))

let load
function zoteroQuestion() {
  const fresh = !load || random() < 0.3
  if (fresh) {
    delete require.cache[require.resolve(join(electron, 'integrations/zotero.cjs'))]
    load = require(join(electron, 'integrations/zotero.cjs')).searchZotero
    const item = () => maybe(() => strip({ title: maybe(word), type: 'book', author: [{ family: 'A' }], DOI: maybe(doi), ISBN: maybe(() => (random() < 0.3 ? some(3, () => maybe(isbn)) : isbn())), note: 'private', page: odd() }))
    const items = Array.from({ length: pick([0, 3, 15, 16, 40, 99, 100, 101, 230]) }, item)
    const key = () => pick(['ABCD1234', 'COLLECT1', 'bad', 'abcd1234'])
    const collections = some(5, () => maybe(() => ({ key: key(), [pick(['data', 'x'])]: maybe(() => strip({ key: maybe(key), name: maybe(word), parentCollection: maybe(key) })), name: word() })))
    const tags = some(8, () => maybe(() => ({ [pick(['data', 'tag'])]: maybe(() => pick([word(), { tag: maybe(word) }])) })))
    const total = pick(['yes', 'yes', 'yes', 'no', '', 'many', '1e2', '-5'])
    const wrapped = random() < 0.2
    const broken = random() < 0.1 ? pick([{ status: 403 }, { status: 500 }, { status: 404, body: '{}' }, { status: 200, body: '{' }, { status: 200, body: '{"items":5}' }, { status: 200, body: '"x"' }, { status: 302, headers: { location: '/else' } }, { status: 200, body: Buffer.from([0x5b, 0x22, 0xff, 0x22, 0x5d]) }]) : null
    reply = url => {
      const facet = url.pathname.endsWith('/collections') ? collections : url.pathname.endsWith('/tags') ? tags : null
      if (broken) return broken
      if (facet) return { status: 200, body: JSON.stringify(facet) }
      const start = Number(url.searchParams.get('start'))
      const page = items.slice(start, start + Number(url.searchParams.get('limit')))
      const headers = total === 'no' ? {} : { 'Total-Results': total === 'yes' ? String(items.length) : total }
      return { status: 200, headers, body: JSON.stringify(wrapped ? { items: page } : page) }
    }
  }
  const searchField = pick(['titleCreator', 'doi', 'isbn'])
  const input = {
    query: pick([word, doi, isbn, () => pick(spaces), () => 'x'.repeat(pick([200, 201]))])(), start: pick([0, 0, 1, 15, 30, 100, 1000000, 1000001]),
    collectionKey: pick(['', '', '', 'ABCD1234', 'abcd1234', '../items']), tag: pick(['', '', word(), 'x'.repeat(201)]), searchField,
  }
  const request = (url, init) => fetch(String(url).replace('http://127.0.0.1:23119', address), init)
  return { question: { ask: 'zotero', address, fresh, ...input }, script: () => load(input, request) }
}

const KEY = 'test-key-0123456789-abcdef'
const directory = await mkdtemp(join(tmpdir(), 'vietlatex-net-'))
const { createGemini, preferredModel } = require(join(electron, 'integrations/gemini.cjs'))
const safeStorage = { isEncryptionAvailable: () => true, encryptString: text => Buffer.from(text), decryptString: bytes => bytes.toString() }
const gemini = createGemini({ directory, safeStorage, fetch, api: address })
const list = models => ({ models: models.map(name => ({ name, supportedGenerationMethods: ['generateContent'] })) })
reply = () => ({ status: 200, body: JSON.stringify(list(['models/gemini-2.5-flash'])) })
await gemini.setKey(KEY)

const said = () => pick(['x^2', ' $$x$$ ', '$', '$$', '$x$', '\\[x\\]', '\\(x\\)', '\\[x\\)', '```latex\nx\n```', '```\nx\ny\n``` ', '```a1\nx\n```', '``````', '```\n```', 'NO_FORMULA', '', ' ', '\ufeffx\ufeff', '\u0085x', 'x'.repeat(12000), '😀'.repeat(6001), 'một\n```\nhai\n```'])
const answerBody = () => strip({
  promptFeedback: maybe(() => ({ blockReason: pick([undefined, undefined, undefined, undefined, 'OTHER', '']) })),
  candidates: [strip({ finishReason: pick(['STOP', 'STOP', 'STOP', 'MAX_TOKENS', 'SAFETY']), content: { parts: [0, ...some(2, () => 0)].map(() => strip({ text: said(), thought: pick([undefined, undefined, undefined, true, false]) })) } })],
})
const failure = () => ({ error: strip({ status: pick(['API_KEY_INVALID', 'OTHER']), message: pick(['User location', 'REGION x', 'x']), details: some(2, () => strip({ reason: pick(['API_KEY_INVALID', 'OTHER', '']) })) }) })
const geminiReply = body => {
  const status = random() < 0.75 ? 200 : pick([400, 401, 403, 404, 429, 418, 500, 503])
  const content = random() < 0.04 ? pick(['', '{', '<html>']) : JSON.stringify(status === 200 ? body() : failure())
  reply = () => ({ status, body: content })
}
const png = () => {
  const bytes = Buffer.alloc(pick([32, 33, 60, 60, 60, 60]))
  Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex').copy(bytes)
  bytes.writeUInt32BE(pick([1, 5, 300, 2048, 2048, 2049, 0]), 16)
  bytes.writeUInt32BE(pick([1, 2048, 5]), 20)
  if (random() < 0.1) bytes[below(16)] ^= 1
  return pick([...Array(8).fill(text => text), text => text + '=', text => text.slice(1), text => text + '\n'])(bytes.toString('base64'))
}
const common = { address, key: KEY, model: 'models/gemini-2.5-flash' }
const modelName = () => pick(['models/', 'models/', 'models/', '']) + pick(['gemini', 'Gemini', 'gemma']) + pick(['-2.5', '-2.10', '-3', '-10.0', '']) + pick(['-flash', '-pro', '-FLASH', '']) + pick(['', '', '', '-lite', '-preview', '-001', '-12', '-tts', '-Image', '-latest', '/x'])

const { selectRelease, parseVersion, parseChecksum, isReleaseDownloadUrl, installerName } = require(join(electron, 'app/updater.cjs'))
const version = () => pick(spaces) + pick(['', 'v', 'V', 'vv']) + pick(['0.10.0', '0.9.9', '0.10.1', '1.0.0', '01.2.3', '1.2', '1.2.3.4', '1.2.3-beta', '1234567.1.1', '999999.0.0', '1..2', '+1.2.3', '１.2.3']) + pick(spaces)
const base = 'https://github.com/dpm14092006-UIT/latex/releases/download'
const link = () => pick([base, base, base, 'http://github.com/dpm14092006-UIT/latex/releases/download', 'HTTPS://GitHub.com/dpm14092006-UIT/latex/releases/download', 'https://github.com:443/dpm14092006-UIT/latex/releases/download', 'https://github.com.evil.test/dpm14092006-UIT/latex/releases/download', `${base}/../..`, 'https://github.com/other/latex/releases/download', '//github.com', 'x', ' ' + base, 'https:\\\\github.com\\dpm14092006-UIT\\latex\\releases\\download']) + pick(['/v1/a.exe', '/', '', '/%2e%2e/%2e%2e/x', '?a#b'])
const hash = () => pick(['0123456789abcdef', '0123456789ABCDEF', 'g123456789abcdef']).repeat(4).slice(pick([0, 0, 0, 1]))

const makers = {
  zotero: zoteroQuestion,
  generate() {
    geminiReply(answerBody)
    const input = { action: pick(['academic', 'grammar', 'to-english', 'to-vietnamese', 'abstract', 'explain-error', 'other', 'toString']), text: pick(['a', 'b', 'c', 'đoạn "văn" \\cite{a}', ' ', '\ufeff', '😀'.repeat(10000), '😀'.repeat(10001)]), context: pick(['', '', 'mã', 'x'.repeat(7999) + 'yz']) }
    return { question: { ask: 'generate', ...common, ...input }, script: async () => { const { text, truncated } = await gemini.generate(input); return { text, truncated } } }
  },
  formula() {
    geminiReply(answerBody)
    const input = { data: png(), consent: random() > 0.05 }
    return { question: { ask: 'formula', ...common, ...input }, script: () => gemini.formulaImage(input) }
  },
  models() {
    geminiReply(() => ({ models: some(8, () => maybe(() => strip({ name: maybe(modelName), displayName: maybe(word), supportedGenerationMethods: pick([['generateContent'], ['generateContent'], ['x'], []]) }))) }))
    return { question: { ask: 'models', ...common }, script: () => gemini.models() }
  },
  preferred() {
    const ids = [modelName(), ...some(6, modelName)]
    return { question: { ask: 'preferred', ids }, script: () => preferredModel(ids.map(id => ({ id }))) }
  },
  release() {
    const platform = pick(['win32', 'darwin']), current = pick(['0.9.9', '0.10.0'])
    // Git allows no spaces in a tag.
    const tag = maybe(() => version().replace(/[\s\u0085]/g, '')), parsed = parseVersion(tag)
    const name = installerName(parsed?.join('.') ?? '1.0.0', platform)
    const asset = file => maybe(() => strip({ name: random() < 0.05 ? 'x' : file, size: pick([5, 5, 5, 2 ** 31, 2 ** 31 + 1, 0, -1, 1.5, '5']), browser_download_url: random() < 0.8 ? `${base}/v/${file}` : link() }))
    const release = maybe(() => strip({ tag_name: tag, name: maybe(word), body: maybe(() => 'ghi chú '.repeat(pick([1, 600]))), draft: pick([false, false, false, 0, true]), prerelease: pick([false, false, false, true]), published_at: maybe(() => '2026-12-26T00:00:00Z'), assets: maybe(() => [asset('other'), asset(name), asset(`${name}.sha256`)]) }))
    return { question: { ask: 'release', release, current, platform }, script: () => selectRelease(release, current, platform) }
  },
  version() { const text = version(); return { question: { ask: 'version', text }, script: () => parseVersion(text)?.join('.') ?? null } },
  address() { const text = link(); return { question: { ask: 'address', text }, script: () => isReleaseDownloadUrl(text) } },
  checksum() {
    const file = pick(['a.exe', 'Viet Latex.dmg']), row = () => pick(spaces) + hash() + pick(['  ', ' *', '\t', '', '\u00a0', ' **']) + pick([file, file, 'b', file + '.x', '']) + pick(spaces)
    const text = [row(), ...some(3, row)].join(pick(['\n', '\r\n']))
    return { question: { ask: 'checksum', text, file }, script: () => parseChecksum(text, file) }
  },
}

const sorted = answer => { if (answer?.tags) answer.tags.sort((a, b) => a.localeCompare(b, 'vi')); return answer }
let differences = 0
for (const [name, make] of Object.entries(makers)) {
  const times = { script: 0, rust: 0 }, answers = new Set()
  let accepted = 0
  for (let index = 0; index < cases; index++) {
    const { question, script } = make()
    asked = []
    let started = performance.now(), expected
    try { expected = JSON.parse(JSON.stringify(await script())) } catch (error) { expected = { error: error.message } }
    times.script += performance.now() - started
    const wanted = asked
    asked = []
    started = performance.now()
    const actual = sorted(await rust(question))
    times.rust += performance.now() - started
    if (!expected?.error) accepted++
    answers.add(JSON.stringify(expected))
    const byPath = (a, b) => (a[1] < b[1] ? -1 : 1)
    // Of two requests at once, a failure of one may stop the other on its way.
    const sameRequests = expected?.error || isDeepStrictEqual(asked.sort(byPath), wanted.sort(byPath))
    if (isDeepStrictEqual(actual, expected) && sameRequests) continue
    if (++differences > 12) continue
    const show = value => JSON.stringify(value)?.slice(0, 700)
    console.log(`DIFFERENT ${name}\n  question ${show(question)}\n  script ${show(expected)}\n  Rust   ${show(actual)}${sameRequests ? '' : `\n  asked by script ${show(wanted)}\n  asked by Rust   ${show(asked)}`}`)
  }
  console.log(`${name}: ${cases} cases, ${accepted} accepted, ${answers.size} different answers, script ${times.script.toFixed(0)} ms, Rust ${times.rust.toFixed(0)} ms`)
}
console.log(differences ? `${differences} differences` : 'no differences')
oracle.stdin.end()
server.close()
server.closeAllConnections()
await rm(directory, { recursive: true, force: true })
process.exitCode = differences ? 1 : 0
