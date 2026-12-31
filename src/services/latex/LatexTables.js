import { normalizeTableStyle } from '../tables/TableStyles.js'
import { tableCaptionText, tableReferenceNumber } from '../tables/TableCaptions.js'
import { latexEscape } from './LatexPrimitives.js'
import { analyzeTableLayout, fitTwoColumnTable } from './LatexTableLayout.js'

const TABLE_STRIPE_COLOR = 'F2F2F2'
const TABLE_HEADER_COLOR = 'E6E6E6'
// LaTeX's own limits hold tables back for pages. These let one that does not
// fit take the top of the next column or page. Unbreakable tables, images and
// equations would otherwise stretch the gaps inside a column.
export const twoColumnFloatSettings = String.raw`% Keep tables near their text and columns free of stretched gaps.
\setcounter{topnumber}{4}
\setcounter{dbltopnumber}{4}
\setcounter{totalnumber}{6}
\renewcommand{\topfraction}{0.9}
\renewcommand{\dbltopfraction}{0.9}
\renewcommand{\textfraction}{0.07}
\renewcommand{\floatpagefraction}{0.85}
\renewcommand{\dblfloatpagefraction}{0.85}
\raggedbottom`

/**
 * Moves a caption and a note typed as paragraphs around a two-column table into it.
 * The three parts, joined, are the whole table, so each still starts on its own source line.
 */
export function attachTableText(table, { caption = '', number = '', note = '' }) {
  const plain = value => value.trim().replace(/^\{\\(?:raggedright|centering|raggedleft)\n([\s\S]*)\\par\}$/u, '$1').trim()
  const long = table.includes('\\begin{longtable}')
  const label = /\\vietlatextablelabel\{((?:[^{}]|\{\})*)\}(\{[^{}]*\}\}?\n)/u.exec(table)
  const end = table.search(long ? /\\endgroup\n\\twocolumn\s*$/u : /(?:\\end\{minipage\}\n\\end\{table\}|\\end\{vietlatexwidetable\})\s*$/u)
  if (!label || end < 0) return null
  const bodyStart = label.index + label[0].length
  const designation = label[1] === '??' && number ? latexEscape(number) : label[1]
  const numberedStart = `${table.slice(0, label.index)}\\vietlatextablelabel{${designation}}${label[2]}`
  let before = '', body = table.slice(0, end)
  if (caption && long && caption.includes('\\footnote')) {
    // longtable drops caption footnotes. Keep the paragraph outside but
    // retain its number for references and attach any note below the table.
    before = caption
    body = numberedStart + table.slice(bodyStart, end)
  } else if (caption) {
    // Keep a typed paragraph distinguishable from the table's native caption on readback.
    const typed = long ? `\\caption*{\\begingroup ${plain(caption)}\\endgroup} \\\\\n`
      : `\\par\\vspace{\\abovecaptionskip}\n\\begingroup\\small ${plain(caption)}\\par\\endgroup\n\\vspace{\\belowcaptionskip}\n\\vspace{4pt}\n`
    before = numberedStart + typed
    body = table.slice(bodyStart, end)
  }
  const typedNote = !note ? '' : long ? `\\nopagebreak\n\\par\\vspace{3pt}\n{\\footnotesize\\noindent ${plain(note)}\\par}\n`
    : `\\noindent\\parbox{\\vietlatextablewidth}{\\vspace{3pt}\n\\footnotesize\\noindent ${plain(note)}\\par}\n`
  return note ? [before, body, typedNote + table.slice(end)] : [before, body + table.slice(end), '']
}

export function renderLatexTable(node, context, {nodeLatex, latexTextWithMath, tableNoteLatex, safeLabel}) {
  const style = normalizeTableStyle(node.attrs)
  const ruled = ['academic', 'striped', 'shaded'].includes(style.tableStyle)
  const layout = analyzeTableLayout(node, style)
  const { grid, coloured, padded, rows, columns, headerRows, alignments, spanContinues } = layout
  const fit = context.twoColumn && !context.inTable ? fitTwoColumnTable(layout, style) : null
  const { widths, wraps } = fit || layout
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
  const sizeCommand = `\\${fit?.fontSize || style.fontSize}`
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
  const designation = tableReferenceNumber(node.attrs) || '??'
  const labelBlock = `\\vietlatextablelabel{${latexEscape(designation)}}{${label}}`
  const captionBelow = style.captionPosition === 'bottom'
  const { wide, long: fullWidth } = fit || { wide: false, long: false }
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
  // A narrow table stays in place when it fits and otherwise opens the next
  // column; a wide one is set in place across both columns (WideTables.js).
  // The minipage keeps footnotes typed in cells, which a bare float drops.
  const start = wide ? '\\begin{vietlatexwidetable}' : '\\begin{table}[!htp]\n\\begin{minipage}{\\linewidth}'
  const end = wide ? '\\end{vietlatexwidetable}' : '\\end{minipage}\n\\end{table}'
  // The note comes last, as in a long table, and is set as wide as the table
  // so it lines up with its edges; under a very narrow table it gets more room.
  // A table still wider than the space it gets is scaled down to fit instead
  // of running into the margin or the other column.
  // The style settings stay outside the box, where their line ends are not spaces.
  const noteBox = note ? `\\noindent\\parbox{\\vietlatextablewidth}{\\vspace{3pt}\n\\footnotesize\\setlength{\\parindent}{0pt}\\setlength{\\parskip}{0pt}${note}\\par}\n` : ''
  return `${start}\n\\centering\n${labelBlock}\n${captionBelow || !caption ? '' : `${captionBlock}\\vspace{4pt}\n`}${tableStyle}\\setbox0=\\hbox{${tabularBody}}%\n\\ifdim\\wd0>\\linewidth\\setbox0=\\hbox{\\resizebox{\\linewidth}{!}{\\box0}}\\fi\n\\xdef\\vietlatextablewidth{\\ifdim\\wd0<0.6\\linewidth 0.6\\linewidth\\else\\the\\wd0\\fi}%\n\\leavevmode\\box0\\par\n\\endgroup\n${captionBelow ? captionBlock : ''}${noteBox}${end}\n\n`
}
