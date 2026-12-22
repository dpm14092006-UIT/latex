import assert from 'node:assert/strict'
import test from 'node:test'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { pageLines, pdfDocument, pdfLinesToDocument, pdfPages } from '../../../src/services/exchange/PdfImport.js'

// A minimal PDF: each line is [fontSize, x, y, text] in Helvetica (ASCII only).
function makePdf(pages) {
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>']
  const kids = []
  for (const lines of pages) {
    const stream = lines.map(([size, x, y, text]) => `BT /F1 ${size} Tf ${x} ${y} Td (${text.replace(/[()\\]/g, '\\$&')}) Tj ET`).join('\n')
    objects.push(`<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`)
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${objects.length} 0 R >>`)
    kids.push(`${objects.length} 0 R`)
  }
  objects[1] = `<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${kids.length} >>`
  let body = '%PDF-1.4\n'
  const offsets = objects.map((object, index) => { const at = Buffer.byteLength(body); body += `${index + 1} 0 obj\n${object}\nendobj\n`; return at })
  const xref = Buffer.byteLength(body)
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map(at => `${String(at).padStart(10, '0')} 00000 n \n`).join('')}`
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return new Uint8Array(Buffer.from(body, 'latin1'))
}
async function read(bytes) {
  const task = getDocument({ data: bytes, verbosity: 0 })
  try { return pdfDocument(await pdfPages(await task.promise)) } finally { await task.destroy() }
}
const texts = document => document.content.map(node => `${node.type === 'heading' ? `h${node.attrs.level}` : 'p'}:${node.content[0].text}`)

test('a real PDF becomes headings and paragraphs; running headers and page numbers are dropped', async () => {
  const page = (number, lines) => [[9, 72, 800, 'Luan van thac si'], ...lines, [9, 290, 40, String(number)]]
  const pdf = makePdf([
    page(1, [[20, 72, 740, 'Chuong 1'], [14, 72, 700, 'Gioi thieu'],
      [11, 72, 670, 'Dong dau cua doan mot tiep tuc'], [11, 72, 656, 'sang dong thu hai.'],
      [11, 72, 630, 'Doan hai bat dau sau khoang trong.'],
      [11, 90, 616, 'Doan ba thut dau dong.'], [11, 72, 602, 'Mot dong nua cua doan ba va con tiep']]),
    page(2, [[11, 72, 740, 'qua trang moi.'], [14, 72, 700, 'Ket luan'], [11, 72, 670, 'Het.'],
      [11, 72, 640, '2.1 Phuong phap'], [11, 72, 620, '2.1.3 Du lieu ve tinh'], [11, 72, 600, '1. Muc dau tien cua danh sach'], [11, 72, 580, '3.5 la mot so thap phan.']]),
    page(3, [[11, 72, 740, 'Trang ba.']]),
  ])
  const { document, warnings } = await read(pdf)
  assert.deepEqual(texts(document), [
    'h1:Chuong 1', 'h2:Gioi thieu',
    'p:Dong dau cua doan mot tiep tuc sang dong thu hai.',
    'p:Doan hai bat dau sau khoang trong.',
    'p:Doan ba thut dau dong. Mot dong nua cua doan ba va con tiep qua trang moi.',
    'h2:Ket luan', 'p:Het.', 'h2:Phuong phap', 'h3:Du lieu ve tinh',
    'p:1. Muc dau tien cua danh sach', 'p:3.5 la mot so thap phan.', 'p:Trang ba.',
  ])
  assert.match(warnings[0], /rà soát/)
})

test('a PDF without a text layer is refused with a clear reason; blank pages are reported', async () => {
  await assert.rejects(read(makePdf([[], []])), /không có lớp chữ/)
  const { warnings } = await read(makePdf([[[11, 72, 700, 'Chu.']], []]))
  assert.match(warnings[1], /1 trang không có lớp chữ/)
})

test('text items join into lines with spaces, Vietnamese NFC text and hyphenated words', () => {
  const item = (str, x, y, size = 11, extra = {}) => ({ str, transform: [size, 0, 0, size, x, y], width: str.length * size * 0.5, height: size, ...extra })
  const lines = pageLines([
    item('Phương', 72, 700), item('trình', 112, 700), item('vi phân', 150, 700, 11, { hasEOL: true }),
    item('Nghiê\u0300n cư\u0301u đa', 72, 686), item('-', 170, 686), item('', 0, 0),
    item('dạng.', 72, 672),
  ])
  assert.deepEqual(lines.map(line => line.text), ['Phương trình vi phân', 'Nghiền cứu đa -', 'dạng.'])
  const document = pdfLinesToDocument([[
    { text: 'The heat equa-', size: 11, x: 72, y: 700 },
    { text: 'tion on a bounded domain', size: 11, x: 72, y: 686 },
    { text: 'with Robin-', size: 11, x: 72, y: 672 },
    { text: 'Neumann data.', size: 11, x: 72, y: 658 },
  ]])
  assert.deepEqual(texts(document), ['p:The heat equation on a bounded domain with Robin- Neumann data.'])
})
