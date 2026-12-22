// Checks what the PDF engine recognised from page pictures against the text the
// PDF itself contains. Positions are in points from the top-left corner.
const strip = text => text.normalize('NFC').replace(/\s+/gu, '')
const isWord = text => /^\p{L}{2,12}$/u.test(text) && /\p{M}|đ/iu.test(text.normalize('NFD'))

// `transform` maps an item's matrix to the page as shown (pdf.js Util.transform with a scale-1 viewport).
export function pageText(items, { width, height }, transform = matrix => matrix) {
  const placed = items.flatMap(item => {
    if (typeof item?.str !== 'string' || !item.str.trim() || !Array.isArray(item.transform)) return []
    const matrix = transform(item.transform)
    return [{ text: item.str.normalize('NFC'), x: matrix[4], y: matrix[5], width: item.width || 0, size: Math.hypot(matrix[2], matrix[3]) || item.height || 1 }]
  })
  return placed.length ? { width, height, items: placed, plain: strip(placed.map(item => item.text).join('')) } : null
}

// A Vietnamese word such as "số" can be taken for a formula (s\hat{0}). When the
// text around it is found on the page with a plain word in between, use that word.
export function restoreWords(spans, layer) {
  if (!layer) return spans
  return spans.map((span, index) => {
    if (span?.type !== 'equation_inline') return span
    const near = item => item?.type === 'text' && typeof item.content === 'string' ? strip(item.content) : ''
    const before = near(spans[index - 1]).slice(-12), after = near(spans[index + 1]).slice(0, 8)
    if (before.length + after.length < 6 || !before) return span
    for (let at = layer.plain.indexOf(before); at >= 0; at = layer.plain.indexOf(before, at + 1)) {
      const start = at + before.length
      const end = after ? layer.plain.indexOf(after, start) : -1
      if (end > start && end - start <= 12 && isWord(layer.plain.slice(start, end))) return { type: 'text', content: layer.plain.slice(start, end) }
    }
    return span
  })
}

function itemsIn(layer, bbox) {
  if (!layer || !Array.isArray(bbox) || bbox.length !== 4) return []
  const [left, top, right, bottom] = [bbox[0] * layer.width, bbox[1] * layer.height, bbox[2] * layer.width, bbox[3] * layer.height]
  return layer.items.filter(item => item.x + item.width / 2 > left && item.x + item.width / 2 < right && item.y - item.size / 3 > top && item.y - item.size / 3 < bottom)
}

function mainSize(items) {
  const weight = new Map()
  for (const item of items) { const size = Math.round(item.size * 2) / 2; weight.set(size, (weight.get(size) || 0) + item.text.length) }
  return [...weight].sort((a, b) => b[1] - a[1])[0]?.[0] || 0
}

// Lines of a region; raised or lowered small text joins the line it belongs to.
function regionLines(items) {
  const size = mainSize(items)
  const lines = []
  for (const item of items.filter(entry => entry.size >= size * 0.85).sort((a, b) => a.y - b.y)) {
    const line = lines.at(-1)
    if (line && item.y - line.y <= size * 0.5) line.items.push(item)
    else lines.push({ y: item.y, items: [item] })
  }
  for (const item of items.filter(entry => entry.size < size * 0.85)) {
    const line = lines.reduce((best, entry) => !best || Math.abs(entry.y - item.y) < Math.abs(best.y - item.y) ? entry : best, null)
    if (line) line.items.push({ ...item, script: item.y < line.y - size * 0.1 ? 'superscript' : item.y > line.y + size * 0.05 ? 'subscript' : '' })
  }
  // Text separated by less than a wide space is one segment.
  return lines.map(line => {
    const segments = []
    for (const item of line.items.sort((a, b) => a.x - b.x)) {
      const segment = segments.at(-1)
      if (segment && item.x - segment.end <= size * 0.8) { segment.items.push(item); segment.end = Math.max(segment.end, item.x + item.width) }
      else segments.push({ start: item.x, end: item.x + item.width, items: [item] })
    }
    return segments
  })
}

function segmentNodes(items) {
  const nodes = []
  let end = null
  for (const item of items) {
    const space = end !== null && item.x - end > item.size * 0.15 && !/\s$/u.test(nodes.at(-1).text) ? ' ' : ''
    const text = (space + item.text).replace(/\s+/gu, ' ')
    const last = nodes.at(-1)
    if (last && (last.marks?.[0].type || '') === (item.script || '')) last.text += text
    else nodes.push({ type: 'text', text, ...(item.script ? { marks: [{ type: item.script }] } : {}) })
    end = item.x + item.width
  }
  nodes[0].text = nodes[0].text.trimStart()
  nodes.at(-1).text = nodes.at(-1).text.trimEnd()
  const filled = nodes.filter(node => node.text)
  // Scientific notation, "2.1 × 10⁻²", reads better as a formula.
  if (filled.length === 2 && filled[1].marks?.[0].type === 'superscript' && /^[−-]?[\d.,]+\s*[×·]\s*10$/u.test(filled[0].text) && /^[−-]?\d+$/u.test(filled[1].text)) {
    const latex = `${filled[0].text.replace(/\s*[×·]\s*/u, '\\times').replace('−', '-')}^{${filled[1].text.replace('−', '-')}}`
    return [{ type: 'inlineMath', attrs: { latex } }]
  }
  return filled
}

// The engine can squeeze several printed rows into one. When the page shows more
// rows in the same columns, with practically every cell filled, rebuild the grid
// from the page text. Rows with empty cells are wrapped text and are left alone.
export function nativeTable(table, layer, bbox) {
  const cells = table.content.flatMap(row => row.content)
  const columns = table.content[0].content.length
  if (columns < 2 || cells.some(cell => cell.attrs.colspan > 1 || cell.attrs.rowspan > 1) || table.content.some(row => row.content.length !== columns)) return null
  const lines = regionLines(itemsIn(layer, bbox))
  if (lines.length <= table.content.length) return null
  const ranges = []
  for (const segment of lines.flat().sort((a, b) => a.start - b.start)) {
    const range = ranges.at(-1)
    if (range && segment.start < range.end) range.end = Math.max(range.end, segment.end)
    else ranges.push({ start: segment.start, end: segment.end })
  }
  if (ranges.length !== columns) return null
  const grid = lines.map(line => ranges.map(range => line.filter(segment => segment.start >= range.start && segment.end <= range.end).flatMap(segment => segment.items)))
  if (grid.some(row => row.filter(cell => cell.length).length < Math.max(2, columns - 1))) return null
  return {
    type: 'table',
    content: grid.map((row, index) => ({
      type: 'tableRow',
      content: row.map(items => ({ type: index ? 'tableCell' : 'tableHeader', attrs: { colspan: 1, rowspan: 1 }, content: [{ type: 'paragraph', ...(items.length ? { content: segmentNodes(items) } : {}) }] })),
    })),
  }
}

const numbersIn = text => text.match(/\d+(?:[.,]\d+)*/gu) || []
function readable(node) {
  if (node.type === 'text') return node.marks?.some(mark => ['superscript', 'subscript'].includes(mark.type)) ? ` ${node.text} ` : node.text
  if (node.type === 'inlineMath') return ` ${node.attrs.latex.replace(/\{,\}/gu, ',').replace(/[{}^_\\]/gu, ' ')} `
  return `${(node.content || []).map(readable).join('')}${node.type === 'paragraph' ? ' ' : ''}`
}

// True when every number printed in the region also stands in the table.
export function tableNumbersMatch(table, layer, bbox) {
  const count = new Map()
  for (const number of numbersIn(readable(table))) count.set(number, (count.get(number) || 0) + 1)
  return regionLines(itemsIn(layer, bbox)).flat().flatMap(segment => numbersIn(segmentNodes(segment.items).map(readable).join(''))).every(number => {
    const left = count.get(number) || 0
    count.set(number, left - 1)
    return left > 0
  })
}
