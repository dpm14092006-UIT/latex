import assert from 'node:assert/strict'
import test from 'node:test'
import { Schema } from '@tiptap/pm/model'
import { createPdfTextIndex } from '../../../src/services/pdf/PdfPageText.js'
import { measurePdfPlaceholder, pdfBitmapSize, PDF_CANVAS_BYTES } from '../../../src/services/pdf/PdfCanvasBudget.js'
import {
  buildPageText,
  findNormalizedMatch,
  itemAtOffset,
  locateInDocument,
  normalizeForMatch,
  normalizeWithMap,
  textAroundPoint,
} from '../../../src/services/pdf/PdfTextSync.js'

const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: { group: 'block', content: 'inline*' },
    heading: { group: 'block', content: 'inline*' },
    text: { group: 'inline' },
    math: { group: 'inline', inline: true, atom: true },
  },
  marks: { bold: {} },
})
const paragraph = (...content) => schema.node('paragraph', null, content.map(part => typeof part === 'string' ? schema.text(part) : part))

test('normalization strips Vietnamese diacritics, case and punctuation', () => {
  assert.equal(normalizeForMatch('Định lý Pythagore: “Đường chéo” — đẹp!'), 'dinh ly pythagore duong cheo dep')
  assert.equal(normalizeForMatch('  Phương   trình\n\tbậc hai  '), 'phuong trinh bac hai')
  assert.equal(normalizeForMatch('Ở ĐÂY'), 'o day')
})

test('normalization undoes hyphenation, soft hyphens and ligatures', () => {
  assert.equal(normalizeForMatch('trans-\nformation'), 'transformation')
  assert.equal(normalizeForMatch('trans-  \n  formation'), 'transformation')
  assert.equal(normalizeForMatch('hy­phen'), 'hyphen')
  assert.equal(normalizeForMatch('ﬁnal ﬂow eﬀect'), 'final flow effect')
  // An ordinary hyphen in the middle of a line separates words on both sides.
  assert.equal(normalizeForMatch('well-known'), 'well known')
})

test('normalizeWithMap points every character back to its source', () => {
  const raw = 'Ấn  Độ'
  const { text, map } = normalizeWithMap(raw)
  assert.equal(text, 'an do')
  assert.equal(raw[map[3]], 'Đ')
  assert.equal(map.length, text.length)
})

const findInPages = (texts, snippet, options) => findNormalizedMatch(texts.map(text => normalizeForMatch(text)), snippet, options)

const pages = [
  'Chương 1 Giới thiệu. Bài viết này trình bày phương pháp giải phương trình bậc hai bằng cách hoàn thành bình phương.',
  'Chương 2 Ví dụ. Xét phương trình x bằng không. Ta áp dụng công thức nghiệm tổng quát cho phương trình bậc hai với hệ số thực.',
  'Kết luận. Phương pháp hoàn thành bình phương cho ta một cách nhìn hình học về nghiệm của phương trình.',
]

test('finds the page of a draft snippet despite diacritics and case', () => {
  const match = findInPages(pages, 'ta ap dung CONG THUC nghiem tong quat cho phuong trinh')
  assert.equal(match.page, 2)
  assert.equal(match.unique, true)
  assert.ok(match.score > .9)
  const text = normalizeForMatch(pages[1])
  // The window is grown over every shared neighbouring word.
  assert.equal(text.slice(match.index, match.index + match.length), 'ta ap dung cong thuc nghiem tong quat cho phuong trinh')
  assert.equal(match.score, 1)
})

test('tolerates LaTeX output differences around the snippet', () => {
  // The draft has extra words the PDF does not (e.g. a math atom rendered differently).
  const match = findInPages(pages, 'Xét phương trình $x^2 = 0$ ẩn. Ta áp dụng công thức nghiệm tổng quát cho phương trình bậc hai')
  assert.equal(match.page, 2)
})

test('handles hyphenated words in the PDF text', () => {
  const pdfPages = ['Mở đầu', 'Định lý về sự hội tụ của dãy số thực bị chặn và đơn đi-\nệu được chứng minh dưới đây.']
  const match = findInPages(pdfPages, 'dãy số thực bị chặn và đơn điệu được chứng minh')
  assert.equal(match.page, 2)
})

test('prefers a unique window when the start of a snippet repeats', () => {
  // "hoàn thành bình phương" occurs on pages 1 and 3; "cách nhìn hình học" only on page 3.
  const match = findInPages(pages, 'hoàn thành bình phương cho ta một cách nhìn hình học')
  assert.equal(match.page, 3)
  assert.equal(match.unique, true)
})

test('ambiguous snippets fall back to the occurrence nearest the hint', () => {
  const repeated = ['đây là đoạn lặp lại giống nhau', 'khác', 'đây là đoạn lặp lại giống nhau']
  const first = findInPages(repeated, 'đây là đoạn lặp lại giống nhau')
  assert.equal(first.page, 1)
  assert.equal(first.unique, false)
  assert.ok(first.score < .6)
  assert.equal(findInPages(repeated, 'đây là đoạn lặp lại giống nhau', { nearPage: 3 }).page, 3)
})

test('returns null when nothing reasonable matches', () => {
  assert.equal(findInPages(pages, 'hoàn toàn không liên quan gì đến tài liệu này cả'), null)
  assert.equal(findInPages(pages, ''), null)
  assert.equal(findInPages(pages, 'ta'), null)
  assert.equal(findInPages([], 'phương trình bậc hai'), null)
  // Words exist but never consecutively.
  assert.equal(findInPages(pages, 'kết luận ví dụ chương giới thiệu'), null)
})

test('locateInDocument maps a PDF snippet to draft positions', () => {
  const doc = schema.node('doc', null, [
    schema.node('heading', null, [schema.text('Giới thiệu')]),
    paragraph('Bài viết này trình bày ', schema.text('phương pháp', [schema.marks.bold.create()]), ' giải phương trình bậc hai.'),
    paragraph('Ta áp dụng công thức ', schema.node('math'), ' nghiệm tổng quát cho phương trình bậc hai với hệ số thực.'),
  ])
  const hit = locateInDocument(doc, 'nghiem tong quat cho phuong trinh bac hai voi he so thuc')
  assert.ok(hit)
  assert.equal(doc.textBetween(hit.from, hit.to), 'nghiệm tổng quát cho phương trình bậc hai với hệ số thực')
  // Across a formatting boundary, with PDF hyphenation.
  const second = locateInDocument(doc, 'Bài viết này trình bày phương pháp giải phương trình bậc hai')
  assert.equal(doc.textBetween(second.from, second.to), 'Bài viết này trình bày phương pháp giải phương trình bậc hai')
  const hyphen = locateInDocument(doc, 'trình bày phương pháp giải phương trình bậc hai')
  assert.ok(hyphen && doc.textBetween(hyphen.from, hyphen.to).startsWith('trình bày'))
  assert.equal(locateInDocument(doc, 'không hề có trong bản thảo này đâu nhé'), null)
})

test('locateInDocument handles hyphenated PDF snippets and repeated text', () => {
  const doc = schema.node('doc', null, [
    paragraph('Một đoạn văn lặp lại ở đây.'),
    paragraph('Phép biến đổi Fourier rời rạc được dùng rộng rãi.'),
    paragraph('Một đoạn văn lặp lại ở đây.'),
  ])
  const hit = locateInDocument(doc, 'Phép biến đổi Fou-\nrier rời rạc được dùng')
  assert.equal(doc.textBetween(hit.from, hit.to), 'Phép biến đổi Fourier rời rạc được dùng')
  const repeated = locateInDocument(doc, 'Một đoạn văn lặp lại ở đây')
  assert.ok(repeated.score < 1)
})

test('page text from pdf.js items keeps line structure and item offsets', () => {
  const items = [
    { str: 'Định lý', x: 10, y: 10, width: 50, height: 10, hasEOL: false },
    { str: ' về hội', x: 60, y: 10, width: 50, height: 10, hasEOL: false },
    { str: ' tụ của', x: 110, y: 10, width: 40, height: 10, hasEOL: true },
    { str: 'dãy đơn đi-', x: 10, y: 24, width: 80, height: 10, hasEOL: true },
    { str: 'ệu số thực', x: 10, y: 38, width: 70, height: 10, hasEOL: false },
  ]
  const page = buildPageText(items)
  assert.equal(page.text, 'dinh ly ve hoi tu cua day don dieu so thuc')
  const index = page.text.indexOf('dieu')
  assert.equal(itemAtOffset(page.itemStarts, page.map[index]), 3)
  assert.equal(itemAtOffset(page.itemStarts, page.map[page.text.indexOf('thuc')]), 4)
})

test('textAroundPoint returns about twelve words around the click', () => {
  const words = Array.from({ length: 30 }, (_, index) => `từ${index}`)
  const items = []
  for (let line = 0; line < 3; line += 1) {
    items.push({ str: words.slice(line * 10, line * 10 + 10).join(' '), x: 0, y: line * 20, width: 300, height: 12, hasEOL: true })
  }
  // Middle of line 2 (words 10..19), roughly over word 15.
  const snippet = textAroundPoint(items, 165, 26)
  const picked = snippet.split(' ')
  assert.equal(picked.length, 12)
  assert.ok(picked.includes('từ15'))
  assert.ok(picked.includes('từ10') && picked.includes('từ20'))
  assert.equal(textAroundPoint([], 10, 10), '')
  assert.equal(textAroundPoint(items, 5000, 5000), '')
})

test('textAroundPoint joins hyphenated line ends', () => {
  const items = [
    { str: 'dãy số đơn đi-', x: 0, y: 0, width: 100, height: 10, hasEOL: true },
    { str: 'ệu hội tụ', x: 0, y: 14, width: 60, height: 10, hasEOL: false },
  ]
  assert.equal(textAroundPoint(items, 20, 18), 'dãy số đơn điệu hội tụ')
})

test('normalized search preserves fallback score and stable nearest-page ties', () => {
  const snippet = 'phương trình vi phân có nghiệm duy nhất'
  const text = normalizeForMatch(snippet)
  const result = findNormalizedMatch([text + ' ' + text, '', text], snippet, { nearPage: 2 })
  assert.deepEqual(result, { page: 1, pageIndex: 0, index: 0, length: text.length, unique: false, score: 1 / 3 })
})

function mockPdf(numPages) {
  const stats = { active: 0, peak: 0, calls: [] }
  const pdf = {
    numPages,
    async getPage(number) {
      stats.calls.push(number)
      return {
        getViewport: () => ({ width: 600, height: 800, transform: [1, 0, 0, -1, 0, 800] }),
        async getTextContent() {
          stats.peak = Math.max(stats.peak, ++stats.active)
          await Promise.resolve()
          stats.active--
          return { items: [{ str: 'Nội dung riêng của trang số ' + number, transform: [1, 0, 0, 12, 20, 400] }] }
        },
      }
    },
  }
  return { pdf, stats }
}

test('page index limits concurrent extraction, evicts geometry, reuses page strings and recovers evicted matches', async () => {
  const { pdf, stats } = mockPdf(100)
  const index = createPdfTextIndex(pdf)
  assert.equal((await index.find('nội dung riêng của trang số 2', 1, () => true)).match.page, 2)
  assert.equal(stats.peak, 3)
  assert.equal(stats.calls.length, 101, '100 page texts and one evicted geometry')
  assert.equal(stats.calls.at(-1), 2)
  assert.equal((await index.find('nội dung riêng của trang số 2', 1, () => true)).match.page, 2)
  assert.equal(stats.calls.length, 101)
  assert.equal((await index.getPage(2)).items[0].y, 390.4)
})

test('obsolete search stops reading and rejected page extractions can retry', async () => {
  const { pdf, stats } = mockPdf(100)
  const index = createPdfTextIndex(pdf)
  let current = true
  const result = index.find('tìm những từ trong PDF', 1, () => current)
  current = false
  assert.equal(await result, null)
  assert.equal(stats.calls.length, 3)
  const original = pdf.getPage
  pdf.getPage = async () => { throw new Error('interrupted') }
  await assert.rejects(index.getPage(8), /interrupted/)
  pdf.getPage = original
  const [a, b] = await Promise.all([index.getPage(8), index.getPage(8)])
  assert.equal(a, b)
  assert.equal(stats.calls.length, 4)
})

test('a document larger than the page index reuses the retained suffix on the next scan', async () => {
  const { pdf, stats } = mockPdf(2100)
  const index = createPdfTextIndex(pdf)
  const search = () => index.find('không có cụm này', 1, () => true)
  assert.equal(await search(), null)
  assert.equal(stats.calls.length, 2100)
  await search()
  assert.equal(stats.calls.length, 2100 + 52)
})

test('canvas budget applies at high DPI and extreme page sizes, normal pages retain native scale', () => {
  assert.deepEqual(pdfBitmapSize({ width: 600, height: 800 }, 2), { width: 1200, height: 1600, ratio: 2 })
  for (const [width, height] of [[1785.84, 2525.67], [30000, 200], [80, 130000], [7000, 7000]]) {
    const bitmap = pdfBitmapSize({ width, height }, 2)
    assert.ok(bitmap.width * bitmap.height * 4 * 6 <= PDF_CANVAS_BYTES)
    assert.ok(Math.max(bitmap.width, bitmap.height) <= 8192)
    assert.ok(bitmap.width >= width * bitmap.ratio - 1e-8 && bitmap.height >= height * bitmap.ratio - 1e-8)
  }
  assert.throws(() => pdfBitmapSize({ width: 0, height: 700 }, 1), /không hợp lệ/)
})

test('placeholder page measurements issue at most four requests and cancel queued and in-flight callbacks', async () => {
  const { pdf, stats } = mockPdf(20)
  const completed = []
  const cancel = Array.from({ length: 20 }, (_, i) => measurePdfPlaceholder(pdf, i + 1, () => completed.push(i + 1), assert.fail))
  assert.equal(stats.calls.length, 4)
  cancel[0]()
  cancel[10]()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(completed.length, 18)
  assert.ok(!completed.includes(1))
  assert.ok(!stats.calls.includes(11))
})
