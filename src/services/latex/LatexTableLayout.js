import { MAX_TABLE_COLUMNS } from '../document/DocumentData.js'
import { normalizeCellAlign, tableHeaderRowCount } from '../tables/TableStyles.js'

export function tableCellText(node) {
  if (node?.type === 'text') return node.text || ''
  if (node?.type === 'inlineMath' || node?.type === 'blockMath') return String(node.attrs?.latex || '')
  return (node?.content || []).map(tableCellText).join(' ')
}

// Widths of Latin Modern Roman in em: close enough to tell whether a table fits one column.
function textWidth(value) {
  let width = 0
  for (const char of value) width += /\p{Lu}/u.test(char) ? 0.72 : /[\p{L}\d–+=<>−]/u.test(char) ? 0.5 : 0.32
  return width
}
function cellWidth(node) {
  if (node?.type === 'inlineMath' || node?.type === 'blockMath') {
    return textWidth(tableCellText(node).replace(/\\(?:math\w+|text\w*|left|right|hat|bar|tilde|operatorname)\b/gu, '').replace(/\\[a-zA-Z]+/gu, 'x').replace(/[{}^_\\\s]/gu, ''))
  }
  if (node?.type === 'text') return textWidth(node.text || '')
  return (node?.content || []).reduce((sum, child) => sum + cellWidth(child), 0)
}

/** Natural table width in em; wrapped columns count with the least width that still reads well. */
export function naturalTableWidth({ rows, columns, headerRows, wraps }, headerBold) {
  const widths = Array(columns).fill(1)
  for (const [rowIndex, row] of rows.entries()) {
    for (const { cell, column, colspan } of row) {
      const width = cellWidth(cell) * (headerBold && rowIndex < headerRows ? 1.15 : 1) / colspan
      for (let index = column; index < column + colspan; index += 1) widths[index] = Math.max(widths[index], wraps[index] ? Math.min(width, 10) : width)
    }
  }
  return widths.reduce((sum, width) => sum + width, 0)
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

  return { grid, coloured, padded, rows, columns, headerRows, lengths, widths, alignments, wraps, spanContinues }
}
