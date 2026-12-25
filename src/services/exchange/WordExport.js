import { citationKeys, isAuthorYearStyle, parseBibtex, resolveCitationStyle, shortAuthors } from '../citations/Bibliography.js'
import { MAX_TABLE_COLUMNS } from '../document/DocumentData.js'
import { downloadBlob, safeFileName } from '../workspace/ArchiveService.js'
import { tableCaptionText } from '../tables/TableCaptions.js'
import { tableHeaderRowCount } from '../tables/TableStyles.js'
import { labelledTargets } from '../document/References.js'
import { tableNoteContent } from '../tables/TableNoteContent.js'
import { withFiles } from '../workspace/StoredFiles.js'
import { WORD_PAGE_BREAK, attr, markWords } from './PandocAst.js'

export function toWordAst(doc, title, settings = {}, templateSource = '') {
  const style = resolveCitationStyle(settings.citationStyle, templateSource)
  const byKey = new Map(parseBibtex(settings.bibliography || '').map(entry => [entry.key, entry]))
  // Word numbers neither headings nor formulas here, so a reference names the heading or shows the number its author typed.
  const targets = new Map(labelledTargets(doc).map(target => [target.label, target]))
  const referenceText = label => {
    const target = targets.get(label)
    return target?.kind === 'heading' ? target.name : target?.number || `[${label}]`
  }
  function inline(node) {
    if (node.type === 'text') {
      let output = (node.marks || []).some(mark => mark.type === 'code')
        ? [{ t: 'Code', c: [attr, node.text] }]
        : node.text.split(/(\s+)/).filter(Boolean).map(part => /^\s+$/.test(part) ? { t: 'Space' } : { t: 'Str', c: part })
      for (const mark of node.marks || []) {
        if (mark.type === 'link') output = [{ t: 'Link', c: [attr, output, [mark.attrs.href, '']] }]
        else if (markWords[mark.type]) output = [{ t: markWords[mark.type], c: output }]
        else if (mark.type === 'highlight') output = [{ t: 'Span', c: [['', ['mark'], []], output] }]
      }
      return output
    }
    if (node.type === 'inlineMath' || node.type === 'blockMath') return [{ t: 'Math', c: [{ t: node.type === 'blockMath' ? 'DisplayMath' : 'InlineMath' }, node.attrs.latex] }]
    if (node.type === 'hardBreak') return [{ t: 'LineBreak' }]
    if (node.type === 'imageBlock') return [{ t: 'Image', c: [attr, [{ t: 'Str', c: node.attrs.alt || 'Ảnh' }], [node.attrs.src, '']] }]
    if (node.type === 'footnote') return [{ t: 'Note', c: [{ t: 'Para', c: tableNoteContent(node.attrs.text, { unicode: false }).flatMap(inline) }] }]
    if (node.type === 'citation') {
      if (typeof node.attrs?.sourceText === 'string' && node.attrs.sourceText) {
        const text = node.attrs.sourceText.split(/(\s+)/u).filter(Boolean).map(part => /^\s+$/u.test(part) ? { t: 'Space' } : { t: 'Str', c: part })
        return [{ t: 'Strong', c: text }]
      }
      const keys = citationKeys(node.attrs.key)
      if (!keys.length) return []
      const cite = (group, narrative = false) => ({ t: 'Cite', c: [group.map((key, index) => ({ citationId: key, citationPrefix: [], citationSuffix: [], citationMode: { t: narrative && index === 0 ? 'AuthorInText' : 'NormalCitation' }, citationNoteNum: 0, citationHash: 0 })), [{ t: 'Str', c: `[@${group.join('; @')}]` }]] })
      if (node.attrs?.mode === 'narrative' && !isAuthorYearStyle(style)) return keys.flatMap((key, index) => [...(index ? [{ t: 'Str', c: ';' }, { t: 'Space' }] : []), { t: 'Str', c: shortAuthors(byKey.get(key), 'and') || key }, { t: 'Space' }, cite([key])])
      return [cite(keys, node.attrs?.mode === 'narrative')]
    }
    if (node.type === 'crossReference') return [{ t: 'Str', c: referenceText(node.attrs.target) }]
    return []
  }
  function block(node) {
    const children = node.content || []
    if (node.type === 'heading') return { t: 'Header', c: [node.attrs.level, [node.attrs.label || '', [], []], children.flatMap(inline)] }
    if (node.type === 'bulletList') return { t: 'BulletList', c: children.map(child => (child.content || []).map(block)) }
    if (node.type === 'orderedList') return { t: 'OrderedList', c: [[node.attrs?.start || 1, { t: 'DefaultStyle' }, { t: 'DefaultDelim' }], children.map(child => (child.content || []).map(block))] }
    if (node.type === 'blockquote') return { t: 'BlockQuote', c: children.map(block) }
    if (node.type === 'codeBlock') return { t: 'CodeBlock', c: [attr, children.map(child => child.text || '').join('')] }
    if (node.type === 'horizontalRule') return { t: 'HorizontalRule' }
    if (node.type === 'pageBreak') return { t: 'RawBlock', c: ['openxml', WORD_PAGE_BREAK] }
    if (node.type === 'imageBlock' && String(node.attrs?.caption || '').trim()) {
      return { t: 'Figure', c: [attr, [null, [{ t: 'Plain', c: inline({ type: 'text', text: node.attrs.caption.trim() }) }]], [{ t: 'Plain', c: inline(node) }]] }
    }
    if (node.type === 'table') {
      const span = (cell, key) => {
        const value = cell.attrs?.[key] ?? 1
        if (!Number.isSafeInteger(value) || value < 1 || value > MAX_TABLE_COLUMNS) {
          throw new Error(`Bảng Word vượt giới hạn ${MAX_TABLE_COLUMNS} cột hoặc hàng gộp.`)
        }
        return value
      }
      let cols = 1
      const occupiedColumns = []
      for (const [rowIndex, row] of children.entries()) {
        let rowColumns = 0
        for (const cell of row.content || []) {
          const colspan = span(cell, 'colspan')
          const rowspan = span(cell, 'rowspan')
          while (rowColumns + colspan <= MAX_TABLE_COLUMNS && Array.from({ length: colspan }, (_, offset) => (occupiedColumns[rowColumns + offset] || 0) > rowIndex).some(Boolean)) rowColumns++
          rowColumns += colspan
          if (rowColumns > MAX_TABLE_COLUMNS) throw new Error(`Bảng Word vượt giới hạn ${MAX_TABLE_COLUMNS} cột.`)
          for (let offset = rowColumns - colspan; offset < rowColumns; offset++) occupiedColumns[offset] = rowIndex + rowspan
        }
        cols = Math.max(cols, rowColumns)
      }
      const pandocAlign = cell => ({ t: { left: 'AlignLeft', center: 'AlignCenter', right: 'AlignRight' }[cell.attrs?.align] || 'AlignDefault' })
      // Column alignment follows the alignment most single cells of the column use.
      const columnVotes = Array.from({ length: cols }, () => new Map())
      const occupied = []
      children.forEach((row, rowIndex) => {
        let column = 0
        for (const cell of row.content || []) {
          const colspan = span(cell, 'colspan')
          while (Array.from({ length: colspan }, (_, offset) => (occupied[column + offset] || 0) > rowIndex).some(Boolean)) column++
          if (colspan === 1 && column < cols) columnVotes[column].set(pandocAlign(cell).t, (columnVotes[column].get(pandocAlign(cell).t) || 0) + 1)
          for (let offset = 0; offset < colspan; offset++) occupied[column + offset] = rowIndex + span(cell, 'rowspan')
          column += colspan
        }
      })
      const columnSpecs = columnVotes.map(votes => [{ t: [...votes].sort((a, b) => b[1] - a[1])[0]?.[0] || 'AlignDefault' }, { t: 'ColWidthDefault' }])
      const rows = children.map(row => [attr, (row.content || []).map(cell => [attr, pandocAlign(cell), span(cell, 'rowspan'), span(cell, 'colspan'), (cell.content || []).map(block)])])
      const headCount = tableHeaderRowCount(node)
      const caption = tableCaptionText(node.attrs)
      return { t: 'Table', c: [[node.attrs?.label || '', [], []], [null, caption ? [{ t: 'Plain', c: tableNoteContent(caption, { unicode: false }).flatMap(inline) }] : []], columnSpecs, [attr, rows.slice(0, headCount)], [[attr, 0, [], rows.slice(headCount)]], [attr, []]] }
    }
    return { t: 'Para', c: node.type === 'paragraph' ? children.flatMap(inline) : inline(node) }
  }
  const frontmatter = settings.abstractEnabled ? [{ t: 'Div', c: [['', [], [['custom-style', 'Abstract']]], [
    { t: 'Para', c: [{ t: 'Strong', c: inline({ type: 'text', text: 'Abstract' }) }] },
    ...String(settings.abstract || '').split(/\n\s*\n/).filter(paragraph => paragraph.trim()).map(paragraph => ({ t: 'Para', c: inline({ type: 'text', text: paragraph.trim() }) })),
  ]] }] : []
  return { 'pandoc-api-version': [1, 23, 1], meta: { title: { t: 'MetaString', c: title }, author: { t: 'MetaString', c: settings.author || '' }, date: { t: 'MetaString', c: settings.date || '' } }, blocks: [...frontmatter, ...(doc.content || []).flatMap(node => {
    // Word has no table-note field, so the note follows the table as small text.
    const note = node.type === 'table' ? String(node.attrs?.note || '').replace(/\s+/gu, ' ').trim() : ''
    return note ? [block(node), { t: 'Para', c: [{ t: 'Emph', c: tableNoteContent(note).flatMap(inline) }] }] : [block(node)]
  })], _bibliography: settings.bibliography || '', _citationStyle: style }
}
export async function writeWord(doc, title, settings, templateSource, fileName = title) {
  if (!window.desktopAPI?.convertWord) throw new Error('Xuất Word hiện dùng trong ứng dụng desktop.')
  const { bytes } = await window.desktopAPI.convertWord('export', toWordAst(await withFiles(doc), title, settings, templateSource))
  downloadBlob(new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }), `${safeFileName(fileName)}.docx`)
}
