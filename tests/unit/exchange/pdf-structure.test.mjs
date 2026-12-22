import assert from 'node:assert/strict'
import test from 'node:test'
import { compactLatex, structureToDocument, tableFromHtml } from '../../../src/services/exchange/PdfStructure.js'
import { pageText } from '../../../src/services/exchange/PdfTextCheck.js'

const IMAGE = 'data:image/png;base64,iVBORw0KGgo='
const span = (content, styles) => ({ type: 'text', content, ...(styles ? { styles } : {}) })
const text = (...content) => ({ type: 'text', content: content.map(item => typeof item === 'string' ? span(item) : item) })
const math = content => ({ type: 'equation_inline', content })
const htmlOf = cells => `<table>${cells.map(row => `<tr>${row.map(cell => `<td>${cell}</td>`).join('')}</tr>`).join('')}</table>`
const table = (cells, caption = '') => ({ type: 'table', bbox: [0.1, 0.1, 0.9, 0.5], content: [{ type: 'table_caption', content: [span(caption)] }, { type: 'table_body', content: htmlOf(cells) }] })
const read = (blocks, options) => structureToDocument({ pages: [{ page_idx: 0, blocks }] }, options)
const flat = node => node.type === 'text' ? node.text : node.type === 'inlineMath' ? `$${node.attrs.latex}$` : (node.content || []).map(flat).join('')
const rows = node => node.content.map(row => row.content.map(flat))
// Words as [text, x, y from the top] on a 1000 × 1000 page, set in 10 pt.
const layer = words => pageText(words.map(([str, x, y]) => ({ str, width: str.length * 5, transform: [10, 0, 0, 10, x, y] })), { width: 1000, height: 1000 })

test('formulas lose the spaces the recogniser puts between tokens', () => {
  assert.equal(compactLatex('\\frac { \\partial u } { \\partial t } = \\alpha \\sum _ { i = 1 } ^ { n }'), '\\frac{\\partial u}{\\partial t}=\\alpha\\sum_{i=1}^{n}')
  assert.equal(compactLatex('T \\operatorname { l o g } h'), 'T\\log h')
  assert.equal(compactLatex('\\text { nếu  } x \\ y'), '\\text{ nếu }x\\ y')
})

test('headings, formulas, lists, notes and running text become editor blocks', async () => {
  const { document, title } = await read([
    { type: 'header', content: [span('Tạp chí')] },
    { type: 'doc_title', content: [span('Truyền nhiệt')] },
    { type: 'paragraph_title', level: 2, content: [span('2.1 Mô hình')] },
    text('Xét hàm ', math('u ( x )'), ' trên miền.', span('1', ['superscript'])),
    { type: 'equation', content: 'u _ { t } = 0 \\tag{1}' },
    text('1. Chuẩn bị'), text('2. Đo'),
    text('• Một ý'),
    { type: 'page_footnote', content: [span('1', ['superscript']), span('Xem phụ lục.')] },
    { type: 'page_number', content: [span('7')] },
  ])
  assert.equal(title, 'Truyền nhiệt')
  assert.deepEqual(document.content.map(node => node.type), ['heading', 'paragraph', 'blockMath', 'orderedList', 'bulletList'])
  assert.equal(document.content[0].attrs.level, 2)
  assert.equal(flat(document.content[0]), 'Mô hình')
  assert.equal(flat(document.content[1]), 'Xét hàm $u(x)$ trên miền.')
  assert.equal(document.content[1].content.at(-1).attrs.text, 'Xem phụ lục.')
  assert.equal(document.content[2].attrs.latex, 'u_{t}=0')
  assert.equal(document.content[3].content.length, 2)
})

test('table cells keep spans and formulas', () => {
  const node = tableFromHtml('<table><tr><td rowspan="2">Khu vực</td><td colspan="2">Sản lượng</td></tr><tr><td>2024</td><td><eq>h ^ { 2 }</eq></td></tr></table>')
  assert.equal(node.content[0].content[0].attrs.rowspan, 2)
  assert.equal(node.content[0].content[1].attrs.colspan, 2)
  assert.deepEqual(rows(node)[1], ['2024', '$h^{2}$'])
})

test('a Vietnamese word taken for a formula is restored from the text layer', async () => {
  const blocks = [text('Sai ', math('s \\hat { 0 }'), ' của ba phương pháp.')]
  const restored = await read(blocks, { textLayer: [layer([['Sai số của ba phương pháp.', 100, 100]])] })
  assert.equal(flat(restored.document), 'Sai số của ba phương pháp.')
  // Without a text layer, or with a real formula there, nothing changes.
  for (const textLayer of [[], [layer([['Sai x của ba phương pháp.', 100, 100]])]]) {
    assert.ok(flat((await read(blocks, { textLayer })).document).includes('$s\\hat{0}$'))
  }
})

const grid = [['Cells', 'Rate'], ['64', '0.41'], ['128', '0.58'], ['256', '0.54']]
const gridLayer = layer(grid.flatMap(([left, right], row) => [[left, 150, 150 + row * 30], [right, 400, 150 + row * 30]]))

test('rows squeezed into one are rebuilt from the text layer', async () => {
  const squeezed = table([['Cells', 'Rate'], ['64 128 256', '0.41 0.58 0.54']], 'Table 1: Errors')
  const { document, warnings } = await read([squeezed], { textLayer: [gridLayer] })
  assert.deepEqual(rows(document.content[0]), grid)
  assert.equal(document.content[0].attrs.caption, 'Errors')
  assert.ok(!warnings.some(item => item.includes('không khớp')))
})

test('a table with a wrong number keeps a picture of the original beside it', async () => {
  const wrong = table(grid.map(row => row.map(cell => cell === '0.58' ? '0.88' : cell)))
  const { document, warnings } = await read([wrong], { textLayer: [gridLayer], cropImage: async () => IMAGE })
  assert.deepEqual(document.content.map(node => node.type), ['table', 'imageBlock'])
  assert.ok(warnings.some(item => item.startsWith('1 bảng có số liệu không khớp')))
})

test('figures are cut from the page and scans carry a warning', async () => {
  const figure = { type: 'image', bbox: [0.1, 0.2, 0.5, 0.4], content: [{ type: 'image_body', content: '' }, { type: 'image_caption', content: [span('Hình 1: Sơ đồ')] }] }
  const seen = []
  const { document, warnings } = await read([figure], { cropImage: async (...args) => { seen.push(args); return IMAGE } })
  assert.deepEqual(seen, [[0, [0.1, 0.2, 0.5, 0.4]]])
  assert.equal(document.content[0].attrs.caption, 'Sơ đồ')
  assert.ok(warnings.some(item => item.includes('trang quét')))
  await assert.rejects(read([]), /Không tìm thấy nội dung/u)
})
