import { isValidDocument, MAX_TABLE_COLUMNS } from '../document/DocumentData.js'
import { MAX_DOCUMENT_IMAGES } from '../document/DocumentLimits.js'
import { tableCaptionParts } from '../tables/TableCaptions.js'
import { paragraph } from './PandocAst.js'
import { nativeTable, restoreWords, tableNumbersMatch } from './PdfTextCheck.js'

// Turns the structure read by the PDF engine (MinerU "middle JSON") into an
// editable draft. The engine's output is data from an external file: only known
// block types are used, and the result must pass isValidDocument.
const STYLE_MARKS = { bold: 'bold', italic: 'italic', underline: 'underline', strikethrough: 'strike', superscript: 'superscript', subscript: 'subscript' }
const MAX_LATEX_CHARS = 12_000
const SENTENCE_END = /[.!?…:;)"”’»]\s*$/u
const FIGURE_LABEL = /^(?:figure|fig\.|hình)\s+\d+(?:\.\d+)*\s*[.:]\s*/iu
const HEADING_NUMBER = /^\s*\d{1,3}(?:\.\d{1,3})*\.?\s+(?=\p{L})/u
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }

const list = value => Array.isArray(value) ? value : []
const string = value => typeof value === 'string' ? value : ''
const decode = value => value.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|([a-z]+));/giu, (match, hex, decimal, name) => {
  if (name) return ENTITIES[name.toLowerCase()] ?? match
  const code = hex ? parseInt(hex, 16) : Number(decimal)
  return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : match
})

const FUNCTIONS = new Set(['arccos', 'arcsin', 'arctan', 'cos', 'cosh', 'cot', 'coth', 'csc', 'deg', 'det', 'dim', 'exp', 'gcd', 'hom', 'inf', 'ker', 'lg', 'lim', 'liminf', 'limsup', 'ln', 'log', 'max', 'min', 'Pr', 'sec', 'sin', 'sinh', 'sup', 'tan', 'tanh'])
// The recogniser separates every token with a space: "\operatorname { l o g } ( 1 0 )".
export function compactLatex(value) {
  // Text arguments keep their words; everything else ignores spaces.
  const parts = value.split(/(\\(?:text|textrm|textbf|textit|mbox)\s*\{[^{}]*\})/u)
  return parts.map((part, index) => index % 2 ? part.replace(/\s+/gu, ' ').replace(/^(\\[a-z]+) \{/u, '$1{') : part
    .replace(/(\\[a-zA-Z]+)\s+(?=[a-zA-Z])|(\\\s)|\s+/gu, (match, command, space) => command ? `${command} ` : space || '')
    .replace(/\\operatorname\{([a-zA-Z]+)\}([a-zA-Z]?)/gu, (match, name, next) => FUNCTIONS.has(name) ? `\\${name}${next && ` ${next}`}` : name === 'if' ? `\\text{if }${next}` : match)
  ).join('').trim()
}

function mathSource(value) {
  let latex = string(value).trim()
  for (const [left, right] of [['$$', '$$'], ['\\[', '\\]'], ['\\(', '\\)'], ['$', '$']]) {
    if (latex.length > left.length + right.length && latex.startsWith(left) && latex.endsWith(right)) { latex = latex.slice(left.length, -right.length).trim(); break }
  }
  // The app numbers display formulas itself.
  latex = compactLatex(latex.replace(/\\tag\s*\*?\s*\{[^{}]*\}\s*$/u, ''))
  return latex.length <= MAX_LATEX_CHARS ? latex : ''
}

function textNode(text, marks = []) {
  const value = text.normalize('NFC').replace(/\s+/gu, ' ')
  return value ? [{ type: 'text', text: value, ...(marks.length ? { marks } : {}) }] : []
}

function inline(spans, marks = [], notes = null) {
  return list(spans).flatMap((span, index) => {
    const mark = span?.type === 'text' && list(span.styles).includes('superscript') ? string(span.content).trim() : ''
    // "m²" is a unit, not a reference to footnote 2.
    if (mark && notes?.has(mark) && !/(?:^|\s)\p{L}{1,2}$/u.test(string(spans[index - 1]?.content))) {
      const text = notes.get(mark)
      notes.delete(mark)
      return [{ type: 'footnote', attrs: { text } }]
    }
    if (span?.type === 'text') return textNode(string(span.content), [...marks, ...list(span.styles).filter(style => Object.hasOwn(STYLE_MARKS, style)).map(style => ({ type: STYLE_MARKS[style] }))])
    if (span?.type === 'equation_inline') { const latex = mathSource(span.content); return latex ? [{ type: 'inlineMath', attrs: { latex } }] : [] }
    if (span?.type === 'code_inline') return textNode(string(span.content), [...marks, { type: 'code' }])
    if (span?.type === 'hyperlink') return inline(span.content, /^(?:https?:\/\/|mailto:)/iu.test(string(span.url)) ? [...marks, { type: 'link', attrs: { href: span.url } }] : marks)
    return []
  })
}
const plainText = spans => inline(spans).map(node => node.type === 'text' ? node.text : `$${node.attrs.latex}$`).join('').replace(/\s+/gu, ' ').trim()

function trimEdges(nodes) {
  const result = nodes.map(node => ({ ...node }))
  while (result[0]?.type === 'text' && !(result[0].text = result[0].text.trimStart())) result.shift()
  while (result.at(-1)?.type === 'text' && !(result.at(-1).text = result.at(-1).text.trimEnd())) result.pop()
  return result
}

// Text of one table cell: formulas come as <eq>…</eq>, $…$ or \(…\).
function cellContent(html) {
  const blocks = html.split(/<br\s*\/?>|<\/p>/iu).map(part => {
    const nodes = []
    let end = 0
    for (const match of part.matchAll(/<eq>([\s\S]*?)<\/eq>|\\\(([\s\S]*?)\\\)|(?<!\\)\$([^$]+)\$/giu)) {
      nodes.push(...textNode(decode(part.slice(end, match.index).replace(/<[^>]*>/gu, ''))))
      const latex = mathSource(decode(match[1] ?? match[2] ?? match[3]))
      if (latex) nodes.push({ type: 'inlineMath', attrs: { latex } })
      end = match.index + match[0].length
    }
    nodes.push(...textNode(decode(part.slice(end).replace(/<[^>]*>/gu, ''))))
    return paragraph(trimEdges(nodes))
  })
  const filled = blocks.filter(block => block.content)
  return filled.length ? filled : [paragraph([])]
}

// The engine writes tables as simple <table> HTML with rowspan and colspan.
// Returns null when the markup does not describe a usable grid.
export function tableFromHtml(html) {
  const rows = []
  for (const [, row] of string(html).matchAll(/<tr\b[^>]*>([\s\S]*?)(?=<\/tr>|<tr\b|<\/table>|$)/giu)) {
    const cells = [...row.matchAll(/<(t[dh])\b([^>]*)>([\s\S]*?)(?=<\/t[dh]>|<t[dh]\b|$)/giu)].map(([, tag, attributes, content]) => {
      const span = name => Math.min(MAX_TABLE_COLUMNS, Math.max(1, Number(new RegExp(`\\b${name}\\s*=\\s*["']?(\\d+)`, 'iu').exec(attributes)?.[1]) || 1))
      return { header: tag.toLowerCase() === 'th', rowspan: span('rowspan'), colspan: span('colspan'), content: cellContent(content) }
    })
    rows.push(cells)
  }
  while (rows.length && !rows.at(-1).length) rows.pop()
  if (!rows.length || rows.some(cells => !cells.length)) return null
  if (!rows.some(cells => cells.some(cell => cell.header))) {
    // Without <th>, the first row is the heading, with every row its merged cells reach into.
    const depth = Math.min(rows.length - 1, Math.max(...rows[0].map(cell => cell.rowspan)))
    for (const cells of rows.slice(0, depth)) for (const cell of cells) cell.header = true
  }
  return {
    type: 'table',
    attrs: { caption: '' },
    content: rows.map((cells, index) => ({
      type: 'tableRow',
      content: cells.map(cell => ({ type: cell.header ? 'tableHeader' : 'tableCell', attrs: { colspan: cell.colspan, rowspan: Math.min(cell.rowspan, rows.length - index) }, content: cell.content })),
    })),
  }
}

// The engine returns list items as separate paragraphs that keep the printed marker.
function gatherLists(content) {
  const result = []
  const markerOf = node => node?.type === 'paragraph' && node.content?.[0]?.type === 'text' ? /^(?:(\d{1,3})([.)])|([•●▪◦‣–-]))\s+(?=\S)/u.exec(node.content[0].text) : null
  for (let index = 0; index < content.length; index++) {
    const first = markerOf(content[index])
    const items = []
    for (let next = index; first; next++) {
      const match = markerOf(content[next])
      if (!match || match[2] !== first[2] || match[3] !== first[3] || (first[1] && Number(match[1]) !== Number(first[1]) + items.length)) break
      const [head, ...rest] = content[next].content
      items.push({ type: 'listItem', content: [paragraph([...textNode(head.text.slice(match[0].length), head.marks), ...rest])] })
    }
    // One "1. …" or "- …" line may be ordinary text; a bullet sign is always a list.
    if (items.length >= (/[•●▪◦‣]/u.test(first?.[3]) ? 1 : 2)) {
      result.push(first[1] ? { type: 'orderedList', attrs: { start: Number(first[1]) }, content: items } : { type: 'bulletList', content: items })
      index += items.length - 1
    } else result.push(content[index])
  }
  return result
}

const countNodes = (node, type) => (node.type === type ? 1 : 0) + list(node.content).reduce((sum, child) => sum + countNodes(child, type), 0)

// `textLayer[page]` is the page's own text (see pageText in PdfTextCheck.js), null for a scan.
// `cropImage(page, bbox)` returns a data URL of that part of the page.
export async function structureToDocument(structure, { textLayer = [], cropImage = null } = {}) {
  const content = [], failures = { images: 0, tables: 0, formulas: 0 }
  let images = 0, title = ''

  async function picture(page, block, caption = '') {
    if (cropImage && images < MAX_DOCUMENT_IMAGES && Array.isArray(block?.bbox)) {
      const src = await cropImage(page, block.bbox).catch(() => null)
      if (src) { images++; return [{ type: 'imageBlock', attrs: { src, alt: caption.slice(0, 500), filename: '', caption: caption.slice(0, 500) } }] }
    }
    failures.images++
    return []
  }
  const children = (block, suffix) => list(block.content).filter(child => string(child?.type).endsWith(suffix))
  const joined = (block, suffix) => children(block, suffix).map(child => plainText(child.content)).filter(Boolean).join(' ')

  async function tableNodes(page, block) {
    const layer = textLayer[page]
    const read = tableFromHtml(children(block, '_body')[0]?.content)
    const parts = tableCaptionParts({ caption: joined(block, '_caption') })
    const note = joined(block, '_footnote').slice(0, 2000)
    const attrs = { caption: parts.caption.slice(0, 500), ...(parts.tableNumber ? { tableNumber: parts.tableNumber } : {}), ...(note ? { note } : {}) }
    if (!read) { failures.tables++; return picture(page, block, attrs.caption) }
    const table = { ...(nativeTable(read, layer, block.bbox) || read), attrs }
    if (tableNumbersMatch(table, layer, block.bbox)) return [table]
    // Some printed number is missing from the cells: keep the original beside it.
    failures.tables++
    return [table, ...await picture(page, block)]
  }

  function listNode(block, notes) {
    const items = gatherLists(list(block.content).flatMap(child => child?.type === 'list' ? [listNode(child, notes)].filter(Boolean) : [paragraph(trimEdges(inline(child?.content, [], notes)))].filter(node => node.content)))
    if (items.length === 1 && ['bulletList', 'orderedList'].includes(items[0].type)) return items[0]
    return items.length ? { type: 'bulletList', content: items.map(item => ({ type: 'listItem', content: item.type === 'paragraph' ? [item] : [paragraph([]), item] })) } : null
  }

  for (const [position, page] of list(structure?.pages).entries()) {
    const index = Number.isSafeInteger(page?.page_idx) ? page.page_idx : position
    const layer = textLayer[index]
    const notes = new Map()
    for (const block of list(page?.blocks)) if (block?.type === 'page_footnote') {
      const text = plainText(block.content), match = /^(\d{1,3}|[*†‡])\s*(?=\S)/u.exec(text)
      if (match && text.length <= 5000) notes.set(match[1], text.slice(match[0].length))
    }
    for (const block of list(page?.blocks)) {
      const type = string(block?.type)
      const spans = list(block?.content)
      if (type === 'doc_title' || type === 'paragraph_title') {
        const nodes = trimEdges(inline(restoreWords(spans, layer), [], notes))
        if (!nodes.length) continue
        if (type === 'doc_title' && !title && !content.length) { title = plainText(spans).slice(0, 160); continue }
        // LaTeX numbers sections itself; keeping "3.1" would print it twice.
        const number = nodes[0].type === 'text' && nodes[0].text.match(HEADING_NUMBER)?.[0]
        if (number) nodes[0].text = nodes[0].text.slice(number.length)
        // The engine gives every section one level; the printed number says how deep it is.
        const level = number ? number.trim().replace(/\.$/u, '').split('.').length : type === 'doc_title' ? 1 : (Number(block.level) || 2) - 1
        content.push({ type: 'heading', attrs: { level: Math.max(1, Math.min(3, level)) }, content: nodes })
      } else if (type === 'text' || type === 'ref_text') {
        const nodes = trimEdges(inline(restoreWords(spans, layer), [], notes))
        if (!nodes.length) continue
        const previous = content.at(-1)
        if (block.continues_prev === true && previous?.type === 'paragraph' && previous.content && !SENTENCE_END.test(previous.content.at(-1).text || '')) previous.content.push({ type: 'text', text: ' ' }, ...nodes)
        else content.push(paragraph(nodes))
      } else if (type === 'equation') {
        const latex = mathSource(block.content)
        if (latex) content.push({ type: 'blockMath', attrs: { latex } })
        else { failures.formulas++; content.push(...await picture(index, block)) }
      } else if (type === 'table') content.push(...await tableNodes(index, block))
      else if (type === 'image' || type === 'chart') content.push(...await picture(index, block, joined(block, '_caption').replace(FIGURE_LABEL, '')))
      else if (type === 'list') { const node = listNode(block, notes); if (node) content.push(node) }
      else if (type === 'code') {
        const body = children(block, '_body')[0]
        const text = typeof body?.content === 'string' ? body.content : plainText(body?.content)
        if (text) content.push({ type: 'codeBlock', content: [{ type: 'text', text }] })
      }
      // Running headers, footers, page numbers and the printed contents list are left out.
    }
    // A note whose mark was not found in the text stays readable.
    for (const text of notes.values()) content.push(paragraph(textNode(text)))
  }
  const document = { type: 'doc', content: gatherLists(content) }
  if (!content.length) throw new Error('Không tìm thấy nội dung trong PDF.')
  if (!isValidDocument(document)) throw new Error('Nội dung PDF vượt giới hạn tài liệu; hãy tách tệp trước khi nhập.')
  const formulas = countNodes(document, 'blockMath') + countNodes(document, 'inlineMath'), tables = countNodes(document, 'table')
  const warnings = [`Đã nhận ${formulas} công thức, ${tables} bảng và ${images} hình. Máy nhận dạng có thể đọc sai ký hiệu, hãy đối chiếu với bản gốc.`]
  if (failures.tables) warnings.push(`${failures.tables} bảng có số liệu không khớp bản gốc hoặc không dựng lại được; ảnh bảng gốc nằm ngay tại đó để đối chiếu.`)
  if (failures.formulas) warnings.push(`${failures.formulas} công thức không đọc được nên giữ dạng ảnh.`)
  if (failures.images) warnings.push(`${failures.images} hình không đưa vào được (tối đa ${MAX_DOCUMENT_IMAGES} hình).`)
  if (list(structure?.pages).some((page, position) => !textLayer[Number.isSafeInteger(page?.page_idx) ? page.page_idx : position])) warnings.push('Có trang quét không có lớp chữ: chữ tiếng Việt đọc từ ảnh thường mất dấu, cần sửa lại.')
  return { document, title, warnings }
}
