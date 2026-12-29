// Compares the Rust code with the Go code it replaces, on the same input.
//
//   node rust/compare/compare.mjs [--cases=20000] [--seed=1]
//
// Needs Go, and the Rust release build:
//   cargo build --release --bins --examples
import { Buffer, isUtf8 } from 'node:buffer'
import { createHash } from 'node:crypto'
import { spawn, spawnSync } from 'node:child_process'
import console from 'node:console'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import { delimiter, join, resolve } from 'node:path'
import process from 'node:process'
import { createInterface } from 'node:readline'
import { isDeepStrictEqual } from 'node:util'
import { constants, crc32, deflateRawSync, gzipSync, gunzipSync } from 'node:zlib'

const root = resolve(import.meta.dirname, '../..')
const option = (name, fallback) => Number(process.argv.find((item) => item.startsWith(`--${name}=`))?.split('=')[1] ?? fallback)
const cases = option('cases', 20_000)
const seed = option('seed', 1)
const exe = process.platform === 'win32' ? '.exe' : ''
const work = mkdtempSync(join(tmpdir(), 'vietlatex-compare-'))
let failures = 0

function fail(what, go, rust) {
  failures += 1
  if (failures <= 20) console.error(`DIFFERENT ${what}\n  Go:   ${JSON.stringify(go)}\n  Rust: ${JSON.stringify(rust)}`)
}

// ---------------------------------------------------------------- functions

let state = seed >>> 0 || 1
function random(limit) {
  state ^= state << 13
  state >>>= 0
  state ^= state >>> 17
  state ^= state << 5
  state >>>= 0
  return state % limit
}
const pick = (items) => items[random(items.length)]
const many = (limit, make) => Array.from({ length: random(limit) }, make)

const strings = ['""', '"a"', '"Tiếng Việt"', '"e\u0302\u0301"', '"\\u00e1"', '"\\ud83d\\ude00"', '"\\ud83d"', '"\\ude00x"', '"\\ud83d\\u0041"', '"\\ud83d\\ud83d\\ude00"', '"\\n\\/\\\\"', '"\u007f\u2028"', '"\\u0000\\b"']
const scalars = [...strings, 'null', 'true', 'false', '0', '-0', '-1.5e+3', '1E5']
const broken = ['"\\x"', '"\\u12"', '"\t"', '01', '-', '1.', '+1', 'nul', 'True', 'NaN']
const text = () => (random(60) ? pick(strings) : pick(broken))
const space = () => pick(['', '', '', ' ', '\n', '\t\r', '\u00a0', '\v'].slice(0, random(200) ? 6 : 8))
function value(depth) {
  const kind = depth > 4 ? 0 : random(6)
  if (kind === 4) return `[${space()}${many(4, () => value(depth + 1)).join(',')}${space()}]`
  if (kind === 5) return object(['a', 'b', 'data', 'filename'], depth + 1)
  return random(60) ? pick(scalars) : pick(broken)
}
function file(depth) {
  return random(20) ? object(['filename', 'data', 'Data', 'FILENAME', 'x'], depth + 1, (key) => (key === 'x' || !random(30) ? undefined : text())) : random(3) ? 'null' : value(depth + 1)
}
function object(keys, depth, special = () => undefined) {
  const members = many(5, () => {
    const key = pick(keys)
    return `${space()}"${key}"${space()}:${space()}${special(key) ?? value(depth)}${space()}`
  })
  return `{${members.join(',')}}`
}
function request() {
  // Go lets data of an earlier list with the same key show through; the Rust
  // version does not, so each list appears at most once.
  const lists = [pick(['images', 'Images', 'image\u017f']), pick(['assets', 'a\u017fsets'])].filter(() => random(3))
  const members = [
    ...many(4, () => { const key = pick(['latex', 'latex', 'LATEX', 'fresh', 'fre\u017fh', 'id', 'x']); return `${space()}"${key}":${key === 'id' || key === 'x' || !random(20) ? value(1) : key.startsWith('fre') ? pick(['true', 'false', 'null']) : text()}` }),
    ...lists.map((key) => `"${key}"${space()}:${random(20) ? `[${many(4, () => file(1)).join(',')}]` : value(1)}`),
  ].sort(() => random(3) - 1)
  return `${space()}${random(15) ? `{${members.join(',')}}` : value(0)}${space()}${random(15) ? '' : pick(['{}', ',', 'x', '1', '"'])}`
}
/** Cuts, repeats or changes a few bytes, so broken UTF-8 and syntax appear. */
function damage(text) {
  const bytes = Buffer.from(text)
  if (random(3) || !bytes.length) return bytes
  for (let count = 1 + random(3); count; count -= 1) bytes[random(bytes.length)] = pick([0x22, 0x5c, 0x7b, 0x7d, 0x5b, 0x5d, 0x2c, 0x3a, 0x00, 0x1f, 0xe1, 0xbb, 0xed, 0xa0, 0xff, 0xf0, 0x20, random(256)])
  return random(4) ? bytes : bytes.subarray(0, random(bytes.length + 1))
}
const origin = () => many(6, () => pick(['http', 'https', 'HTTP', ':', '//', 'localhost', 'LocalHost', '127.0.0.1', '[::1]', '::1', ':80', ':', ':x', '@', '/', '?', '#', '.', 'evil.com', 'null', '%31', ' ', '\u0000', 'ſ', '\\'])).join('')
const near = () => `${pick(['http://', 'https://', 'HTTP://', 'http:/', 'ftp://'])}${pick(['localhost', 'LOCALHOST', '127.0.0.1', '[::1]', '::1', '127.0.0.01', '[::01]'])}${pick(['', ':', ':1', ':65536', ':0x1', ':-1', '/', ':80/', '?', '.'])}`
const steps = () => [[random(4), random(5)], ...Array.from({ length: 5 + random(40) }, () => pick([[0, 0], [0, 0], [0, 0], [1, random(12)], [1, random(12)], [2, random(12)], [3, random(5)], [4, 0], [5, 0], random(12) ? [0, 0] : [6, 0]]))]

function questions() {
  const list = []
  const ask = (name, input) => list.push([name, Buffer.from(input)])
  for (const depth of [9_999, 10_000, 10_001]) {
    ask('compile-request', `${'['.repeat(depth)}${']'.repeat(depth)}`)
    ask('compile-request', `{"x":${'['.repeat(depth - 1)}${']'.repeat(depth - 1)}}`)
  }
  for (let index = 0; index < cases; index += 1) {
    ask('compile-request', damage(request()))
    // Sizes around the 64-byte limit both programs use for this question.
    ask('limited-request', damage(`{"latex":"${'x'.repeat(random(60))}"${random(3) ? '}' : ''}${' '.repeat(random(40))}${random(4) ? '' : 'x'}`))
    ask('origin', random(2) ? origin() : near())
  }
  for (let index = 0; index < cases / 20; index += 1) {
    ask('error-body', Array.from({ length: 1 + random(20) }, () => String.fromCodePoint(pick([random(0x100), random(0xd800), 0x2028, 0x2029, 0x1f600, 60, 62, 38]))).join(''))
    ask('durations', JSON.stringify(Array.from({ length: pick([0, 1, 2, 3, 19, 20, 21, 255, 256, 257, 600]) }, () => random(5e9))))
    ask('queue', JSON.stringify(steps()))
    ask('workers', JSON.stringify(memorySamples()))
    ask('safe-path', assetPath())
    ask('safe-path', assetPath())
    for (const name of ['validate', 'compile-key']) ask(name, JSON.stringify(assetsQuestion()))
    ask('latex-error', texOutput())
    ask('word-archive', archive())
    ask('word-archive', archive())
    ask('word-restore', JSON.stringify({ AST: pandocDocument(), Docx: zip([['word/document.xml', wordXml(), {}]]).toString('base64') }))
    ask('doi', many(4, () => pick([' ', 'doi:', 'DOI: ', 'https://doi.org/', 'http://DX.doi.org/', 'https://', '\u00a0', '\u0085'])).join('') + pick(['10.1000/', '10.123/', '10.1234567890/', '10.1234/', '']) + many(8, () => pick(['a', 'ế', '(', ')', ';', '%', '?', '#', '[', '<', '\\', '"', "'", '*', '!', '+', '&', '=', ':', ',', '|', '^', '`', '~', '\u00a0', '\v', '\n', 'x'.repeat(290)])).join(''))
    ask('print-year', `${pick(['@article{', '@ Article (', '@book{', '@ARTICLE{\n', ''])}${pick(['Doe', 'Đỗ', '', 'a_b'])}${pick(['_', '-', ''])}${pick(['2020', '1850', '2021', '20', ''])}${pick([',', ' ,', ''])} ${many(4, () => pick(['title={The year = 2019, x},', 'leapyear={2020},', 'xế year={2020}', '\u00a0'])).join('')}${pick(['year', 'Year', 'YEAR\n'])}${pick(['=', ' = ', ' ', '\u00a0='])}${pick(['{2020}', '"2020"', '2020', '{ 2020 }', '{2020', '{}', '"', '+202', '-202', '{2021}', '{20 20}', '2020\n', '{\u00a02020}'])}${pick([',', '}', ''])}`)
    ask('word-exported', JSON.stringify(exportedDocument()))
    ask('seed-key', JSON.stringify(seedQuestion()))
    ask('positions', synctex())
    ask('positions', synctex())
    ask('layout', layoutQuestion())
    ask('layout', layoutQuestion())
  }
  const MiB = 1 << 20
  for (let index = 0; index < 40; index += 1) {
    ask('pdf-cache', JSON.stringify(storeSteps([0, 1], 45, index % 2 ? [1, 2] : [1, MiB, 5 * MiB, 11 * MiB, 32 * MiB - 1, 32 * MiB])))
    ask('seed-store', JSON.stringify(storeSteps([0, 0, 1, 1, 2], 12, [0, 1, 4 * MiB - 1, 4 * MiB, 4 * MiB + 1])))
    ask('position-store', JSON.stringify(storeSteps([0, 1], 45, index % 2 ? [0, 1, 2] : [1, MiB, 5 * MiB, 11 * MiB, 32 * MiB - 1, 32 * MiB])))
  }
  for (const count of ['', ' 3 ', '+2', '0', '-1', '9', '2.5', 'x', '99999999999999999999']) for (const adaptive of ['', '0', '1']) ask('worker-setting', JSON.stringify({ VIETLATEX_COMPILE_WORKERS: count, VIETLATEX_ADAPTIVE_WORKERS: adaptive }))
  for (const folder of workFolders()) ask('auxiliary', folder)
  for (const question of commands()) ask('command', JSON.stringify(question))
  // Go lists the places of macOS inside searchXeLatex, together with the search.
  if (process.platform === 'win32') for (const question of environments()) ask('candidates', JSON.stringify(question))
  for (const question of lookups()) ask('look-up', JSON.stringify(question))
  return list
}

const storeSteps = (kinds, keys, sizes) => Array.from({ length: 80 }, () => [pick(kinds), random(keys), pick(sizes)])

function memorySamples() {
  const MiB = 2 ** 20
  const free = () => pick([0, 1, 255 * MiB, 256 * MiB - 1, 256 * MiB, 750 * MiB, 1000 * MiB - 1, 1000 * MiB, 1500 * MiB, 2500 * MiB, 4000 * MiB, random(5000) * MiB])
  let sample = [random(9), free()]
  // Memory mostly stays where it is, so the limit really moves.
  return [[random(20), free()], ...Array.from({ length: 40 }, () => (sample = random(4) ? sample : [random(9), free()]))]
}

function seedQuestion() {
  const name = () => many(3, () => pick(['a', 'b/', 'ế', '.', 'x.sty', 'y.CLS', 'z.bst', '.png', '\\'])).join('')
  return { Latex: many(5, () => pick(['\\begin{document}', '\\begin{document', 'x', 'ế\n', '\\usepackage{a}'])).join(''), Files: [...new Set(many(5, name))].map((file) => [file, pick(['', '1', 'ế'])]) }
}

/** A ZIP archive of [name, data, header fields that differ from the usual]. */
function zip(files) {
  const bodies = []
  const directory = []
  let offset = 0
  for (const [name, content, fields] of files) {
    const data = Buffer.from(content)
    const { method = 8, flags = 0, creator = 20, attributes = 0, size = data.length, crc = crc32(data), zip64 = false, descriptor = flags & 8 ? [0x08074b50, crc, 0, 0] : [] } = fields
    const body = method === 8 ? deflateRawSync(data) : data
    const packed = fields.packed ?? body.length
    const title = Buffer.from(name, 'latin1')
    const extra = Buffer.alloc(zip64 ? 20 : 0)
    if (zip64) {
      extra.writeUInt32LE(0x00100001)
      extra.writeBigUInt64LE(BigInt(size), 4)
      extra.writeBigUInt64LE(BigInt(packed), 12)
    }
    const header = Buffer.alloc(46)
    header.write('PK\x01\x02', 'latin1')
    header.writeUInt16LE(creator, 4)
    header.writeUInt16LE(flags, 8)
    header.writeUInt16LE(method, 10)
    header.writeUInt32LE(crc, 16)
    header.writeUInt32LE(zip64 ? 0xffffffff : packed, 20)
    header.writeUInt32LE(zip64 ? 0xffffffff : size, 24)
    header.writeUInt16LE(title.length, 28)
    header.writeUInt16LE(extra.length, 30)
    header.writeUInt32LE(attributes, 38)
    header.writeUInt32LE(offset, 42)
    directory.push(header, title, extra)
    const local = Buffer.alloc(30)
    local.write('PK\x03\x04', 'latin1')
    local.writeUInt16LE(title.length, 26)
    const after = Buffer.alloc(4 * descriptor.length)
    descriptor.forEach((value, index) => after.writeUInt32LE(value, 4 * index))
    const whole = Buffer.concat([local, title, body, after])
    bodies.push(whole)
    offset += whole.length
  }
  const end = Buffer.alloc(22)
  end.write('PK\x05\x06', 'latin1')
  end.writeUInt16LE(files.length, 10)
  end.writeUInt32LE(directory.reduce((sum, part) => sum + part.length, 0), 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...bodies, ...directory, end])
}

const entryName = () => random(4) ? `${random(1000)}.xml` : pick(['a', 'A', 'a/', 'b/', '\u00e1', '\u00c1', '', '/', '../a', 'a/../b', 'a//b', '.', 'a\\b', 'c:', 'a\n', 'a\0', 'word/', '...'])
const entryFields = () => random(3) ? {} : pick([{ method: 0 }, { method: 12 }, { flags: 8 }, { flags: 8, method: 0 }, { flags: 1 }, { zip64: true }, { flags: 8, descriptor: [1, 2, 3] }, { flags: 8, descriptor: [] }, { crc: 0 }, { crc: 1 }, { size: random(40) }, { packed: random(60) }, { size: 2 ** 32 - 1 }, { size: 64 << 20 }, { method: 0, size: 0 }, { creator: pick([0, 3, 10, 11, 14, 19]) << 8, attributes: pick([0xa1ff0000, 0x41ed0000, 0x10, 0x81a40000]) }])

function archive() {
  let data = zip(Array.from({ length: random(5) }, () => [entryName(), pick(['', 'x', 'Tiếng Việt', 'a'.repeat(random(3000))]), entryFields()]))
  if (!random(4)) data = Buffer.concat([Buffer.alloc(random(80), pick(['x', 'PK'])), data])
  if (!random(4)) data = Buffer.concat([data, Buffer.alloc(random(40), pick(['x', 'PK\x05\x06']))])
  if (!random(6)) data = data.subarray(0, random(data.length + 1))
  // Mostly the directory at the end, where every byte means something.
  for (let count = random(3) ? 0 : 1 + random(3); count && data.length; count -= 1) data[random(4) ? data.length - 1 - random(Math.min(data.length, 90)) : random(data.length)] = random(2) ? random(256) : pick([0, 1, 255])
  return data
}

function wordXml() {
  const label = () => pick(['sec:a', 'tab-b', 'x_1', 'có dấu', 'a b', '', '&amp;', '&#97;', '&x;', 'x'.repeat(99 + random(3))])
  const part = (depth) => pick([
    () => `<w:bookmarkStart w:id="1" w:name="${label()}"/>`,
    () => `<w:pStyle w:val="${pick(['Heading1', 'Heading2', 'TableCaption', 'MyTableCaption', 'Normal', ''])}"/>`,
    () => `<w:br${pick(['', ' w:type="page"', ' type="page"', ' w:type="column"', ' w:type="page" type="page"'])}/>`,
    () => (depth > 3 ? 'chữ' : `<w:p>${parts(depth + 1)}</w:p>`),
    () => (depth > 3 ? '' : `<w:tbl>${parts(depth + 1)}</w:tbl>`),
    () => pick(['<!-- <w:p> -->', '<![CDATA[<w:p>]]>', '&lt;', '<?x y?>', ' ']),
  ])()
  const parts = (depth) => many(6, () => part(depth)).join('')
  const xml = `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="w">${Array.from({ length: 3 }, () => parts(0)).join('')}</w:document>`
  if (random(8)) return xml
  return random(2) ? xml.slice(0, random(xml.length)) : xml.replace(pick(['</w:p>', '<w:p>', '</w:tbl>']), pick(['', '</w:x>']))
}

function pandocDocument() {
  const block = (depth) => pick([
    () => ({ t: 'Header', c: [1, ['old', [], []], []] }),
    () => ({ t: 'Table', c: [['', [], []], depth > 2 ? [] : blocks(depth + 1)] }),
    () => ({ t: 'RawBlock', c: ['openxml', '<w:p><w:r><w:br w:type="page"/></w:r></w:p>'] }),
    () => ({ t: 'Div', c: [['', [], []], depth > 2 ? [] : blocks(depth + 1)] }),
    () => pick([{ t: 'Header' }, { t: 'Header', c: [1] }, { t: 'Table', c: [] }, { t: 'Header', c: [1, []] }, { t: 'RawBlock', c: 1 }]),
  ])()
  const blocks = (depth) => many(5, () => block(depth))
  return pick([{ blocks: blocks(0) }, { blocks: blocks(0) }, blocks(0)])
}

/** At most one mistake: which of several Go reports is chance. */
function exportedDocument() {
  const source = pick([`data:image/png;base64,${Buffer.from('\x89PNG\r\n\x1a\nx', 'latin1').toString('base64')}`, 'data:image/jpeg;base64,/9j/', 'data:image/jpeg;base64,/9g=', 'data:image/png;base64,/9j/', 'data:image/png;base64,', 'data:image/png;base64,iVBORw0KGgo', 'data:image/PNG;base64,/9j/', ' data:image/png;base64,', 'https://a/b.png', '', null, 1, `data:image/jpeg;base64,/9j/${'A'.repeat(pick([614396, 614392, 614400]))}`])
  let block = pick([
    { t: 'Image', c: [0, [], [source, '']] },
    { t: 'Image', c: [0, [], [source]] },
    pick([{ t: 'Image', c: [0, [source]] }, { t: 'Image' }, { t: 'Image', c: [0, 0, []] }, { t: 'Image', c: { 2: [source] } }]),
    { t: 'RawBlock', c: [pick(['openxml', 'html']), pick(['<w:p><w:r><w:br w:type="page"/></w:r></w:p>', '<b>'])] },
    pick([{ t: 'RawInline', c: [] }, { t: 'RawBlock' }, { t: ['RawBlock'] }, { T: 'RawBlock' }, { t: 'Str', c: 'RawBlock' }]),
  ])
  if (!random(12)) block = Array(pick([29, 30, 31])).fill({ t: 'Image', c: [0, [], ['data:image/jpeg;base64,/9j/']] })
  for (let depth = random(5); depth; depth -= 1) block = random(2) ? [1, block, null] : { t: 'Div', c: [block, 1.5] }
  return { blocks: [block] }
}

const assetPath = () => Array.from({ length: 1 + random(3) }, () => pick(['a', 'hình ế', 'con', 'Aux ', 'com1', 'LPT¹', 'com0', 'conın$', 'nul', 'ſ', 'document', '..', '.', '', 'x~1', 'x~y', 'a\u0001', 'a:b', 'C:', '\\\\s', 'x'.repeat(185 + random(20))])).join(pick(['/', '/', '/', '//', '\\'])) + pick(['.tex', '.tex', '.PNG', '.jpeg', '.pdf', '.bib', '.exe', '', '.', ' ', '.tex ', '/', '.a.csv'])

function assetsQuestion() {
  const png = '\x89PNG\r\n\x1a\n'
  const encode = (text) => Buffer.from(text, 'latin1').toString('base64')
  const data = () => pick([encode(png), encode(png + 'x'), encode('\xff\xd8\xff'), encode('\xff\xd8\xff\xe0x'), encode('a'), encode('ab'), '', 'QUJ=', 'QUI', 'QUI=\n', 'QU-_', 'Q===', encode(png).slice(0, 9)].slice(0, random(3) ? 6 : 13))
  const images = many(4, () => ({ filename: pick(['image-1.png', 'image-2.png', 'image-3.jpg', 'image-44.jpg', 'image-x.png', 'image-1.PNG'].slice(0, random(4) ? 4 : 6)), data: data() }))
  // Mostly right, so that more than the first file is looked at.
  const honest = images.map((image) => (random(4) ? { ...image, data: encode(image.filename.endsWith('png') ? png : '\xff\xd8\xff') } : image))
  const assets = many(4, () => ({ filename: random(8) ? pick(['a.tex', 'A.TEX', 'b/c.bib', 'ế.png', 'Ế.png', 'image-1.png', 'IMAGE-3.jpg', 'x.csv']) : assetPath(), data: data() }))
  return { latex: many(3, () => pick(['x', 'ế', '\n'])).join(''), images: honest, assets }
}

function texOutput() {
  const line = () => pick(['This is XeTeX, Version 3.14', './document.tex:12: Undefined control sequence.', 'document.tex:x', './chương.tex:3: Lỗi', `l.${random(99)} \\khongco`, 'html.5', 'ếl.7 x', '! LaTeX Error: File `a.sty\' not found.', '! Emergency stop.', ' ! x', 'CANNOT FIND it', 'ſtyle', "I couldn't open database file a.bib", 'I found no \\citation commands---while', 'LaTeX Warning: Citation `x\' on page 1 undefined on input line 3.', 'LaTeX Warning: Citation `dài', "mà' on page 2 undefined", 'LaTeX Warning: There were undefined citations.', 'LaTeX Warning: Reference `y\' undefined', '', 'ế'.repeat(random(40))])
  const text = Array.from({ length: random(30) }, () => line() + pick(['\n', '\n', '\r\n'])).join('')
  return damage(random(12) ? text : `${'ế'.repeat(10_600 + random(100))}\n${text}`)
}

/** SyncTeX data with records that are almost right, sometimes cut short. */
function synctex() {
  const end = pick(['\n', '\n', '\r\n'])
  const number = () => pick([0, 1, 2, 3, 7, 40, random(60_000), '007'])
  const height = () => pick(['=', 0, -5, 6_578_176, 7_364_608, 789_382, 1_578_762, 1_578_763, random(60) * 789_381, `-${random(9e6)}`])
  const record = () => `${pick(['x', 'x', 'k', 'g', '$', '[', '(', 'v', 'h', 'r', ')', ' '])}${pick([1, 1, 1, 1, 2, '01', ''])}${pick([',', ',', ',', ',', ',', ';'])}${number()}${pick(['', '', ',3', ',-1', ','])}:${pick([0, -9, 55, '', '-'].slice(0, random(9) ? 3 : 5))},${height()}${pick(['', '', ':1,2', ' ', 'x'])}`
  const line = () => pick([record, record, record, record, record, record, record, record, record, record, () => pick(['', '!55', ']', ')', '\xff', 'Unit:2', 'Unit:0.5', 'Unit:-1', 'Unit:x', 'Y Offset:0', 'Y Offset:-9000000', 'Y Offset:', '}', `{${pick([1, 2, '-3', '+4', 'x', ''])}`, 'Input:2:document.tex', 'Input:9'])])()
  const input = pick(['Input:1:document.tex', 'Input:1:C:\\a b\\document.tex', 'Input:1:/tmp/ế/document.tex', 'Input:1:a\\b/document.tex', 'Input:1:document.texx', 'Input:01:document.tex'].slice(0, random(9) ? 4 : 6))
  const pages = Array.from({ length: 1 + random(4) }, (_, index) => [`{${index + 1}`, ...many(40, line), `}${index + 1}`].join(end)).join(end)
  const text = Buffer.from([`SyncTeX Version:1`, input, pages].join(end) + pick(['', end]))
  const split = random(text.length)
  const whole = random(4) ? gzipSync(text, { level: 1 }) : Buffer.concat([gzipSync(text.subarray(0, split)), gzipSync(text.subarray(split))])
  if (!random(12)) return Buffer.concat([whole, Buffer.from('rubbish after the end')])
  if (random(12)) return whole
  const cut = whole.subarray(0, random(whole.length))
  // Go believes a unit or offset that breaks off, Rust does not.
  // The end of a page counts for Rust also as the very last byte that can be unpacked, which Go does not get.
  return cut.length > 18 && /(?:^|\n)[UY}][^\n]*$/.test(gunzipSync(cut, { finishFlush: constants.Z_SYNC_FLUSH }).toString('latin1')) ? whole : cut
}

/** A document and a log that names its lines, separated with a zero byte. */
function layoutQuestion() {
  const names = ['tabular', 'tabular*', 'tabularx', 'longtable', 'longtable*', 'table', 'table*', 'equation', 'align*', 'gather', 'figure', 'figure*', 'quote']
  const source = many(14, () => many(4, () => pick([`\\begin{${pick(names)}}`, `\\end{${pick(names)}}`, '\\includegraphics{a}', '\\[', '\\]', '$$', 'chữ', '漢', ' ', '\u2003', '→'])).join('')).join('\n')
  const lines = () => `${pick(['in paragraph at lines ', 'detected at line ', 'at line', 'outline ', ''])}${random(16)}${pick(['', '', `--${random(20)}`, `--${random(400)}`, '--', '-3', '00000009'])}`
  const size = () => pick(['1.5', '23.55', '10', '0', '0.0', '.', '1.2.3', '5.', '.5', '123456789012345678', '1234567890123456789', ''])
  // Blocks that newer Unicode versions leave alone: Go and Rust know different ones.
  const glyph = () => pick(['漢', 'ế', '→', '😀', 'a', '\u0301', '\u200b', '\ufe0f', '\u00a0', '\u2028', '\ue000', '\ufffd', '漢字', String.fromCodePoint(pick([0x80 + random(0x480), 0x4e00 + random(0x5000)]))])
  const log = many(12, () => pick([
    () => `Overfull \\${pick(['h', 'h', 'v', 'x'])}box (${size()}pt too ${pick(['wide', 'high', 'long'])})${pick([' ', '', 'ế'.repeat(165 + random(12))])}${lines()}`,
    () => `Missing character: There is no ${glyph()}${pick([' ', ' ', ''])}(U+0) in font x!`,
    () => pick(['Underfull \\hbox', 'Overfull \\hbox (1.', 'chữ']),
  ])() + pick(['\n', '\n', '\n', '\r\n', ' '])).join('')
  return Buffer.concat([Buffer.from(source), Buffer.from([0]), damage(log)])
}

function workFolders() {
  const outside = join(work, 'outside')
  mkdirSync(outside)
  writeFileSync(join(outside, 'secret.aux'), 'x')
  const folders = Array.from({ length: 30 }, (_, index) => {
    const folder = join(work, 'aux', `mục ${index}`)
    for (const inner of ['', 'a', 'a/b.aux', 'chương']) {
      mkdirSync(join(folder, inner), { recursive: true })
      for (const name of ['document.aux', 'x.TOC', '.out', 'a.b.bbl', 'a.log', 'aux', 'ế.lof', 'z.aux.txt', 'trang ~1.nav']) if (random(2)) writeFileSync(join(folder, inner, name), `${name}${random(9)}`)
    }
    if (random(2)) symlinkSync(outside, join(folder, 'link'), 'junction')
    return folder
  })
  return [...folders, join(work, 'missing')]
}

/** Commands that end in every way there is, some with a helper left behind. */
function commands() {
  const helper = join(root, `rust/target/release/process-helper${exe}`)
  const folder = join(work, 'thư mục ~1 100%')
  mkdirSync(folder, { recursive: true })
  const notProgram = join(work, `text${exe}`)
  writeFileSync(notProgram, 'text')
  const command = (Arguments, more) => ({ Executable: helper, Arguments: Arguments.map(String), Directory: '', Timeout: 60_000, Cancel: 0, Limit: 4 << 20, ...more })
  const piece = () => pick(['a', ' ', '"', '\\', '\\\\', '\\"', '%PATH%', '$x', '*', 'ế', '😀', '\t', "'", '^', '&', '|', '<', '~', '--', '/'])
  return [
    ...[0, 1, 2, 7, 127, 128, 200, 255].map((code) => command(['exit', code])),
    ...(process.platform === 'win32' ? [65_535, 65_536, -1, -1_073_741_819].map((code) => command(['exit', code])) : []),
    ...[0, 1, 15, 16, 17, 70_000].flatMap((size) => [0, 1].flatMap((code) => [0, 16, 100_000].map((Limit) => command(['print', size, 16, code], { Limit })))),
    ...Array.from({ length: 60 }, () => command(['arguments', ...many(5, () => many(6, piece).join(''))])),
    command(['directory'], { Directory: folder }),
    command(['directory'], { Directory: join(work, 'missing') }),
    command(['stdin']),
    command(['console']),
    command(['stuck'], { Timeout: 400 }),
    command(['sleep', 60_000], { Timeout: 200 }),
    command(['stuck'], { Cancel: 300 }),
    command(['tree', 2, 'wait', 'hold'], { Directory: folder, Cancel: 400 }),
    command(['tree', 1, 'exit', 'quiet'], { Directory: folder }),
    command(['tree', 1, 'exit', 'hold'], { Directory: folder }),
    command([], { Executable: 'no-such-program-here' }),
    command([], { Executable: join(work, 'missing', 'program') }),
    command([], { Executable: notProgram }),
    command(['--version'], { Executable: 'node' }),
  ]
}

function environments() {
  const drive = join(work, 'drive')
  for (const name of ['2019', '2024', '2026', '0000', '999', '20261', 'texmf-local', '２０２６']) mkdirSync(join(drive, 'texlive', name), { recursive: true })
  const place = () => pick(['', 'C:\\Program Files', 'C:\\Người dùng\\AppData\\Local', drive])
  return Array.from({ length: 200 }, () => ({ LOCALAPPDATA: place(), ProgramFiles: place(), APPDATA: place(), SystemDrive: pick([drive, join(work, 'missing')]) }))
}

function lookups() {
  const names = ['tool', 'tool.exe', 'TOOL.EXE', 'tool.cmd', 'tool.txt', 'a.b', 'a.b.exe', 'thư mục', 'công cụ.exe', 'không có']
  const folders = Array.from({ length: 6 }, (_, index) => join(work, 'path', `mục ${index}`))
  for (const folder of folders) {
    mkdirSync(folder, { recursive: true })
    for (const name of names.filter((name) => name !== 'TOOL.EXE' && !random(3))) {
      if (random(4)) {
        writeFileSync(join(folder, name), 'x')
        chmodSync(join(folder, name), random(3) ? 0o755 : 0o644)
      } else mkdirSync(join(folder, name), { recursive: true })
    }
  }
  return Array.from({ length: 1000 }, () => ({
    ORACLE_NAME: pick([...names, '']),
    PATH: many(5, () => pick([...folders, join(work, 'missing')])).join(delimiter),
    PATHEXT: pick(['', '.COM;.EXE;.BAT;.CMD', '.exe', 'EXE;.cmd', '.CMD;.EXE;', '.txt']),
    // Go looks in the current folder first otherwise; the Rust version never does.
    NoDefaultCurrentDirectoryInExePath: '1',
  }))
}

function answers(program, args, input) {
  return new Promise((done, reject) => {
    const child = spawn(program, args, { stdio: ['pipe', 'pipe', 'inherit'] })
    const lines = []
    createInterface({ input: child.stdout }).on('line', (line) => lines.push(JSON.parse(line)))
    child.on('error', reject)
    child.on('close', (code) => (code ? reject(new Error(`${program} ended with ${code}`)) : done(lines)))
    child.stdin.end(input)
  })
}

async function compareFunctions(go, rust) {
  const list = questions()
  const input = list.map(([name, bytes]) => `${JSON.stringify([name, bytes.toString('base64')])}\n`).join('')
  const [want, got] = await Promise.all([answers(go, [], input), answers(rust, [], input)])
  if (want.length !== list.length || got.length !== list.length) throw new Error('an answer is missing')
  const summary = {}
  list.forEach(([name, bytes], index) => {
    const entry = (summary[name] ??= { cases: 0, accepted: 0, outcomes: new Set() })
    entry.cases += 1
    entry.outcomes.add(JSON.stringify(want[index]))
    if (want[index]) entry.accepted += 1
    if (!isDeepStrictEqual(want[index], got[index])) fail(`${name} ${isUtf8(bytes) ? JSON.stringify(bytes.toString()) : `base64:${bytes.toString('base64')}`}`, want[index], got[index])
  })
  for (const [name, { cases: count, accepted, outcomes }] of Object.entries(summary)) console.log(`${name}: ${count} cases, ${accepted} accepted, ${outcomes.size} different answers`)
}

// --------------------------------------------------------------------- HTTP

const token = 'compare-0123456789abcdef0123456789abcdef'

async function start(program) {
  const child = spawn(program, ['--listen=127.0.0.1:0'], { env: { ...process.env, VIETLATEX_API_TOKEN: token, VIETLATEX_PARENT_PID: String(process.pid), VIETLATEX_WARM_TEX: 'off' }, stdio: ['ignore', 'pipe', 'ignore'] })
  const line = await new Promise((done, reject) => {
    child.on('exit', () => reject(new Error(`${program} did not start`)))
    createInterface({ input: child.stdout }).once('line', done)
  })
  return { child, port: Number(JSON.parse(line).address.split(':').at(-1)), stopped: new Promise((done) => child.on('exit', (code) => done(code))) }
}

/** Sends exact bytes on a kept connection, as the app does, and returns what matters of the answer. */
function send(port, head, body = '') {
  return new Promise((done) => {
    const socket = connect(port, '127.0.0.1')
    const parts = []
    socket.on('data', (part) => {
      parts.push(part)
      const text = Buffer.concat(parts)
      const split = text.indexOf('\r\n\r\n')
      const length = /\r\ncontent-length: (\d+)/i.exec(text.subarray(0, split).toString())?.[1]
      if (split > 0 && (head[0].startsWith('HEAD') || text.subarray(9, 12).toString() === '204' || text.length >= split + 4 + Number(length))) socket.destroy()
    })
    socket.on('error', () => {})
    socket.on('close', () => {
      const text = Buffer.concat(parts).toString()
      const split = text.indexOf('\r\n\r\n')
      const [status = '', ...lines] = text.slice(0, split).split('\r\n')
      const headers = Object.fromEntries(lines.map((item) => [item.slice(0, item.indexOf(':')).toLowerCase(), item.slice(item.indexOf(':') + 1).trim()]))
      const kept = ['content-type', 'content-length', 'cache-control', 'retry-after', 'allow', 'x-content-type-options', 'location']
      done({ status: status.split(' ')[1], headers: Object.fromEntries(kept.filter((name) => headers[name] !== undefined).map((name) => [name, headers[name]])), body: text.slice(split + 4) })
    })
    socket.write(head.join('\r\n') + '\r\n\r\n')
    socket.write(body)
  })
}

const auth = `X-Vietlatex-Token: ${token}`
const call = (line, body, headers = [auth]) => [line, [`${line} HTTP/1.1`, 'Host: 127.0.0.1', ...headers, ...(body === undefined ? [] : [`Content-Length: ${Buffer.byteLength(body)}`])], body ?? '']
const chunked = (line, body) => [`${line} (chunked)`, [`${line} HTTP/1.1`, 'Host: 127.0.0.1', auth, 'Transfer-Encoding: chunked'], Buffer.concat([...(body.length ? [Buffer.from(`${Buffer.byteLength(body).toString(16)}\r\n`), Buffer.from(body), Buffer.from('\r\n')] : []), Buffer.from('0\r\n\r\n')])]
const mib = (count) => Buffer.alloc(count * 1024 * 1024, 0x20)

const helloHash = createHash('sha256').update('hello').digest('hex')
const naming = (...assets) => JSON.stringify({ latex: 'x', images: [{ filename: 'image-1.png', data: `file:${helloHash}` }], assets: assets.map((hash, index) => ({ filename: `${index}.tex`, data: `file:${hash}` })) })
const namesMore = naming('0'.repeat(64), helloHash, '0'.repeat(64))

/** Requests both programs can answer without TeX, Pandoc or the network. */
const requests = [
  ...['/', '/api', '/api/', '/api/health/', '/api/Health', '/api/positions/', '/api/positions/a/b', '/api/nothing'].map((path) => call(`GET ${path}`)),
  ...['GET', 'PUT', 'DELETE', 'HEAD', 'OPTIONS'].flatMap((method) => ['/api/compile', '/api/word/import', '/api/word/export', '/api/markdown/import', '/api/markdown/export', '/api/latex/parse', '/api/doi', '/api/shutdown'].map((path) => call(`${method} ${path}`))),
  ...['POST', 'PUT', 'DELETE', 'OPTIONS'].flatMap((method) => ['/api/health', '/api/environment', '/api/positions/abc'].map((path) => call(`${method} ${path}`, ''))),
  call('GET /api/positions/abc'),
  call(`GET /api/positions/${'0'.repeat(64)}`),
  call('GET /api/health', undefined, []),
  call('GET /api/health', undefined, ['X-Vietlatex-Token: ']),
  call('GET /api/health', undefined, [`${auth}x`]),
  call('GET /api/health', undefined, ['X-Vietlatex-Token: wrong', auth]),
  call('GET /api/health', undefined, [auth, 'Origin: http://evil.com']),
  call('GET /api/health', undefined, ['Origin: null']),
  call('GET /nothing', undefined, []),
  call('POST /api/compile', '{}', []),
  ...['', 'null', '[]', '{', '{}', '{"latex":" \\n\\u00a0\\u2003"}', '{"LATEX":"x","latex":" "}', '{"latex":5}', '{"latex":""} {}', '{"latex":""}x', '{"latex":"","images":{}}', '{"latex":"\\ud800', '\ufeff{}'].flatMap((body) => [call('POST /api/compile', body), chunked('POST /api/compile', body)]),
  ...['GET', 'HEAD', 'POST', 'DELETE', 'OPTIONS'].map((method) => call(`${method} /api/files/abc`)),
  ...['', 'a/b', 'abc', '..%2Fx', 'A'.repeat(64), helloHash].map((name) => call(`PUT /api/files/${name}`, 'other')),
  call('POST /api/compile', namesMore),
  call(`PUT /api/files/${helloHash}`, 'hello', []),
  call(`PUT /api/files/${helloHash}`, mib(10)),
  call(`PUT /api/files/${helloHash}`, mib(11)),
  chunked(`PUT /api/files/${helloHash}`, mib(11)),
  chunked(`PUT /api/files/${helloHash}`, 'hello'),
  call(`PUT /api/files/${helloHash}`, 'hello'),
  call('POST /api/compile', namesMore),
  // Found now, but it is no picture.
  call('POST /api/compile', naming(helloHash)),
  call('POST /api/compile', `{"latex":"${'x'.repeat(800 * 1024 + 1)}"}`),
  call('POST /api/compile', `{"latex":"${'ế'.repeat(300_000)}"}`),
  call('POST /api/compile', Buffer.concat([Buffer.from('{}'), mib(56)])),
  chunked('POST /api/compile', Buffer.concat([Buffer.from('{}'), mib(56)])),
  chunked('POST /api/compile', Buffer.concat([Buffer.from('{x'), mib(56)])),
  ...['', '[]', '{', '{"doi":1}', '{"doi":"x"} 1'].map((body) => call('POST /api/doi', body)),
  call('POST /api/doi', `{"doi":"${'x'.repeat(4096)}"}`),
  chunked('POST /api/doi', `{"doi":"${'x'.repeat(4096)}"}`),
  chunked('POST /api/doi', `{} ${' '.repeat(4096)}x`),
  ...['', '{', '{} {}', '{"a":1,}'].map((body) => call('POST /api/word/export', body)),
  call('POST /api/word/import', mib(26)),
  chunked('POST /api/word/import', mib(26)),
  call('POST /api/markdown/import', mib(33)),
  call('POST /api/markdown/export', mib(33)),
  call('POST /api/latex/parse', mib(1)),
  chunked('POST /api/latex/parse', mib(1)),
]

async function compareHttp(goProgram, rustProgram) {
  const [go, rust] = await Promise.all([start(goProgram), start(rustProgram)])
  try {
    for (const [name, head, body] of requests) {
      const [want, got] = await Promise.all([send(go.port, head, body), send(rust.port, head, body)])
      if (!want.status || !isDeepStrictEqual(want, got)) fail(`${name} ${JSON.stringify(String(body).slice(0, 40))}`, want, got)
    }
    const [name, head, body] = call('POST /api/shutdown', '{}')
    const [want, got] = await Promise.all([send(go.port, head, body), send(rust.port, head, body)])
    if (!isDeepStrictEqual(want, got)) fail(name, want, got)
    const codes = await Promise.all([go.stopped, rust.stopped])
    if (codes[0] !== codes[1]) fail('exit code', ...codes)
    console.log(`http: ${requests.length + 1} requests`)
  } finally {
    go.child.kill()
    rust.child.kill()
  }
}

// ---------------------------------------------------------------------- run

function build(output, target, overlay) {
  const result = spawnSync('go', ['build', ...(overlay ? ['-overlay', overlay] : []), '-o', output, target], { cwd: join(root, 'backend'), stdio: 'inherit' })
  if (result.status) throw new Error('the Go build failed')
  return output
}

try {
  // The overlay adds the oracle to the Go build without touching `backend/`.
  const overlay = join(work, 'overlay.json')
  writeFileSync(overlay, JSON.stringify({ Replace: {
    [join(root, 'backend/internal/service/oracle_export.go')]: join(root, 'rust/compare/go/oracle_export.go'),
    [join(root, 'backend/cmd/vietlatex-oracle/main.go')]: join(root, 'rust/compare/go/main.go'),
  } }))
  const goOracle = build(join(work, `oracle${exe}`), './cmd/vietlatex-oracle', overlay)
  const goBackend = build(join(work, `backend${exe}`), './cmd/vietlatex-backend')
  const release = join(root, 'rust/target/release')
  await compareFunctions(goOracle, join(release, `examples/oracle${exe}`))
  await compareHttp(goBackend, join(release, `vietlatex-backend${exe}`))
} finally {
  rmSync(work, { recursive: true, force: true, maxRetries: 5 })
}
console.log(failures ? `${failures} differences (seed ${seed})` : `no differences (seed ${seed})`)
process.exitCode = failures ? 1 : 0
