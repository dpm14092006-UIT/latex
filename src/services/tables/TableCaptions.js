// Table numbering belongs to the author. A null/missing field identifies an
// older caption that may still contain its own Table/Bảng designation.
export function tableCaptionParts(attrs = {}) {
  const caption = String(attrs?.caption || '').replace(/\s+/gu, ' ').trim()
  if (attrs?.tableNumber != null) return { tableNumber: String(attrs.tableNumber).trim(), caption }
  const legacy = /^(?:Table|Bảng)\s+([A-Za-z]?\.?\d+(?:\.\d+)*[A-Za-z]?|[IVXLCDM]+|\?+)(?:[.:](?:\s+|$)|\s+|$)(.*)$/iu.exec(caption)
  return legacy && legacy[1].length <= 50 ? { tableNumber: legacy[1], caption: legacy[2].trim() } : { tableNumber: '', caption }
}

export function tableCaptionText(attrs = {}) {
  const { tableNumber, caption } = tableCaptionParts(attrs)
  return tableNumber ? `Table ${tableNumber}${caption ? `. ${caption}` : ''}` : caption
}

// The legacy caption field can omit punctuation. In a normal paragraph that
// would also capture prose such as "Table 2 shows ..." and move it into a table.
function parseDesignation(paragraph) {
  if (!paragraph) return null
  const text = paragraph.trim().replace(/\s+/gu, ' ')
  const parts = tableCaptionParts({ caption: text })
  if (!parts.tableNumber) return null
  const suffix = text.slice(text.indexOf(' ') + 1 + parts.tableNumber.length)
  if (suffix && !/^[.:]/u.test(suffix)) return null
  return parts
}

export function typedTableCaption(attrs, paragraph) {
  return tableCaptionText(attrs) ? null : parseDesignation(paragraph)
}

// Some imports put "Table 6. Results" in the title and leave the separate
// number field blank. Use the printed number for references only.
export function tableReferenceNumber(attrs) {
  const { tableNumber, caption } = tableCaptionParts(attrs)
  return tableNumber || parseDesignation(caption)?.tableNumber || ''
}

export function normalizeTableCaptions(node) {
  if (!node || typeof node !== 'object') return node
  let attrs = node.attrs
  if (node.type === 'table' && attrs?.tableNumber == null) {
    const parts = tableCaptionParts(attrs)
    if (parts.tableNumber) attrs = { ...attrs, ...parts }
    else if (attrs && Object.hasOwn(attrs, 'tableNumber')) {
      attrs = { ...attrs }
      delete attrs.tableNumber
    }
  }
  const content = node.content?.map(normalizeTableCaptions)
  return attrs !== node.attrs || content?.some((child, index) => child !== node.content[index])
    ? { ...node, ...(attrs ? { attrs } : {}), ...(content ? { content } : {}) }
    : node
}
