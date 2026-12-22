// Three-way merge of a document's blocks. The base is known only by digests,
// so the peer never resends the old manuscript.
export const MAX_MERGE_BLOCKS = 20000
const MAX_DIFF_CELLS = 4_000_000
// Digests sent for the inside of changed blocks, and how deep they go.
export const MAX_DETAIL_DIGESTS = 100_000
const MAX_DETAIL_DEPTH = 24

// For each base index, the index of the same item in `side` (or -1), using a
// longest common subsequence after trimming the common prefix and suffix.
function matchBase(base, side) {
  const match = new Int32Array(base.length).fill(-1)
  let start = 0, endBase = base.length, endSide = side.length
  while (start < endBase && start < endSide && base[start] === side[start]) { match[start] = start; start++ }
  while (endBase > start && endSide > start && base[endBase - 1] === side[endSide - 1]) { endBase--; endSide--; match[endBase] = endSide }
  const rows = endBase - start, cols = endSide - start
  if (!rows || !cols) return match
  if ((rows + 1) * (cols + 1) > MAX_DIFF_CELLS) return null
  const width = cols + 1, table = new Uint32Array((rows + 1) * width)
  for (let i = rows - 1; i >= 0; i--) for (let j = cols - 1; j >= 0; j--) {
    table[i * width + j] = base[start + i] === side[start + j] ? table[(i + 1) * width + j + 1] + 1 : Math.max(table[(i + 1) * width + j], table[i * width + j + 1])
  }
  for (let i = 0, j = 0; i < rows && j < cols;) {
    if (base[start + i] === side[start + j]) { match[start + i] = start + j; i++; j++ }
    else if (table[(i + 1) * width + j] >= table[i * width + j + 1]) i++
    else j++
  }
  return match
}

const sameDigests = (a, b) => a.length === b.length && a.every((value, index) => value === b[index])

// Merge one region that has no item kept by both sides. Returns null when
// both sides changed the same items differently and `mergeItem` cannot combine them.
function mergeRegion(base, offset, local, remote, mergeItem) {
  const localDigests = local.map(item => item.digest), remoteDigests = remote.map(item => item.digest)
  if (sameDigests(localDigests, base) || sameDigests(localDigests, remoteDigests)) return remote
  if (sameDigests(remoteDigests, base)) return local
  // Adjacent edits without insertions or deletions: merge position by position.
  if (local.length !== base.length || remote.length !== base.length) return null
  const merged = []
  for (let index = 0; index < base.length; index++) {
    const ours = local[index], theirs = remote[index]
    if (theirs.digest === base[index] || theirs.digest === ours.digest) merged.push(ours)
    else if (ours.digest === base[index]) merged.push(theirs)
    else {
      const item = mergeItem(offset + index, ours.block, theirs.block)
      if (!item) return null
      merged.push({ block: item })
    }
  }
  return merged
}

// `base` holds digests; `local` and `remote` hold items. `mergeItem(baseIndex,
// ours, theirs)` may combine one item both sides changed. Returns the merged
// list, or null for an overlapping edit.
export function mergeBlocks(base, local, remote, digest, mergeItem = () => null) {
  if (!Array.isArray(base) || !Array.isArray(local) || !Array.isArray(remote)) return null
  if (Math.max(base.length, local.length, remote.length) > MAX_MERGE_BLOCKS) return null
  const ours = local.map(block => ({ block, digest: digest(block) }))
  const theirs = remote.map(block => ({ block, digest: digest(block) }))
  const matchLocal = matchBase(base, ours.map(item => item.digest))
  const matchRemote = matchBase(base, theirs.map(item => item.digest))
  if (!matchLocal || !matchRemote) return null
  const merged = []
  let i = 0, a = 0, b = 0
  while (i <= base.length) {
    let next = i
    while (next < base.length && (matchLocal[next] < 0 || matchRemote[next] < 0)) next++
    const endLocal = next < base.length ? matchLocal[next] : ours.length
    const endRemote = next < base.length ? matchRemote[next] : theirs.length
    const region = mergeRegion(base.slice(i, next), i, ours.slice(a, endLocal), theirs.slice(b, endRemote), mergeItem)
    if (!region) return null
    merged.push(...region)
    if (next === base.length) break
    merged.push(ours[endLocal])
    i = next + 1; a = endLocal + 1; b = endRemote + 1
  }
  return merged.map(item => item.block)
}

const isNode = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value)
// Text blocks hold only leaf nodes (text, inline math, line breaks).
const isInline = content => content.length > 0 && content.every(node => isNode(node) && !Array.isArray(node.content))
const SENTENCE_END = /[.!?…]+["'”’)\]]*\s+|\n+/g

// Splits inline content into sentences; each sentence is a list of leaf nodes.
// Both peers split the same way, so sentence digests are comparable.
export function inlineSentences(content) {
  const sentences = []
  let current = []
  const close = () => { if (current.length) sentences.push(current); current = [] }
  for (const node of content) {
    if (node.type !== 'text' || typeof node.text !== 'string') {
      current.push(node)
      if (node.type === 'hardBreak') close()
      continue
    }
    let start = 0
    for (const match of node.text.matchAll(SENTENCE_END)) {
      const end = match.index + match[0].length
      current.push({ ...node, text: node.text.slice(start, end) })
      close()
      start = end
    }
    if (start < node.text.length) current.push({ ...node, text: node.text.slice(start) })
  }
  close()
  return sentences
}

function joinSentences(sentences, digest) {
  const content = []
  for (const node of sentences.flat()) {
    const last = content[content.length - 1]
    if (node.type === 'text' && last?.type === 'text' && digest({ ...last, text: '' }) === digest({ ...node, text: '' })) content[content.length - 1] = { ...last, text: last.text + node.text }
    else if (node.type !== 'text' || node.text) content.push(node)
  }
  return content
}

function shellOf(node) {
  const { content: _content, ...shell } = node
  return shell
}

// The base of one changed block: its attributes, and digests of its children
// (sentences for a text block), recursively. `budget.left` bounds the total.
export function blockDetail(node, digest, budget, depth = 0) {
  if (!isNode(node) || !Array.isArray(node.content) || depth > MAX_DETAIL_DEPTH) return null
  const inline = isInline(node.content)
  const items = inline ? inlineSentences(node.content) : node.content
  if (items.length > MAX_MERGE_BLOCKS || budget.left < items.length + 1) return null
  budget.left -= items.length + 1
  const detail = { shell: digest(shellOf(node)), children: items.map(digest) }
  if (inline) detail.inline = true
  else {
    const nested = []
    node.content.forEach((child, index) => {
      const value = blockDetail(child, digest, budget, depth + 1)
      if (value) nested.push([index, value])
    })
    if (nested.length) detail.nested = nested
  }
  return detail
}

export function validDetail(detail, budget = { left: MAX_DETAIL_DIGESTS }, depth = 0) {
  if (!isNode(detail) || depth > MAX_DETAIL_DEPTH || typeof detail.shell !== 'string' || !Array.isArray(detail.children)) return false
  budget.left -= detail.children.length + 1
  if (budget.left < 0 || !detail.children.every(value => typeof value === 'string') || (detail.inline !== undefined && detail.inline !== true)) return false
  if (detail.nested === undefined) return true
  if (detail.inline || !Array.isArray(detail.nested)) return false
  return detail.nested.every(entry => Array.isArray(entry) && entry.length === 2 && Number.isSafeInteger(entry[0]) && entry[0] >= 0 && entry[0] < detail.children.length && validDetail(entry[1], budget, depth + 1))
}

// Both sides changed one block: merge its attributes, then its children
// (sentences or nested blocks) three-way. Returns null on overlap.
export function mergeNode(detail, ours, theirs, digest, depth = 0) {
  if (!detail || !isNode(ours) || !isNode(theirs) || !Array.isArray(ours.content) || !Array.isArray(theirs.content) || depth > MAX_DETAIL_DEPTH) return null
  const oursShell = shellOf(ours), theirsShell = shellOf(theirs)
  const left = digest(oursShell), right = digest(theirsShell)
  const shell = right === detail.shell || left === right ? oursShell : left === detail.shell ? theirsShell : null
  if (!shell) return null
  let content
  if (detail.inline) {
    if (!isInline(ours.content) || !isInline(theirs.content)) return null
    const sentences = mergeBlocks(detail.children, inlineSentences(ours.content), inlineSentences(theirs.content), digest)
    content = sentences && joinSentences(sentences, digest)
  } else {
    const nested = new Map(detail.nested || [])
    content = mergeBlocks(detail.children, ours.content, theirs.content, digest, (index, a, b) => mergeNode(nested.get(index), a, b, digest, depth + 1))
  }
  if (!content) return null
  return content.length || !detail.inline ? { ...shell, content } : shell
}
