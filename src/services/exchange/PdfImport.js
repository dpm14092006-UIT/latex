import { isValidDocument } from '../document/DocumentData.js'
import { ImageEncoder } from '../images/ImageEncoder.js'
import { structureToDocument } from './PdfStructure.js'
import { pageText } from './PdfTextCheck.js'

// Turns a PDF into an editable draft. With the desktop PDF engine the draft keeps
// formulas, tables and figures. Without it only the text layer is used: a PDF
// stores positioned glyphs, not structure, so lines are rebuilt from coordinates
// and headings guessed from font size.
const MAX_PDF_BYTES = 50 * 1024 * 1024
const MAX_PDF_PAGES = 1000
const MAX_PDF_CHARS = 2_000_000
const SENTENCE_END = /[.!?…:;)"”’»]$/u
// "3.1 Dữ liệu" or "3.1.1 Night light": subsection titles set near body size.
const NUMBERED_HEADING = /^(\d{1,3}(?:\.\d{1,3})+)\.?\s+\p{L}/u
const PAGE_NUMBER = /^(?:(?:trang|page)\s*)?\d{1,4}(?:\s*(?:\/|of|trên)\s*\d{1,4})?$/iu

const clean = text => text.normalize('NFC').replace(/\s+/gu, ' ').trim()
const fontSize = item => Math.hypot(item.transform[2], item.transform[3]) || item.height || 0

// Groups the text items of one page into lines, in the order the PDF lists them.
export function pageLines(items) {
  const lines = []
  let line = null, end = 0
  for (const item of items) {
    if (typeof item?.str !== 'string' || !Array.isArray(item.transform)) continue
    const size = fontSize(item), x = item.transform[4], y = item.transform[5]
    const breaks = !line || line.eol || Math.abs(y - line.y) > Math.max(size, line.size) * 0.5
    if (breaks) {
      if (line) lines.push(line)
      line = { text: '', size, y, x, eol: false }
    } else if (item.str && !/\s$/u.test(line.text) && !/^\s/u.test(item.str) && x - end > Math.max(size, line.size) * 0.15) line.text += ' '
    if (item.str.trim()) line.size = Math.max(line.size, size)
    line.text += item.str
    end = x + (item.width || 0)
    line.eol = Boolean(item.hasEOL)
  }
  if (line) lines.push(line)
  return lines.map(item => ({ ...item, text: clean(item.text) })).filter(item => item.text)
}

// The font size of most of the text, weighted by length.
function bodySize(pages) {
  const weight = new Map()
  for (const lines of pages) for (const line of lines) {
    const size = Math.round(line.size * 2) / 2
    weight.set(size, (weight.get(size) || 0) + line.text.length)
  }
  return [...weight].sort((a, b) => b[1] - a[1])[0]?.[0] || 0
}

// Running headers and footers repeat as the first or last line of most pages.
function repeatedEdges(pages) {
  const counts = new Map()
  for (const lines of pages) {
    const edges = new Set([lines[0]?.text, lines.at(-1)?.text].filter(Boolean).map(text => text.replace(/\d+/gu, '#')))
    for (const text of edges) counts.set(text, (counts.get(text) || 0) + 1)
  }
  const needed = Math.max(3, Math.ceil(pages.length / 2))
  return new Set([...counts].filter(([, count]) => count >= needed).map(([text]) => text))
}

const joinLines = (text, next) => /\p{L}-$/u.test(text) && /^\p{Ll}/u.test(next) ? text.slice(0, -1) + next : `${text} ${next}`

export function pdfLinesToDocument(pages) {
  const body = bodySize(pages)
  const repeated = repeatedEdges(pages)
  const headingSizes = [...new Set(pages.flat().filter(line => body && line.size >= body * 1.15).map(line => Math.round(line.size * 2) / 2))].sort((a, b) => b - a)
  const levelOf = line => body && line.size >= body * 1.15 && line.text.length <= 200 && !/[.,;]$/u.test(line.text) ? Math.min(3, headingSizes.indexOf(Math.round(line.size * 2) / 2) + 1) : 0
  const content = []
  let block = null, last = null
  const flush = () => {
    if (!block) return
    const numbered = !block.level && block.lines === 1 && block.text.length <= 120 && !/[.,;:]$/u.test(block.text) && block.text.match(NUMBERED_HEADING)
    if (numbered) block.level = Math.min(3, numbered[1].split('.').length)
    // LaTeX numbers sections itself; keeping "3.1" would print it twice.
    const heading = block.level && block.text.replace(/^\d{1,3}(?:\.\d{1,3})*\.?\s+(?=\p{L})/u, '')
    content.push(heading ? { type: 'heading', attrs: { level: block.level }, content: [{ type: 'text', text: heading }] } : { type: 'paragraph', content: [{ type: 'text', text: block.text }] })
    block = null
  }
  pages.forEach((lines, page) => {
    lines.forEach((line, index) => {
      const edge = index === 0 || index === lines.length - 1
      if (edge && (PAGE_NUMBER.test(line.text) || repeated.has(line.text.replace(/\d+/gu, '#')))) return
      const level = levelOf(line)
      const samePage = last && last.page === page
      const gap = samePage ? last.y - line.y : 0
      // Without a blank line between them, a paragraph starts with an indented line after a full stop.
      const indented = samePage && line.x - last.x >= line.size * 0.8 && SENTENCE_END.test(block?.text || '')
      const continues = block && block.level === level && !indented && (level
        ? samePage && gap > 0 && gap <= line.size * 1.6
        : samePage
          ? gap > 0 && gap <= Math.max(line.size, last.size) * 1.6 && Math.abs(line.size - last.size) <= body * 0.15
          : !SENTENCE_END.test(block.text))
      if (continues) { block.text = joinLines(block.text, line.text); block.lines++ }
      else { flush(); block = { level, text: line.text, lines: 1 } }
      last = { page, x: line.x, y: line.y, size: line.size }
    })
  })
  flush()
  return { type: 'doc', content }
}

// Reads every page's text from a loaded pdf.js document.
export async function pdfPages(pdf) {
  if (pdf.numPages > MAX_PDF_PAGES) throw new Error(`PDF có hơn ${MAX_PDF_PAGES} trang; hãy tách tệp trước khi nhập.`)
  const pages = []
  let chars = 0
  for (let number = 1; number <= pdf.numPages; number++) {
    const page = await pdf.getPage(number)
    const lines = pageLines((await page.getTextContent()).items)
    page.cleanup()
    chars += lines.reduce((sum, line) => sum + line.text.length, 0)
    if (chars > MAX_PDF_CHARS) throw new Error('PDF có quá nhiều chữ để mở thành một bản thảo; hãy tách tệp trước khi nhập.')
    pages.push(lines)
  }
  return pages
}

export function pdfDocument(pages) {
  const empty = pages.filter(lines => !lines.length).length
  if (empty === pages.length) throw new Error('PDF không có lớp chữ (có thể là bản quét hoặc ảnh), nên chưa nhập được.')
  const document = pdfLinesToDocument(pages)
  if (!document.content.length) throw new Error('Không tìm thấy nội dung chữ trong PDF.')
  if (!isValidDocument(document)) throw new Error('Nội dung PDF vượt giới hạn tài liệu; hãy tách tệp trước khi nhập.')
  const warnings = ['PDF chỉ giữ chữ, đoạn và tiêu đề; công thức, bảng và hình được nhập thành chữ thường hoặc bị bỏ, hãy rà soát lại.']
  if (empty) warnings.push(`${empty} trang không có lớp chữ (có thể là ảnh quét) nên bị bỏ qua.`)
  return { document, warnings }
}

// Cuts figures out of the rendered page; keeps the last page for its next figure.
function pageCropper(pdf) {
  const encoder = new ImageEncoder()
  let rendered = null
  return async (index, [left, top, right, bottom]) => {
    if (rendered?.index !== index) {
      const page = await pdf.getPage(index + 1)
      const viewport = page.getViewport({ scale: 3 })
      const canvas = document.createElement('canvas')
      canvas.width = Math.ceil(viewport.width)
      canvas.height = Math.ceil(viewport.height)
      await page.render({ canvasContext: canvas.getContext('2d', { alpha: false }), viewport, background: '#fff' }).promise
      page.cleanup()
      rendered = { index, canvas }
    }
    const { canvas } = rendered
    const x = Math.max(0, Math.floor(left * canvas.width) - 4), y = Math.max(0, Math.floor(top * canvas.height) - 4)
    const width = Math.min(canvas.width - x, Math.ceil((right - left) * canvas.width) + 8), height = Math.min(canvas.height - y, Math.ceil((bottom - top) * canvas.height) + 8)
    if (!(width > 0 && height > 0)) return null
    const part = document.createElement('canvas')
    part.width = width
    part.height = height
    part.getContext('2d', { alpha: false }).drawImage(canvas, x, y, width, height, 0, 0, width, height)
    return encoder.encode(await new Promise(resolve => part.toBlob(resolve, 'image/png')))
  }
}

async function structuredDocument(pdf, pages, Util) {
  const textLayer = []
  for (let number = 1; number <= pdf.numPages; number++) {
    const page = await pdf.getPage(number)
    const viewport = page.getViewport({ scale: 1 })
    textLayer.push(pageText((await page.getTextContent()).items, viewport, matrix => Util.transform(viewport.transform, matrix)))
    page.cleanup()
  }
  return structureToDocument({ pages }, { textLayer, cropImage: pageCropper(pdf) })
}

// `engine` is window.desktopAPI.pdfEngine. Returns null when the user cancels.
export async function readPdf(file, { engine } = {}) {
  if (!file || file.size > MAX_PDF_BYTES) throw new Error('Tệp PDF vượt 50 MB hoặc không hợp lệ.')
  // This build brings functions that WebKit has only since macOS 26.2.
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const worker = await import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url')
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default
  const bytes = new Uint8Array(await file.arrayBuffer())
  // pdf.js hands its copy over to the worker.
  const task = pdfjs.getDocument({ data: engine ? bytes.slice() : bytes })
  try {
    const pdf = await task.promise
    if (pdf.numPages > MAX_PDF_PAGES) throw new Error(`PDF có hơn ${MAX_PDF_PAGES} trang; hãy tách tệp trước khi nhập.`)
    const read = await engine?.read(bytes, pdf.numPages)
    if (read?.status === 'cancelled') return null
    if (read?.status === 'done') return await structuredDocument(pdf, read.pages, pdfjs.Util)
    const result = pdfDocument(await pdfPages(pdf))
    if (read?.reason) result.warnings.unshift(`Chưa đọc được công thức và bảng: ${read.reason}`)
    return result
  } catch (error) {
    if (error?.name === 'PasswordException') throw new Error('PDF có mật khẩu; hãy mở khóa trước khi nhập.', { cause: error })
    if (error?.name === 'InvalidPDFException') throw new Error('Tệp PDF bị hỏng hoặc không hợp lệ.', { cause: error })
    throw error
  } finally { await task.destroy() }
}
