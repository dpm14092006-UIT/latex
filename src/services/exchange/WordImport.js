import { ImageEncoder } from '../images/ImageEncoder.js'
import { isCitationKey } from '../citations/Bibliography.js'
import { isValidDocument } from '../document/DocumentData.js'
import { MAX_DOCUMENT_IMAGES, MAX_WORD_DOCUMENT_BYTES } from '../document/DocumentLimits.js'
import { tableCaptionParts } from '../tables/TableCaptions.js'
import { WORD_PAGE_BREAK, PANDOC_ALIGNMENTS, wordMarks, paragraph, plain, dataUrlToBlob, MAX_FOOTNOTE_CHARS } from './PandocAst.js'

export async function importWordAst(ast, { deduplicateTableHeader = true } = {}) {
  const warnings = new Set()
  for (const warning of Array.isArray(ast?._vietlatexWarnings) ? ast._vietlatexWarnings : []) {
    if (typeof warning === 'string' && warning.trim()) warnings.add(warning.slice(0, 300))
  }
  const encoder = new ImageEncoder()
  let imageCount = 0
  async function inline(items, marks = []) {
    const result = []
    for (const item of items || []) {
      // ProseMirror rejects empty text nodes, which Pandoc can emit (`\texttt{}`, empty Str).
      const text = value => { if (value) result.push({ type: 'text', text: value, ...(marks.length ? { marks } : {}) }) }
      if (item.t === 'Str') text(item.c)
      else if (['Space', 'SoftBreak'].includes(item.t)) text(' ')
      else if (item.t === 'LineBreak') result.push({ type: 'hardBreak' })
      else if (wordMarks[item.t]) result.push(...await inline(item.c, [...marks, { type: wordMarks[item.t] }]))
      else if (item.t === 'Code') { if (item.c[1]) result.push({ type: 'text', text: item.c[1], marks: [...marks, { type: 'code' }] }) }
      else if (item.t === 'Math') result.push({ type: item.c[0].t === 'DisplayMath' ? 'blockMath' : 'inlineMath', attrs: { latex: item.c[1] } })
      else if (item.t === 'Link') result.push(...await inline(item.c[1], [...marks, { type: 'link', attrs: { href: item.c[2][0] } }]))
      else if (item.t === 'Image') {
        if (!item.c[2][0]) { warnings.add('Một ảnh có định dạng chưa hỗ trợ đã được thay bằng mô tả.'); text(`[Ảnh: ${plain(item.c[1])}]`); continue }
        if (++imageCount > MAX_DOCUMENT_IMAGES) throw new Error(`Tài liệu Word có hơn ${MAX_DOCUMENT_IMAGES} ảnh. Hãy tách tài liệu trước khi nhập.`)
        const blob = dataUrlToBlob(item.c[2][0])
        const src = await encoder.encode(blob)
        result.push({ type: 'imageBlock', attrs: { src, alt: plain(item.c[1]), filename: '' } })
      } else if (item.t === 'Note') {
        const note = item.c.map(block => plain([block])).join(' ')
        if (note.length > MAX_FOOTNOTE_CHARS) warnings.add(`Chú thích dài hơn ${MAX_FOOTNOTE_CHARS} ký tự đã được rút gọn.`)
        result.push({ type: 'footnote', attrs: { text: note.slice(0, MAX_FOOTNOTE_CHARS) } })
      }
      else if (item.t === 'Span') result.push(...await inline(item.c[1], item.c[0][1]?.includes('mark') ? [...marks, { type: 'highlight', attrs: { color: null } }] : marks))
      else if (item.t === 'Quoted') { text('“'); result.push(...await inline(item.c[1], marks)); text('”') }
      else if (item.t === 'Cite') {
        const keys = (item.c[0] || []).map(citation => citation?.citationId)
        if (keys.length && keys.every(isCitationKey)) result.push({ type: 'citation', attrs: { key: keys.join(','), ...(item.c[0]?.[0]?.citationMode?.t === 'AuthorInText' ? { mode: 'narrative' } : {}) } })
        else result.push(...await inline(item.c[1], marks))
      }
      else { warnings.add(`Đã giản lược thành phần Word: ${item.t}`); const value = typeof item.c === 'string' ? item.c : plain(item.c); if (value) text(value) }
    }
    return result
  }
  async function blocks(items) {
    const result = []
    for (const item of items || []) {
      if (['Para', 'Plain', 'Header'].includes(item.t)) {
        const children = await inline(item.t === 'Header' ? item.c[2] : item.c)
        let current = []
        const flush = () => { if (current.length) { result.push(item.t === 'Header' ? { type: 'heading', attrs: { level: Math.min(3, item.c[0]), label: item.c[1][0] }, content: current } : paragraph(current)); current = [] } }
        for (const child of children) { if (['imageBlock', 'blockMath'].includes(child.type)) { flush(); result.push(child) } else current.push(child) }
        flush()
        if (!children.length) result.push(paragraph([]))
      } else if (item.t === 'BulletList' || item.t === 'OrderedList') {
        const content = await Promise.all((item.t === 'BulletList' ? item.c : item.c[1]).map(async row => {
          const children = await blocks(row)
          // Tiptap's listItem requires paragraph block*. Pandoc permits a
          // heading, image, code block or nested list as the first block.
          if (children[0]?.type !== 'paragraph') children.unshift(paragraph([]))
          return { type: 'listItem', content: children }
        }))
        result.push({ type: item.t === 'BulletList' ? 'bulletList' : 'orderedList', attrs: item.t === 'OrderedList' ? { start: item.c[0][0] } : {}, content })
      } else if (item.t === 'BlockQuote') result.push({ type: 'blockquote', content: await blocks(item.c) })
      else if (item.t === 'CodeBlock') result.push({ type: 'codeBlock', ...(item.c[1] ? { content: [{ type: 'text', text: item.c[1] }] } : {}) })
      else if (item.t === 'HorizontalRule') result.push({ type: 'horizontalRule' })
      else if (item.t === 'RawBlock' && item.c?.[0] === 'openxml' && item.c?.[1] === WORD_PAGE_BREAK) result.push({ type: 'pageBreak' })
      else if (item.t === 'Div') result.push(...await blocks(item.c[1]))
      else if (item.t === 'Table') {
        const headRows = item.c[3][1].map(row => [row, true])
        const rows = [...headRows, ...item.c[4].flatMap(body => [...body[2], ...body[3]].map(row => [row, false])), ...item.c[5][1].map(row => [row, false])]
        // Some DOCX/Pandoc combinations include the final table-head row a
        // second time as the first body row. Drop that boundary duplicate so
        // it does not appear twice in the editor and exported documents.
        const rowSignature = row => JSON.stringify((row?.[1] || []).map(cell => [cell?.[2] || 1, cell?.[3] || 1, plain(cell?.[4]).replace(/\s+/gu, ' ').trim()]))
        while (deduplicateTableHeader && headRows.length && rows[headRows.length]?.[0] && rowSignature(headRows.at(-1)[0]) === rowSignature(rows[headRows.length][0])) rows.splice(headRows.length, 1)
        // Cell alignment wins; a row without merged cells falls back to the column alignment.
        const columnAligns = (item.c[2] || []).map(spec => PANDOC_ALIGNMENTS[spec?.[0]?.t] || null)
        const cellAlign = (row, cell, index) => PANDOC_ALIGNMENTS[cell[1]?.t] || (row[1].length === columnAligns.length ? columnAligns[index] : null)
        const content = await Promise.all(rows.map(async ([row, header]) => ({ type: 'tableRow', content: await Promise.all(row[1].map(async (cell, index) => {
          const align = cellAlign(row, cell, index)
          return { type: header ? 'tableHeader' : 'tableCell', attrs: { rowspan: cell[2], colspan: cell[3], ...(align ? { align } : {}) }, content: await blocks(cell[4]) }
        })) })))
        const caption = item.c[1][1].map(block => plain([block])).join(' ').trim()
        const requestedLabel = item.c[0][0] || ''
        const label = /^[A-Za-z0-9:._-]{1,100}$/.test(requestedLabel) ? requestedLabel : ''
        const parts = tableCaptionParts({ caption })
        if (parts.caption.length > 500) warnings.add('Chú thích bảng dài hơn 500 ký tự đã được rút gọn.')
        result.push({ type: 'table', attrs: { caption: parts.caption.slice(0, 500), ...(parts.tableNumber ? { tableNumber: parts.tableNumber } : {}), label }, content })
      } else if (item.t === 'Figure') {
        const caption = Array.isArray(item.c[1]?.[1]) ? item.c[1][1] : []
        const contents = await blocks(item.c[2])
        if (contents.length === 1 && contents[0].type === 'imageBlock') {
          const text = caption.map(block => plain([block])).join(' ').trim()
          if (text.length > 500) warnings.add('Chú thích hình dài hơn 500 ký tự đã được rút gọn.')
          contents[0].attrs.caption = text.slice(0, 500)
          result.push(...contents)
        } else {
          result.push(...contents, ...(caption.length ? await blocks(caption) : []))
        }
      }
      else warnings.add(`Thành phần Word chưa chuyển được: ${item.t}`)
    }
    return result.length ? result : [paragraph([])]
  }
  const document = { type: 'doc', content: await blocks(ast.blocks) }
  if (!isValidDocument(document)) throw new Error('Cấu trúc Word vượt giới hạn tài liệu; bản gốc vẫn được giữ nguyên.')
  return { document, warnings: [...warnings] }
}
export async function readWord(file) {
  if (!window.desktopAPI?.convertWord) throw new Error('Nhập Word hiện dùng trong ứng dụng desktop.')
  if (!file || file.size > MAX_WORD_DOCUMENT_BYTES) throw new Error('Tệp Word vượt 25 MB hoặc không hợp lệ.')
  const { ast } = await window.desktopAPI.convertWord('import', new Uint8Array(await file.arrayBuffer()))
  return importWordAst(ast)
}
