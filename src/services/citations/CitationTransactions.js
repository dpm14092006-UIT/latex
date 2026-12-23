import { closeHistory } from '@tiptap/pm/history'
import { isCitationKey } from './Bibliography.js'
import { hasConflictingSuffixChoices } from './CitationScanner.js'

// A removed citation leaves the text it was linked from, in bold; without any, nothing.
export function removeCitation(tr, schema, from, to, sourceText, citationMarks) {
  if (!sourceText) return tr.delete(from, to)
  const marks = citationMarks.filter(mark => mark.type.name !== 'bold')
  const bold = schema.marks.bold?.create()
  if (bold) marks.push(bold)
  return tr.replaceWith(from, to, schema.text(sourceText, marks))
}

export function linkCitationTransaction(state, scan, choices, entries) {
  if (!scan || state.doc !== scan.doc) throw Error('Nội dung tài liệu đã thay đổi. Hãy quét lại trước khi liên kết.')
  if (scan.referenceSignature !== JSON.stringify(entries.map(({ key, type, fields }) => ({ key, type, fields })))) throw Error('Danh mục REF đã thay đổi. Hãy quét lại trước khi liên kết.')
  const counts = new Map()
  for (const entry of entries) counts.set(entry.key, (counts.get(entry.key) || 0) + 1)
  const selected = scan.rows.filter(row => Array.isArray(choices[row.id]) && choices[row.id].length)
  if (!selected.length) return null
  const tr = state.tr
  for (const row of [...selected].sort((a, b) => b.from - a.from)) {
    const keys = [...new Set(choices[row.id])]
    if (hasConflictingSuffixChoices(row, choices[row.id])) throw Error('Các hậu tố a/b chỉ các bài khác nhau. Không chọn cùng một REF cho hai hậu tố; hãy đối chiếu tiêu đề/DOI.')
    if (choices[row.id].length !== row.groups.length || keys.length > 50 || keys.some(key => !isCitationKey(key) || counts.get(key) !== 1)) throw Error('Nguồn được chọn thiếu, trùng khóa hoặc chưa hỗ trợ. Hãy quét và chọn lại.')
    if (state.doc.textBetween(row.from, row.to, '', node => node.type.name === 'hardBreak' ? ' ' : '\uFFFC') !== row.text) throw Error('Vị trí trích dẫn đã thay đổi. Hãy quét lại.')
    const marks = state.doc.resolve(row.from).marks().filter(mark => !['code', 'link'].includes(mark.type.name))
    const mode = row.mode || (row.kind === 'narrative' ? 'narrative' : 'parenthetical')
    const replacement = []
    const segments = row.segments || [{ indexes: choices[row.id].map((_, index) => index), suffixText: row.suffixText }]
    const sourceParts = []
    for (const [index, segment] of segments.entries()) {
      const segmentKeys = [...new Set(segment.indexes.map(groupIndex => choices[row.id][groupIndex]))]
      sourceParts.push({
        key: segmentKeys.join(','),
        separatorBefore: index ? '; ' : '',
        suffixText: segment.suffixText || '',
      })
    }
    replacement.push(state.schema.nodes.citation.create({
      key: keys.join(','),
      mode,
      sourceText: row.text,
      sourceParts,
    }, null, marks))
    tr.replaceWith(row.from, row.to, replacement)
  }
  return { transaction: closeHistory(tr), count: selected.length }
}

export function removeAllCitationTransaction(state) {
  const ranges = []
  state.doc.descendants((node, position) => {
    if (node.type.name === 'citation') ranges.push({ from: position, to: position + node.nodeSize, sourceText: node.attrs.sourceText, marks: node.marks })
  })
  if (!ranges.length) return null
  const transaction = state.tr
  for (const range of ranges.reverse()) {
    removeCitation(transaction, state.schema, range.from, range.to, range.sourceText, range.marks)
  }
  return { transaction: closeHistory(transaction), count: ranges.length }
}
