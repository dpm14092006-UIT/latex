import { MAX_TABLE_COLUMNS } from '../services/document/DocumentData.js'

// Only infer rectangular, multi-row, multi-column grids. Ambiguous or very
// large clipboard text stays with ProseMirror's normal paste path, untruncated.
export function parseSpreadsheetText(input) {
  if (!input || input.length > 1_000_000 || !input.includes('\t')) return null
  const text = input.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  const rows = []
  let row = []
  let cells = 0
  let breaks = 0
  let pos = 0
  while (pos <= text.length) {
    if (++cells > 10_000 || row.length >= MAX_TABLE_COLUMNS) return null
    let value = ''
    if (text[pos] === '"') {
      pos++
      for (;;) {
        const end = text.indexOf('"', pos)
        if (end < 0) return null
        value += text.slice(pos, end)
        pos = end + 1
        if (text[pos] !== '"') break
        value += '"'
        pos++
      }
      if (pos < text.length && text[pos] !== '\t' && text[pos] !== '\n') return null
      breaks += value.split('\n', 10_002).length - 1
      if (breaks > 10_000) return null
    } else {
      const start = pos
      while (pos < text.length && text[pos] !== '\t' && text[pos] !== '\n') pos++
      value = text.slice(start, pos)
    }
    row.push(value)
    if (text[pos++] === '\t') continue
    if (row.length < 2 || (rows.length && row.length !== rows[0].length)) return null
    rows.push(row)
    if (pos >= text.length) break
    row = []
  }
  return rows.length >= 2 && rows.some(r => r[0].trim()) ? rows : null
}

export function spreadsheetTransaction(state, text) {
  const { $from, $to } = state.selection
  const { schema } = state
  if ($from.depth !== 1 || !$from.sameParent($to) || $from.parent.type.name !== 'paragraph'
    || !schema.nodes.table || !schema.nodes.hardBreak) return null
  const rows = parseSpreadsheetText(text)
  if (!rows) return null
  const table = schema.node('table', null, rows.map(row => schema.node('tableRow', null, row.map(value => {
    const content = []
    for (const [index, line] of value.split('\n').entries()) {
      if (index) content.push(schema.node('hardBreak'))
      if (line) content.push(schema.text(line))
    }
    return schema.node('tableCell', null, schema.node('paragraph', null, content))
  }))))
  return state.tr.replaceSelectionWith(table, false).setMeta('paste', true).setMeta('uiEvent', 'paste').scrollIntoView()
}
