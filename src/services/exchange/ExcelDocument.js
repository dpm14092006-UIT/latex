import { readZip } from '../workspace/ArchiveService.js'
import { isValidDocument, MAX_TABLE_COLUMNS } from '../document/DocumentData.js'

const MAX_CELLS = 10_000
const MAX_TEXT = 1_000_000
const children = (node, name) => [...node.children].filter(child => child.localName === name)
const first = (node, name) => children(node, name)[0]
const enabled = value => value === '1' || value === 'true'

function xml(files, path, expected) {
  if (!Object.hasOwn(files, path)) throw new Error('Thiếu dữ liệu Excel trong ' + path)
  const raw = new TextDecoder('utf-8', { fatal: true }).decode(files[path])
  if (/<!DOCTYPE|<!ENTITY/i.test(raw)) throw new Error('Excel chứa khai báo XML không hỗ trợ.')
  const root = new DOMParser().parseFromString(raw, 'application/xml').documentElement
  if (root.localName !== expected) throw new Error('Cấu trúc Excel không hợp lệ trong ' + path)
  return root
}

function richText(node) {
  return node ? [...node.children].map(x => x.localName === 't' ? x.textContent : x.localName === 'r' ? first(x, 't')?.textContent : '').join('') : ''
}

function columnIndex(letters) {
  return [...letters].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1
}

function parseStyles(files) {
  if (!files['xl/styles.xml']) return []
  const styles = xml(files, 'xl/styles.xml', 'styleSheet')
  const formats = new Map()
  const custom = first(styles, 'numFmts')
  if (custom) for (const el of children(custom, 'numFmt')) formats.set(+el.getAttribute('numFmtId'), el.getAttribute('formatCode') || '')
  const cellFormats = first(styles, 'cellXfs')
  return cellFormats ? children(cellFormats, 'xf').map(el => {
    const id = +el.getAttribute('numFmtId')
    const format = formats.get(id) || ''
    if ([14, 15, 16, 17, 22].includes(id) || /[yd]/i.test(format.replace(/"[^"]*"|\[[^\]]*\]/gu, ''))) return 'date'
    if (id === 9 || id === 10) return 'percent'
    return /^0{2,32}$/.test(format) ? format : ''
  }) : []
}

function displayNumber(value, format, epoch1904) {
  if (!format || !value || !Number.isFinite(+value)) return value
  if (format === 'percent') return Number((+value * 100).toPrecision(14)) + '%'
  if (format === 'date') {
    const days = +value
    if (!epoch1904 && Math.floor(days) === 60) return '1900-02-29'
    const origin = epoch1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, days < 60 ? 31 : 30)
    const date = new Date(origin + Math.round(days * 86400000))
    if (!Number.isFinite(date.getTime())) return value
    return date.toISOString().replace(/T00:00:00\.000Z$/, '').replace(/\.000Z$/, '').replace('T', ' ')
  }
  return /^\d+$/.test(value) ? value.padStart(format.length, '0') : value
}

function readCell(cell, ctx) {
  const type = cell.getAttribute('t')
  const formula = first(cell, 'f')
  const value = first(cell, 'v')?.textContent
  if (formula) {
    ctx.warnings.add('Công thức Excel dùng kết quả đã lưu hoặc được giữ dưới dạng chữ, không tính lại.')
    if (value === undefined || value === '') return formula.textContent ? '=' + formula.textContent : '[Chưa có kết quả]'
  }
  if (type === 'inlineStr') return richText(first(cell, 'is'))
  if (type === 's') {
    if (!/^\d+$/.test(value) || ctx.strings[+value] === undefined) throw new Error('Chỉ số chuỗi Excel không hợp lệ.')
    return ctx.strings[+value]
  }
  if (type === 'b') return enabled(value) ? 'TRUE' : 'FALSE'
  if (!type || type === 'n') return displayNumber(value ?? '', ctx.styles[+cell.getAttribute('s')], ctx.epoch1904)
  return value ?? ''
}

function tableFor(root, ctx) {
  const sheet = first(root, 'sheetData')
  if (!sheet) return null
  const hidden = new Set()
  let hiddenCount = 0
  for (const cols of children(root, 'cols')) for (const col of children(cols, 'col')) {
    if (!enabled(col.getAttribute('hidden'))) continue
    const start = +col.getAttribute('min'), end = +col.getAttribute('max')
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < start || end > 16384 || (hiddenCount += end - start + 1) > 16384) throw new Error('Cột Excel không hợp lệ.')
    for (let i = start - 1; i < end; i++) hidden.add(i)
  }
  if (hidden.size) ctx.warnings.add('Đã bỏ qua hàng hoặc cột ẩn.')
  if (first(root, 'mergeCells')) ctx.warnings.add('Ô gộp dùng giá trị ở ô đầu.')
  const rows = []
  let min, max, width = 0, previousRow = 0, lastData = 0, skipped = 0
  for (const row of children(sheet, 'row')) {
    const index = Number(row.getAttribute('r') || previousRow + 1)
    if (!Number.isInteger(index) || index <= previousRow || index > 1048576) throw new Error('Số hàng Excel không hợp lệ.')
    previousRow = index
    if (enabled(row.getAttribute('hidden'))) { skipped++; ctx.warnings.add('Đã bỏ qua hàng hoặc cột ẩn.'); continue }
    const values = new Map()
    let col = -1
    for (const cell of children(row, 'c')) {
      const ref = cell.getAttribute('r')
      const pos = ref && /^([A-Z]{1,3})(\d+)$/.exec(ref)
      if (ref && (!pos || +pos[2] !== index)) throw new Error('Địa chỉ ô Excel không hợp lệ.')
      col = pos ? columnIndex(pos[1]) : col + 1
      if (hidden.has(col)) continue
      const value = readCell(cell, ctx)
      if (value === '') continue
      if (values.has(col) || col >= 16384) throw new Error('Cột Excel không hợp lệ.')
      ctx.characters += value.length
      if (ctx.characters > MAX_TEXT) throw new Error('Văn bản trong Excel vượt một triệu ký tự.')
      values.set(col, value)
      // Count visible columns only. Each edge moves outwards, so even a
      // sparse sheet visits at most 16,384 column positions across all rows.
      if (!width) { min = max = col; width = 1 }
      while (col < min) if (!hidden.has(--min)) width++
      while (col > max) if (!hidden.has(++max)) width++
    }
    if (values.size) {
      const gap = lastData ? index - skipped - lastData - 1 : 0
      if (gap > MAX_CELLS) throw new Error('Các hàng dữ liệu cách nhau quá xa. Hãy thu gọn bảng Excel.')
      for (let i = 0; i < gap; i++) rows.push(new Map())
      rows.push(values)
      lastData = index - skipped
    }
    if (width > MAX_TABLE_COLUMNS || ctx.count + rows.length * width > MAX_CELLS) throw new Error('Hãy tách bảng Excel thành các tệp tối đa 256 cột và 10.000 ô.')
  }
  if (!rows.length) return null
  const columns = Array.from({length: max - min + 1}, (_, i) => min + i).filter(i => !hidden.has(i))
  ctx.count += columns.length * rows.length
  return { type: 'table', content: rows.map(row => ({ type: 'tableRow', content: columns.map(column => {
    const content = []
    for (const [i, text] of (row.get(column) || '').split(/\r\n?|\n/).entries()) {
      if (i) content.push({ type: 'hardBreak' })
      if (text) content.push({ type: 'text', text })
    }
    return { type: 'tableCell', content: [{ type: 'paragraph', content }] }
  }) })) }
}

export async function readExcel(file) {
  const files = await readZip(file, 16 * 1024 * 1024)
  const book = xml(files, 'xl/workbook.xml', 'workbook')
  const rels = xml(files, 'xl/_rels/workbook.xml.rels', 'Relationships')
  const paths = new Map(children(rels, 'Relationship').filter(rel => rel.getAttribute('TargetMode') !== 'External')
    .map(rel => [rel.getAttribute('Id'), rel.getAttribute('Target') || '']))
  const strings = files['xl/sharedStrings.xml'] ? children(xml(files, 'xl/sharedStrings.xml', 'sst'), 'si').map(richText) : []
  const epoch1904 = enabled(first(book, 'workbookPr')?.getAttribute('date1904'))
  const ctx = { strings, styles: parseStyles(files), epoch1904, count: 0, characters: 0, warnings: new Set() }
  const content = []
  const sheets = first(book, 'sheets')
  if (!sheets) throw new Error('Không tìm thấy trang tính Excel.')
  for (const sheet of children(sheets, 'sheet')) {
    if (['hidden', 'veryHidden'].includes(sheet.getAttribute('state'))) { ctx.warnings.add('Đã bỏ qua trang tính ẩn.'); continue }
    const id = [...sheet.attributes].find(attr => attr.localName === 'id')?.value
    const target = paths.get(id)
    if (!target || !/^(?:\/xl\/)?worksheets\/[^/\\:]+\.xml$/iu.test(target)) throw new Error('Tệp có trang tính ngoài hoặc loại trang chưa hỗ trợ.')
    const table = tableFor(xml(files, target.startsWith('/') ? target.slice(1) : 'xl/' + target, 'worksheet'), ctx)
    if (table) content.push({ type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: sheet.getAttribute('name') || 'Bảng' }] }, table)
  }
  if (!content.length) throw new Error('Không có dữ liệu Excel hiển thị để nhập.')
  const document = { type: 'doc', content }
  if (!isValidDocument(document)) throw new Error('Bảng Excel vượt giới hạn của bản thảo.')
  return { document, sheets: content.length / 2, warnings: [...ctx.warnings] }
}
