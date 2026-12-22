import { base64ByteLength } from '../workspace/ProjectAssets.js'
export function textIn(node) {
  if (typeof node?.textContent === 'string') return node.textContent
  const content = Array.isArray(node?.content) ? node.content : []
  return content.map(child => child.type === 'text' ? child.text || '' : textIn(child)).join('')
}

function numberedHeading(text) {
  let match = /^(\d{1,3}(?:\.\d{1,3}){0,3}[.)]?)\s+(.+)$/u.exec(text)
  if (match) {
    const components = match[1].replace(/[.)]$/u, '').split('.')
    return {
      kind: 'numbered',
      automaticNumbering: !match[1].endsWith(')'),
      level: Math.min(3, components.length),
      depth: components.length,
      numbers: components.map(Number),
      title: match[2],
    }
  }

  match = /^(?:chapter|ch\.?|chương)\s+(\d{1,3})[.:)]?\s+(.+)$/iu.exec(text)
  if (match) return { kind: 'numbered', automaticNumbering: false, level: 1, depth: 1, title: match[2] }

  match = /^([IVXLCDM]{1,8}\.)\s+(.+)$/u.exec(text)
  if (match) return { kind: 'numbered', automaticNumbering: false, level: 1, depth: 1, title: match[2] }

  match = /^([A-Z]\.)\s+(.+)$/u.exec(text)
  if (match) return { kind: 'numbered', automaticNumbering: false, level: 2, depth: 2, title: match[2] }

  match = /^([a-z]\))\s+(.+)$/u.exec(text)
  if (match) return { kind: 'numbered', automaticNumbering: false, level: 3, depth: 3, title: match[2] }

  match = /^(\(\d{1,3}\))\s+(.+)$/u.exec(text)
  if (match) return { kind: 'numbered', automaticNumbering: false, level: 3, depth: 3, title: match[2] }
  return null
}

export function inferredHeading(node) {
  if (!['paragraph', 'heading'].includes(node?.type)) return null
  const isExistingHeading = node.type === 'heading'
  const content = Array.isArray(node.content) ? node.content : []
  if (content.some(child => child.type !== 'text')) return null

  const rawText = content.map(child => child.text || '').join('')
  const text = rawText.trim()
  if (!text || !/\p{L}/u.test(text)) return null

  let inferred
  if (!isExistingHeading) {
    const markdown = /^(#{1,3})\s+(.+)$/u.exec(text)
    if (markdown) inferred = { kind: 'markdown', level: markdown[1].length, title: markdown[2] }
  }
  if (!inferred) inferred = numberedHeading(text)
  if (!inferred) return null

  const title = inferred.title.trim()
  // Plain paragraphs need an explicit, short heading label; existing heading nodes
  // already carry structural intent, so keep their casing and length unrestricted.
  if (!isExistingHeading) {
    if (text.length > 120 || /[.!?]$/u.test(text) || title.length > 110 || title.split(/\s+/u).length > 16) return null
    const firstLetter = title.match(/\p{L}/u)?.[0] || ''
    if (firstLetter !== firstLetter.toLocaleUpperCase()) return null
  }
  if (!title) return null

  const titleStartInRaw = rawText.indexOf(text) + text.indexOf(title)
  return {
    kind: inferred.kind,
    automaticNumbering: inferred.automaticNumbering,
    level: Math.min(3, Math.max(1, inferred.level)),
    depth: inferred.depth,
    numbers: inferred.numbers,
    prefixLength: titleStartInRaw,
  }
}

export function withoutPrefix(content, prefixLength) {
  let remaining = prefixLength
  return (content || []).flatMap(child => {
    const text = child.text || ''
    if (!remaining || !text) return [child]
    if (remaining >= text.length) {
      remaining -= text.length
      return []
    }
    const result = { ...child, text: text.slice(remaining) }
    remaining = 0
    return result.text ? [result] : []
  })
}

export function normalizeHeadingNode(node) {
  const inferred = inferredHeading(node)
  if (!inferred) return node
  // Keep explicit numeric labels visible in the editor and outline. The LaTeX
  // serializer uses their values as LaTeX counters and removes the duplicated title prefix.
  const content = inferred.kind === 'markdown' ? withoutPrefix(node.content, inferred.prefixLength) : node.content
  const attrs = { ...(node.attrs || {}), level: inferred.level }
  if (node.type === 'heading') {
    return node.attrs?.level === inferred.level && content === node.content ? node : { ...node, attrs, content }
  }
  return { type: 'heading', attrs, content }
}

export function normalizeHeadingBlocks(node) {
  if (node?.type !== 'paragraph' || !Array.isArray(node.content)) return [normalizeHeadingNode(node)]
  const blocks = []
  let start = 0
  // Word and Shift+Enter can put a heading and its body in one paragraph.
  // Split only leading, explicitly labelled heading lines; retain the body,
  // inline nodes, marks and subsequent line breaks without interpreting prose.
  for (let index = 0; index < node.content.length; index += 1) {
    if (node.content[index].type !== 'hardBreak') continue
    const heading = normalizeHeadingNode({ ...node, content: node.content.slice(start, index) })
    if (heading.type !== 'heading') break
    blocks.push(heading)
    start = index + 1
  }
  if (!blocks.length) return [normalizeHeadingNode(node)]
  if (start < node.content.length) blocks.push(normalizeHeadingNode({ ...node, content: node.content.slice(start) }))
  return blocks
}

export function normalizeDocumentHeadings(doc, { skipIndex = -1 } = {}) {
  if (!doc || doc.type !== 'doc' || !Array.isArray(doc.content)) return doc
  let changed = false
  const content = doc.content.flatMap((node, index) => {
    if (index === skipIndex) return [node]
    const normalized = normalizeHeadingBlocks(node)
    if (normalized.length !== 1 || normalized[0] !== node) changed = true
    return normalized
  })
  return changed ? { ...doc, content } : doc
}

export function imageStats(doc) {
  let count = 0
  let storedBytes = 0

  const visit = node => {
    if (node?.type === 'imageBlock') {
      count += 1
      const src = String(node.attrs?.src || '')
      const separator = src.indexOf(',')
      if (separator >= 0) storedBytes += base64ByteLength(src.slice(separator + 1))
    }
    for (const child of node?.content || []) visit(child)
  }

  visit(doc)
  return { count, storedBytes }
}

// "[n = 30 participants]" is prose; "[x^2 + y^2]" or "[\\frac{a}{b}]" is a
// formula that lost its backslash (common when pasting from chat tools).
