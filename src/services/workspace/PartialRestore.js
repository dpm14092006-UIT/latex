import { isValidDocument } from '../document/DocumentData.js'

function plainText(node) {
  if (node?.type === 'text') return node.text || ''
  if (node?.type === 'inlineMath' || node?.type === 'blockMath') return node.attrs?.latex || ''
  // Formatting splits one word into several text nodes; only blocks need a separator.
  return (node?.content || []).map(plainText).join(node?.type === 'heading' || node?.type === 'paragraph' ? '' : ' ')
}

function normalizedTitle(value) {
  return value.normalize('NFC').toLocaleLowerCase('vi').replace(/\s+/gu, ' ').trim()
}

export function documentSections(document) {
  const content = Array.isArray(document?.content) ? document.content : []
  const root = { key: 'root', title: 'Toàn tài liệu', level: 0, start: 0, end: content.length, parentKey: null, path: [], blockIndexes: [] }
  const sections = [root]
  const stack = [root]
  const siblingCounts = new Map()
  let hasHeadings = false

  content.forEach((node, index) => {
    if (node.type === 'heading') {
      hasHeadings = true
      root.title = 'Phần đầu tài liệu'
      if (stack.length === 1 && index < root.end) root.end = index
      const level = Math.min(3, Math.max(1, Number(node.attrs?.level) || 1))
      while (stack.length > 1 && stack.at(-1).level >= level) {
        stack.at(-1).end = index
        stack.pop()
      }
      const parent = stack.at(-1)
      const title = plainText(node).trim() || `Tiêu đề ${index + 1}`
      const normalized = normalizedTitle(title)
      const countKey = `${parent.key}\u0000${level}\u0000${normalized}`
      const occurrence = siblingCounts.get(countKey) || 0
      siblingCounts.set(countKey, occurrence + 1)
      const path = [...parent.path, { level, normalized, occurrence }]
      const key = JSON.stringify(path)
      const section = { key, title, level, start: index, end: content.length, parentKey: parent.key, path, blockIndexes: [index] }
      sections.push(section)
      stack.push(section)
    } else stack.at(-1).blockIndexes.push(index)
  })

  root.hasHeadings = hasHeadings
  return sections.map(section => ({
    ...section,
    paragraphIndexes: section.blockIndexes.filter(index => content[index]?.type === 'paragraph'),
  }))
}

function sectionNodes(document, section) {
  if (section.key === 'root') return section.blockIndexes.map(index => document.content[index])
  return document.content.slice(section.start, section.end)
}

function sectionMatch(source, currentSections, sourceSections = currentSections) {
  if (source.key === 'root') return currentSections[0]
  const exact = currentSections.find(section => section.key === source.key)
  if (exact) return exact
  const matches = currentSections.filter(section => section.parentKey === source.parentKey && section.level === source.level && normalizedTitle(section.title) === normalizedTitle(source.title))
  const sourceMatches = sourceSections.filter(section => section.parentKey === source.parentKey && section.level === source.level && normalizedTitle(section.title) === normalizedTitle(source.title))
  return matches.length === 1 && sourceMatches.length === 1 ? matches[0] : null
}

function insertionPoint(sourceSections, source, currentSections, contentLength) {
  const siblings = sourceSections.filter(section => section.parentKey === source.parentKey && section.level > 0)
  const position = siblings.findIndex(section => section.key === source.key)
  for (let index = position - 1; index >= 0; index -= 1) {
    const previous = sectionMatch(siblings[index], currentSections, sourceSections)
    if (previous) return { index: previous.end, section: previous }
  }
  for (let index = position + 1; index < siblings.length; index += 1) {
    const next = sectionMatch(siblings[index], currentSections, sourceSections)
    if (next) return { index: next.start, section: next }
  }
  const parent = currentSections.find(section => section.key === source.parentKey)
  if (parent && parent.key !== 'root') return { index: parent.end, section: parent }
  return { index: contentLength, section: currentSections[0] }
}

const MAX_ALIGNMENT_CELLS = 4_000_000

function similarity(left, right) {
  const words = node => new Set(normalizedTitle(plainText(node)).split(' ').filter(Boolean))
  const a = words(left), b = words(right)
  const shared = [...a].filter(word => b.has(word)).length
  return shared / Math.max(a.size, b.size, 1)
}

// The same ordinal is a different paragraph once one was added or removed.
// Anchor on unchanged paragraphs, then look for an edited copy between them.
// Without a clear counterpart the caller inserts, so nothing is overwritten.
function alignParagraph(source, target, wanted) {
  const a = source.map(node => JSON.stringify(node)), b = target.map(node => JSON.stringify(node))
  let head = 0
  while (head < a.length && head < b.length && a[head] === b[head]) head += 1
  let tail = 0
  while (tail < a.length - head && tail < b.length - head && a.at(-1 - tail) === b.at(-1 - tail)) tail += 1
  if (wanted < head) return { replace: wanted }
  if (wanted >= a.length - tail) return { replace: wanted - a.length + b.length }
  let fromA = head, fromB = head, toA = a.length - tail, toB = b.length - tail
  const rows = toA - fromA, columns = toB - fromB
  if (rows * columns <= MAX_ALIGNMENT_CELLS) {
    const width = columns + 1, lengths = new Uint32Array((rows + 1) * width)
    for (let i = rows - 1; i >= 0; i -= 1) for (let j = columns - 1; j >= 0; j -= 1) {
      lengths[i * width + j] = a[head + i] === b[head + j] ? lengths[(i + 1) * width + j + 1] + 1 : Math.max(lengths[(i + 1) * width + j], lengths[i * width + j + 1])
    }
    for (let i = 0, j = 0; i < rows && j < columns;) {
      if (a[head + i] === b[head + j]) {
        if (head + i === wanted) return { replace: head + j }
        if (head + i > wanted) { toA = head + i; toB = head + j; break }
        fromA = head + ++i
        fromB = head + ++j
      } else if (lengths[(i + 1) * width + j] >= lengths[i * width + j + 1]) i += 1
      else j += 1
    }
  }
  let best = -1, score = 0.5
  for (let index = fromB; index < toB; index += 1) {
    const value = similarity(source[wanted], target[index])
    if (value >= score && (best < 0 || value > score)) { best = index; score = value }
  }
  if (best >= 0) return { replace: best }
  if (toA - fromA === toB - fromB) return { replace: fromB + wanted - fromA }
  return { insert: Math.min(fromB + wanted - fromA, toB) }
}

function resultDocument(currentDocument, content, details) {
  return {
    changed: details.inserted || JSON.stringify(details.sourceNodes) !== JSON.stringify(details.currentNodes),
    document: { ...currentDocument, content },
    ...details,
  }
}

export function planSectionRestore(currentDocument, historicalDocument, sectionKey) {
  if (!isValidDocument(currentDocument) || !isValidDocument(historicalDocument)) throw new Error('Không thể đọc nội dung của một trong hai phiên bản.')
  const sourceSections = documentSections(historicalDocument)
  const currentSections = documentSections(currentDocument)
  const source = sourceSections.find(section => section.key === sectionKey)
  if (!source) throw new Error('Không tìm thấy chương hoặc phần đã chọn trong phiên bản cũ.')
  if (source.key === 'root' && source.hasHeadings !== currentSections[0].hasHeadings) throw new Error('Cấu trúc tiêu đề khác nhau; hãy khôi phục một chương hoặc đoạn cụ thể.')
  const replacement = sectionNodes(historicalDocument, source)
  const target = sectionMatch(source, currentSections, sourceSections)
  if (source.parentKey !== 'root' && !currentSections.some(section => section.key === source.parentKey)) {
    throw new Error('Chương chứa phần này chưa có ở bản hiện tại. Hãy khôi phục cả chương trước.')
  }
  const start = target ? target.key === 'root' ? 0 : target.start : insertionPoint(sourceSections, source, currentSections, currentDocument.content.length).index
  const end = target ? target.end : start
  const content = [...currentDocument.content.slice(0, start), ...replacement, ...currentDocument.content.slice(end)]
  return resultDocument(currentDocument, content, {
    kind: 'section', sourceTitle: source.title, sourceNodes: replacement,
    currentNodes: target ? sectionNodes(currentDocument, target) : [], inserted: !target,
  })
}

export function planParagraphRestore(currentDocument, historicalDocument, sectionKey, paragraphIndex) {
  if (!isValidDocument(currentDocument) || !isValidDocument(historicalDocument)) throw new Error('Không thể đọc nội dung của một trong hai phiên bản.')
  const sourceSections = documentSections(historicalDocument)
  const currentSections = documentSections(currentDocument)
  const source = sourceSections.find(section => section.key === sectionKey)
  if (!source) throw new Error('Không tìm thấy chương hoặc phần đã chọn trong phiên bản cũ.')
  const sourceIndex = source.paragraphIndexes[paragraphIndex]
  if (sourceIndex === undefined) throw new Error('Không tìm thấy đoạn đã chọn trong phiên bản cũ.')
  if (source.key === 'root' && source.hasHeadings !== currentSections[0].hasHeadings) throw new Error('Cấu trúc tiêu đề khác nhau; hãy khôi phục một chương hoặc đoạn cụ thể.')
  const target = sectionMatch(source, currentSections, sourceSections)
  if (!target) throw new Error('Chương hoặc phần này chưa có ở bản hiện tại. Hãy khôi phục cả chương trước.')
  const match = alignParagraph(
    source.paragraphIndexes.map(index => historicalDocument.content[index]),
    target.paragraphIndexes.map(index => currentDocument.content[index]), paragraphIndex,
  )
  const targetIndex = target.paragraphIndexes[match.replace]
  const restoredNode = historicalDocument.content[sourceIndex]
  const content = [...currentDocument.content]
  let index
  let currentNodes
  if (targetIndex !== undefined) {
    index = targetIndex
    currentNodes = [content[index]]
    content[index] = restoredNode
  } else {
    const previousIndex = target.paragraphIndexes[match.insert - 1]
    const nextIndex = target.paragraphIndexes[match.insert]
    if (previousIndex !== undefined) index = previousIndex + 1
    else if (nextIndex !== undefined) index = nextIndex
    else index = target.key === 'root' ? target.start : target.start + 1
    currentNodes = []
    content.splice(index, 0, restoredNode)
  }
  return resultDocument(currentDocument, content, {
    kind: 'paragraph', sourceTitle: source.title, sourceNodes: [restoredNode],
    currentNodes, inserted: targetIndex === undefined,
  })
}

export { plainText as restoreNodeText }
