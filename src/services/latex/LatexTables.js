import { normalizeTableStyle } from '../tables/TableStyles.js'
import { tableCaptionParts, tableCaptionText } from '../tables/TableCaptions.js'
import { latexEscape } from './LatexPrimitives.js'
import { analyzeTableLayout, tableCellText } from './LatexTableLayout.js'

const TABLE_STRIPE_COLOR = 'F2F2F2'
const TABLE_HEADER_COLOR = 'E6E6E6'

export function renderLatexTable(node, context, {nodeLatex, latexTextWithMath, tableNoteLatex, safeLabel}) {
  const style = normalizeTableStyle(node.attrs)
  const ruled = ['academic', 'striped', 'shaded'].includes(style.tableStyle)
  const { grid, coloured, padded, rows, columns, headerRows, lengths, widths, alignments, wraps, spanContinues } = analyzeTableLayout(node, style)
  const ragged = align => align === 'right' ? '\\raggedleft' : align === 'center' ? '\\centering' : '\\raggedright'
  const columnType = (align, width, wrap) => wrap
    ? `>{${ragged(align)}\\arraybackslash}p{${width.toFixed(4)}\\linewidth}`
    : align === 'right' ? 'r' : align === 'center' ? 'c' : 'l'
  const columnSpec = widths.map((width, index) => columnType(alignments[index], width, wraps[index])).join(grid ? '|' : '')
  const specification = grid ? `|${columnSpec}|` : padded ? columnSpec : `@{}${columnSpec}@{}`
  // Rows merged vertically form one stripe group; colortbl would paint a
  // continuation row over the \multirow text, so such groups stay unshaded.
  const stripedRows = new Set()
  if (style.tableStyle === 'striped') {
    let groupStart = headerRows
    let groupIndex = 0
    for (let index = headerRows; index < rows.length; index += 1) {
      if (spanContinues[index]) continue
      if (groupIndex % 2 === 1 && groupStart === index) stripedRows.add(index)
      groupIndex += 1
      groupStart = index + 1
    }
  }
  const cellContext = { ...context, inTable: true, tableHeaderPlain: !style.headerBold }
  const cellSpec = (item, align, wrap) => {
    const width = widths.slice(item.column, item.column + item.colspan).reduce((sum, part) => sum + part, 0)
    // A merged paragraph cell also owns the padding (and grid rules) between
    // the spanned columns; anything else shifts the following cells sideways.
    const gaps = item.colspan - 1
    const type = wrap && gaps
      ? `>{${ragged(align)}\\arraybackslash}p{\\dimexpr ${width.toFixed(4)}\\linewidth+${2 * gaps}\\tabcolsep${grid ? `+${gaps}\\arrayrulewidth` : ''}\\relax}`
      : columnType(align, width, wrap)
    if (grid) return `${item.column === 0 ? '|' : ''}${type}|`
    if (padded) return type
    return `${item.column === 0 ? '@{}' : ''}${type}${item.column + item.colspan === columns ? '@{}' : ''}`
  }
  // Shaded header rows are all coloured, so a merged header cell is typeset
  // from its last row (`\multirow{-n}`) where no later \rowcolor covers it.
  const deferred = new Map()
  const continuation = new Map()
  for (const [start, row] of rows.entries()) {
    for (const item of row) {
      for (let offset = 1; offset < item.rowspan; offset += 1) continuation.set(`${start + offset}:${item.column}`, { item, last: offset === item.rowspan - 1 })
    }
  }
  // The next row already indexes the merged cells crossing this boundary.
  const gridRule = rowIndex => {
    if (!spanContinues[rowIndex]) return '\\hline\n'
    const ranges = []
    let rangeStart = 0
    for (let column = 0; column < columns;) {
      const merged = continuation.get(`${rowIndex + 1}:${column}`)
      if (merged) {
        if (rangeStart < column) ranges.push(`\\cline{${rangeStart + 1}-${column}}`)
        column += merged.item.colspan
        rangeStart = column
      } else {
        column += 1
      }
    }
    if (rangeStart < columns) ranges.push(`\\cline{${rangeStart + 1}-${columns}}`)
    return ranges.length ? `${ranges.join('')}\n` : ''
  }
  // A short table is never split across pages; a long one never leaves a
  // single body row alone on its first or last page.
  const bodyRows = rows.length - headerRows
  const keepWithNext = new Set(bodyRows <= 10
    ? Array.from({ length: Math.max(0, bodyRows - 1) }, (_, index) => headerRows + index)
    : [headerRows, rows.length - 2])
  const renderRow = (row, rowIndex) => {
    const cellsByColumn = new Map(row.map(item => [item.column, item]))
    const values = []
    for (let column = 0; column < columns;) {
      const item = cellsByColumn.get(column)
      if (!item) {
        const covered = continuation.get(`${rowIndex}:${column}`)
        if (!covered) {
          values.push('')
          column += 1
          continue
        }
        // Keep a horizontally merged block as one cell in its continuation
        // rows so grid tables do not draw vertical rules through it.
        const content = covered.last ? deferred.get(covered.item) || '' : ''
        const align = covered.item.align || (covered.item.colspan > 1 && rowIndex < headerRows ? 'center' : alignments[column])
        values.push(covered.item.colspan > 1 || (content && align !== alignments[column])
          ? `\\multicolumn{${covered.item.colspan}}{${cellSpec(covered.item, align, wraps.slice(column, column + covered.item.colspan).some(Boolean))}}{${content}}`
          : content)
        column += covered.item.colspan
        continue
      }
      let value = nodeLatex(item.cell, cellContext).trim().replace(/\\par\s*$/u, '')
      const wrap = wraps.slice(column, column + item.colspan).some(Boolean)
      // Group headers spanning several columns are centred, as in booktabs.
      const align = item.align || (item.colspan > 1 && rowIndex < headerRows ? 'center' : alignments[column])
      if (item.rowspan > 1) {
        // `=` keeps merged text inside the paragraph column instead of using
        // its natural width, which would run past the column and the margin.
        const multirow = rows => `\\multirow{${rows}}{${wrap ? '=' : '*'}}{${value}}`
        if (style.tableStyle === 'shaded' && rowIndex < headerRows) {
          deferred.set(item, multirow(-item.rowspan))
          value = ''
        } else {
          value = multirow(item.rowspan)
        }
      }
      if (item.colspan > 1 || align !== alignments[column]) value = `\\multicolumn{${item.colspan}}{${cellSpec(item, align, wrap)}}{${value}}`
      values.push(value)
      column += item.colspan
    }
    const color = style.tableStyle === 'shaded' && rowIndex < headerRows ? TABLE_HEADER_COLOR : stripedRows.has(rowIndex) ? TABLE_STRIPE_COLOR : ''
    // A page break inside a multirow would detach the continuation cells.
    return `${color ? `\\rowcolor[HTML]{${color}}` : ''}${values.join(' & ')} \\\\${spanContinues[rowIndex] || keepWithNext.has(rowIndex) ? '*' : ''}\n${grid ? gridRule(rowIndex) : ''}`
  }
  const topRule = ruled ? '\\toprule\n' : grid ? '\\hline\n' : ''
  const headerRule = headerRows && (ruled || style.tableStyle === 'minimal') ? '\\midrule\n' : ''
  const bottomRule = ruled ? '\\bottomrule\n' : ''
  const header = rows.slice(0, headerRows).map(renderRow).join('')
  const body = rows.slice(headerRows).map((row, index) => renderRow(row, index + headerRows)).join('')
  // Coloured rows would otherwise show white gaps around the booktabs rules.
  const sizeCommand = `\\${style.fontSize}`
  const tableStyle = String.raw`\begingroup
${sizeCommand}
\setlength{\tabcolsep}{${grid ? 5 : 4}pt}
\renewcommand{\arraystretch}{${style.rowSpacing}}
\setlength{\extrarowheight}{1pt}
${coloured ? String.raw`\setlength{\aboverulesep}{0pt}
\setlength{\belowrulesep}{0pt}
` : ''}\setlength{\parskip}{0pt}
\setlength{\parindent}{0pt}
`

  const tableNumber = context.inTable ? 0 : (context.tableIndex = (context.tableIndex || 0) + 1)
  const tabularBody = `\\begin{tabular}{${specification}}\n${topRule}${header}${headerRule}${body}${bottomRule}\\end{tabular}`
  const tabular = `${tableStyle}${tabularBody}\n\\endgroup`
  if (context.inTable) return `${tabular}\n`

  // Table No. is author-supplied; the title stays independent of numbering.
  const captionText = tableCaptionText(node.attrs)
  const caption = latexTextWithMath(captionText)
  const note = tableNoteLatex(node.attrs?.note)
  const requestedLabel = safeLabel(node.attrs?.label) || `tab:table-${tableNumber}`
  context.tableLabels ||= new Set()
  let label = requestedLabel
  let duplicate = 2
  while (context.tableLabels.has(label)) label = `${requestedLabel.slice(0, 94)}-${duplicate++}`
  context.tableLabels.add(label)
  // Cross-references must follow the author's designation, never longtable's
  // internal counter. Missing designations remain unresolved instead of guessing.
  const designation = tableCaptionParts(node.attrs).tableNumber || '??'
  const labelBlock = `\\vietlatextablelabel{${latexEscape(designation)}}{${label}}`
  const captionBelow = style.captionPosition === 'bottom'
  const estimatedLines = rows.reduce((total, row) => total + Math.max(1, ...row.map(({ cell, column, colspan }) => Math.ceil(tableCellText(cell).length / Math.max(8, widths.slice(column, column + colspan).reduce((sum, width) => sum + width, 0) * 80)))), 0)
  const fullWidth = context.twoColumn && (rows.length > 24 || estimatedLines > 40)
  if (!context.twoColumn || fullWidth) {
    const heading = `${topRule}${header}${headerRule}`
    // longtable supports unnumbered captions without loading caption.sty,
    // which would override caption formatting in journal classes such as IEEE.
    const captionRow = caption ? `\\caption*{${caption}} \\\\\n` : ''
    const firstHead = `${captionBelow ? '' : captionRow}${heading}`
    const lastFoot = `${bottomRule}${captionBelow ? captionRow : ''}`
    // The note follows the last row, so it shrinks the gap after the table and
    // is kept on the same page as that row.
    const noteBlock = note ? `\\nopagebreak\n\\par\\vspace{3pt}\n{\\footnotesize\\setlength{\\parindent}{0pt}${note}\\par}\n\\vspace{\\LTpost}\n` : ''
    return `${fullWidth ? '\\onecolumn\n' : ''}${tableStyle}${note ? '\\setlength{\\LTpost}{0pt}\n' : ''}\\begin{longtable}{${specification}}\n\\noalign{${labelBlock}}\n${firstHead}\\endfirsthead\n${heading}\\endhead\n${bottomRule}\\endfoot\n${lastFoot}\\endlastfoot\n${body}\\end{longtable}\n${noteBlock}\\endgroup\n${fullWidth ? '\\twocolumn\n' : ''}\n`
  }
  const captionBlock = caption
    ? `\\par\\vspace{\\abovecaptionskip}\n{\\small ${caption}\\par}\n\\vspace{\\belowcaptionskip}\n`
    : ''
  // A double-column float can silently pass several sections. Start wide
  // tables above the next pair of columns and keep narrow ones inline.
  const naturalWidth = lengths.reduce((sum, length, index) => sum + (wraps[index] ? Math.min(length, 20) : length) + 2, 0)
  const wide = naturalWidth > 52
  const start = wide ? '\\twocolumn[{\\begin{minipage}{\\textwidth}' : '\\par\\medskip\\noindent\\begin{minipage}{\\linewidth}'
  const end = wide ? '\\end{minipage}}]' : '\\end{minipage}\\par\\medskip'
  // The note comes last, as in a long table, and is set exactly as wide as
  // the table so it lines up with the table edges instead of the text block.
  // A table still wider than the space it gets is scaled down to fit instead
  // of running into the margin or the other column.
  // The style settings stay outside the box, where their line ends are not spaces.
  const noteBox = note ? `\\noindent\\parbox{\\vietlatextablewidth}{\\vspace{3pt}\n\\footnotesize\\setlength{\\parindent}{0pt}\\setlength{\\parskip}{0pt}${note}\\par}\n` : ''
  return `${start}\n\\centering\n${labelBlock}\n${captionBelow ? '' : captionBlock}${tableStyle}\\setbox0=\\hbox{${tabularBody}}%\n\\ifdim\\wd0>\\linewidth\\setbox0=\\hbox{\\resizebox{\\linewidth}{!}{\\box0}}\\fi\n\\xdef\\vietlatextablewidth{\\the\\wd0}%\n\\leavevmode\\box0\\par\n\\endgroup\n${captionBelow ? captionBlock : ''}${noteBox}${end}\n\n`
}
