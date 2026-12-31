import { MAX_TABLE_COLUMNS } from '../document/DocumentData.js'
import { normalizeCellAlign, tableHeaderRowCount } from '../tables/TableStyles.js'

export function tableCellText(node) {
  if (node?.type === 'text') return node.text || ''
  if (node?.type === 'inlineMath' || node?.type === 'blockMath') return String(node.attrs?.latex || '')
  return (node?.content || []).map(tableCellText).join(' ')
}

export function analyzeTableLayout(node, style) {
  const grid = style.tableStyle === 'grid'
  const coloured = style.tableStyle === 'striped' || style.tableStyle === 'shaded'
  // colortbl paints \tabcolsep beyond each cell, so coloured tables keep the
  // outer padding instead of trimming it with @{}.
  const padded = grid || coloured
  const sourceRows = Array.isArray(node.content) ? node.content : []
  const occupiedUntil = []
  let columns = 0
  const rows = sourceRows.map((row, rowIndex) => {
    let column = 0
    const cells = []
    for (const cell of row.content || []) {
      const colspan = Math.max(1, Math.min(MAX_TABLE_COLUMNS, Number(cell.attrs?.colspan) || 1))
      const rowspan = Math.max(1, Math.min(MAX_TABLE_COLUMNS, Number(cell.attrs?.rowspan) || 1))
      while (true) {
        while ((occupiedUntil[column] || 0) > rowIndex) column += 1
        const overlaps = Array.from({ length: colspan }, (_, offset) => (occupiedUntil[column + offset] || 0) > rowIndex).some(Boolean)
        if (!overlaps) break
        column += 1
      }
      cells.push({ cell, column, colspan, rowspan, align: normalizeCellAlign(cell.attrs?.align) })
      for (let offset = 0; offset < colspan; offset += 1) {
        occupiedUntil[column + offset] = Math.max(occupiedUntil[column + offset] || 0, rowIndex + rowspan)
      }
      column += colspan
      columns = Math.max(columns, column)
    }
    return cells
  })
  columns = Math.max(1, columns)
  // A merged cell cannot extend below the last row of the table.
  for (const [rowIndex, row] of rows.entries()) for (const item of row) item.rowspan = Math.min(item.rowspan, rows.length - rowIndex)

  let headerRows = tableHeaderRowCount(node)
  const lengths = Array(columns).fill(4)
  const headerLabels = Array(columns).fill('')
  for (const row of rows.slice(0, headerRows)) {
    for (const { cell, column } of row) if (!headerLabels[column]) headerLabels[column] = tableCellText(cell).replace(/\s+/gu, ' ').trim()
  }
  for (const row of rows) {
    for (const { cell, column, colspan } of row) {
      const length = Math.max(4, Math.min(48, tableCellText(cell).replace(/\s+/gu, ' ').trim().length)) / colspan
      for (let offset = 0; offset < colspan; offset += 1) lengths[column + offset] = Math.max(lengths[column + offset], length)
    }
  }
  const weights = lengths.map(length => Math.sqrt(length))
  // Reserve the inter-column padding explicitly so the real table width stays
  // inside the text block instead of growing past the page margins. Grid
  // tables also keep the outer padding and vertical rules.
  const tableWidth = Math.max(0.6, 0.98 - 0.025 * (columns - 1) - (padded ? 0.03 : 0))
  const weightTotal = weights.reduce((sum, weight) => sum + weight, 0)
  const widths = weights.map(weight => tableWidth * weight / weightTotal)

  const valuesByColumn = Array.from({ length: columns }, () => [])
  const explicitByColumn = Array.from({ length: columns }, () => [])
  for (const [rowIndex, row] of rows.entries()) {
    for (const { cell, column, colspan, align } of row) {
      if (colspan !== 1) continue
      if (rowIndex >= headerRows) {
        const value = tableCellText(cell).trim()
        if (value) valuesByColumn[column].push(value)
      }
      if (rowIndex >= headerRows || headerRows === rows.length) explicitByColumn[column].push(align || 'auto')
    }
  }
  const alignments = valuesByColumn.map((values, column) => {
    // An alignment the user chose for most cells of a column wins over the
    // numeric-column heuristic; differing cells are overridden one by one.
    const counts = new Map()
    for (const align of explicitByColumn[column]) counts.set(align, (counts.get(align) || 0) + 1)
    const [chosen] = [...counts].sort((a, b) => b[1] - a[1])[0] || []
    if (chosen && chosen !== 'auto') return chosen
    if (/^\(?\s*n\s*,\s*k\s*\)?$/iu.test(headerLabels[column])) return 'left'
    if (values.length && values.every(value => /^[+−-]?(?:\d+(?:[.,]\d*)?|[.,]\d+)(?:[eE][+−-]?\d+)?\s*%?$/u.test(value))) return 'right'
    return 'left'
  })
  // Lists, display math, code, quotes, headings, rules and images need a
  // paragraph (p) column; l/c/r cells are LR mode and reject them.
  const blockColumns = Array(columns).fill(false)
  for (const row of rows) {
    for (const { cell, column, colspan } of row) {
      if (!(cell.content || []).some(child => child.type !== 'paragraph')) continue
      for (let offset = 0; offset < colspan; offset += 1) blockColumns[column + offset] = true
    }
  }
  const wraps = lengths.map((length, index) => blockColumns[index] || style.tableWidth === 'full' || (style.tableWidth === 'auto' && length > 28))

  let spanEnd = 0
  const spanContinues = rows.map((row, index) => {
    for (const item of row) spanEnd = Math.max(spanEnd, index + item.rowspan)
    return spanEnd > index + 1
  })
  // Repeated headers must include an entire merged group.
  while (headerRows > 0 && headerRows < rows.length && spanContinues[headerRows - 1]) headerRows++

  return { grid, coloured, padded, rows, columns, headerRows, widths, alignments, wraps, blockColumns, spanContinues }
}

// IEEE pages: two columns of 252 pt, 516 pt across both, about 670 pt tall.
const COLUMN_POINTS = 252, TEXT_POINTS = 516
// The tallest table that still fits one page with its caption and note.
const PAGE_POINTS = 560
// A taller table would leave too little text beside it in a column.
const COLUMN_TABLE_POINTS = 330
const FONT_POINTS = { scriptsize: 7, footnotesize: 8, small: 9, normalsize: 10 }

// Widths of Latin Modern Roman in em, rounded up a little so that a word
// estimated to fit really does.
function textWidth(value, math = false) {
  let width = 0
  for (const char of value) {
    if (math && /[+\-=<>−]/u.test(char)) width += 0.8
    else width += /[mwMW]/u.test(char) ? 0.9 : /\p{Lu}/u.test(char) ? 0.74 : /[\p{L}\d–+=<>−]/u.test(char) ? 0.51 : 0.33
  }
  return width
}

/** Natural width of a cell and that of its widest unbreakable part, both in em. */
function cellWidths(cell, bold) {
  let natural = 0, word = 0, widest = 0
  const visit = node => {
    const weight = bold || node?.marks?.some(mark => mark.type === 'bold') ? 1.15 : 1
    if (node?.type === 'inlineMath' || node?.type === 'blockMath') {
      // An explicit TeX space takes room even inside an unbreakable formula.
      const formula = tableCellText(node).replace(/\\ /gu, '~').replace(/\\(?:math\w+|text\w*|left|right|hat|bar|tilde|operatorname)\b/gu, '').replace(/\\[a-zA-Z]+/gu, 'x').replace(/[{}^_\\\s]/gu, '')
      const width = textWidth(formula, true) * weight
      natural += width
      word += width
      widest = Math.max(widest, word)
    } else if (node?.type === 'text') {
      for (const part of String(node.text || '').split(/(\s+|(?<=[-–/]))/u)) {
        if (!part) continue
        const width = /^\s/u.test(part) ? 0.33 : textWidth(part) * weight
        natural += width
        word = /^\s/u.test(part) || /[-–/]$/u.test(part) ? 0 : word + width
        widest = Math.max(widest, word, /^\s/u.test(part) ? 0 : width)
      }
    } else {
      for (const child of node?.content || []) visit(child)
      if (node?.type === 'paragraph') word = 0
    }
  }
  visit(cell)
  return { natural, widest }
}

/**
 * Finds how a table fits a two-column page. It stays in one column whenever it
 * reads well there: at its own size, then at 8 pt (the size IEEE sets tables
 * in), then with text wrapped inside its cells. Only a table that needs more
 * spans both columns. Widths are fractions of the space it gets.
 */
export function fitTwoColumnTable(layout, style) {
  const { grid, padded, rows, columns, headerRows } = layout
  const natural = Array(columns).fill(0.5), least = Array(columns).fill(0.5)
  const cells = rows.map((row, rowIndex) => row.map(({ cell, column, colspan }) => {
    const item = { column, colspan, ...cellWidths(cell, rowIndex < headerRows && style.headerBold) }
    for (let index = column; index < column + colspan; index += 1) {
      natural[index] = Math.max(natural[index], item.natural / colspan)
      least[index] = Math.max(least[index], item.widest / colspan)
    }
    return item
  }))
  // Lists, images and displayed formulas set their own width inside a cell.
  const blocks = layout.blockColumns
  blocks.forEach((block, index) => { if (block) { least[index] = Math.max(least[index], 8); natural[index] = Math.max(natural[index], 16) } })
  const padding = (columns - 1) * (grid ? 10 : 8) + (grid ? 10 + columns * 0.4 : padded ? 8 : 0)
  const own = FONT_POINTS[style.fontSize]
  const sizes = own > 8 ? [[style.fontSize, own], ['footnotesize', 8]] : [[style.fontSize, own]]
  const sum = values => values.reduce((total, value) => total + value, 0)
  const mayWrap = style.tableWidth !== 'natural' || blocks.some(Boolean)

  const attempt = (space, [fontSize, points], wrapped) => {
    const available = (space - padding) / points
    const lineHeight = points * 1.2 * Number(style.rowSpacing) + 1
    const full = style.tableWidth === 'full'
    if (!wrapped) {
      if (full || blocks.some(Boolean) || sum(natural) > available) return null
      return { fontSize, wraps: Array(columns).fill(false), widths: natural.map(width => width * points / space), height: rows.length * lineHeight }
    }
    if (!mayWrap || sum(least) > available) return null
    const linesOf = (item, widths) => Math.max(1, Math.ceil(item.natural * 1.08 / sum(widths.slice(item.column, item.column + item.colspan)) - 0.08))
    const totalLines = widths => cells.reduce((total, row) => total + Math.max(1, ...row.map(item => linesOf(item, widths))), 0)
    // Every column gets its longest word. The rest goes, step by step, where
    // it saves the most lines, and what saves none to the columns still short.
    const widths = [...least]
    let spare = available - sum(least)
    for (let lines = totalLines(widths); rows.length <= 60 && lines > rows.length;) {
      let best = null
      for (let column = 0; column < columns; column += 1) {
        const most = Math.min(spare, natural[column] * 1.08 - widths[column])
        for (let extra = 0.5; extra <= most + 0.49; extra += 0.5) {
          const step = Math.min(extra, most)
          const saved = lines - totalLines(widths.map((width, index) => index === column ? width + step : width))
          if (step > 0 && saved > 0 && (!best || saved / step > best.saved / best.step)) best = { column, step, saved }
        }
      }
      if (!best) break
      widths[best.column] += best.step
      spare -= best.step
      lines -= best.saved
    }
    const wish = natural.map((width, index) => Math.max(0, width - widths[index]))
    const wished = sum(wish)
    widths.forEach((width, index) => { widths[index] = width + (wished ? wish[index] * Math.min(full ? Infinity : 1, spare / wished) : full ? spare / columns : 0) })
    const wraps = natural.map((width, index) => full || blocks[index] || widths[index] < width - 0.01)
    let height = 0, deepest = 1
    for (const row of cells) {
      const lines = Math.max(1, ...row.map(item => linesOf(item, widths)))
      deepest = Math.max(deepest, lines)
      height += lineHeight + (lines - 1) * points * 1.2 * Number(style.rowSpacing)
    }
    return { fontSize, wraps, widths: widths.map(width => width * points / space), height, deepest }
  }
  const inColumn = fit => fit && fit.height <= COLUMN_TABLE_POINTS && (fit.deepest || 1) <= 5
  for (const wrapped of [false, true]) for (const size of sizes) {
    const fit = attempt(COLUMN_POINTS, size, wrapped)
    if (wrapped ? inColumn(fit) : fit && fit.height <= PAGE_POINTS) return { ...fit, wide: false, long: false }
  }
  let fit = null
  for (const wrapped of [false, true]) for (const size of sizes) fit ??= attempt(TEXT_POINTS, size, wrapped)
  // Too many columns even for the whole page: the table is scaled down as a whole.
  fit ??= { fontSize: sizes.at(-1)[0], wraps: layout.wraps, widths: layout.widths, height: rows.length * (sizes.at(-1)[1] * 1.2 * Number(style.rowSpacing) + 1) }
  return { ...fit, wide: true, long: fit.height > PAGE_POINTS }
}
