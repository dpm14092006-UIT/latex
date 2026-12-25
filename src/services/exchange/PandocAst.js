export const PANDOC_ALIGNMENTS = { AlignLeft: 'left', AlignCenter: 'center', AlignRight: 'right' }

export const attr = ['', [], []]
export const wordMarks = { Strong: 'bold', Emph: 'italic', Strikeout: 'strike', Underline: 'underline', Superscript: 'superscript', Subscript: 'subscript' }
export const markWords = Object.fromEntries(Object.entries(wordMarks).map(([word, mark]) => [mark, word]))
// The backend accepts exactly this raw block; Pandoc has no page-break node.
export const WORD_PAGE_BREAK = '<w:p><w:r><w:br w:type="page"/></w:r></w:p>'
export const paragraph = content => ({ type: 'paragraph', ...(content.length ? { content } : {}) })
// Matches the footnote limit of isValidDocument.
export const MAX_FOOTNOTE_CHARS = 5000
// Pandoc containers do not all store visible text in the same slot. Walking
// their tuple arrays generically drops Link/Code/Math and leaks attributes.
export function plain(items = [], math = value => value) {
  if (!Array.isArray(items)) return ''
  const nested = value => plain(value, math)
  return items.map(item => {
    if (!item || typeof item !== 'object') return ''
    if (item.t === 'Str') return item.c || ''
    if (['Space', 'SoftBreak', 'LineBreak'].includes(item.t)) return ' '
    if (item.t === 'Math') return typeof item.c?.[1] === 'string' ? math(item.c[1]) : ''
    if (['Code', 'CodeBlock'].includes(item.t)) return typeof item.c?.[1] === 'string' ? item.c[1] : ''
    if (['Link', 'Image', 'Span', 'Quoted', 'Cite'].includes(item.t)) return nested(item.c?.[1])
    if (item.t === 'Header') return nested(item.c?.[2])
    if (item.t === 'Div') return nested(item.c?.[1])
    if (['BulletList', 'OrderedList'].includes(item.t)) return (item.t === 'BulletList' ? item.c : item.c?.[1] || []).map(blocks => nested(blocks)).join(' ')
    if (item.t === 'RawInline' || item.t === 'RawBlock') return ''
    return Array.isArray(item.c) ? nested(item.c) : ''
  }).join('')
}
// Captions, notes and footnotes are plain text in which $...$ marks a formula.
export const plainWithMath = items => plain(items, latex => `$${latex}$`)
export function dataUrlToBlob(url) {
  const match = /^data:([^;,]*)((?:;[^;,]*)*?)(;base64)?,(.*)$/s.exec(String(url || ''))
  if (!match) throw new Error('Ảnh trong tài liệu Word không hợp lệ.')
  const text = match[3] ? atob(match[4].replace(/\s/g, '')) : decodeURIComponent(match[4])
  const bytes = match[3] ? Uint8Array.from(text, character => character.charCodeAt(0)) : new TextEncoder().encode(text)
  return new Blob([bytes], { type: match[1] || 'application/octet-stream' })
}


