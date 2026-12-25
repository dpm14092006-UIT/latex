// The edits of one document, read from the workspace backups: what each saved
// version changed, down to the word, and in which section.
import { diffItems, documentPlainText } from './VersionDiff.js'

const MATH = /\$\$?([^$\n]+)\$\$?/gu
const WORD = /[\p{L}\p{M}\p{N}]+/gu
const TOKEN = /[\p{L}\p{M}\p{N}]+|\s+|[^\p{L}\p{M}\p{N}\s]/gu
const SOURCE_HEADING = /^\s*\\(part|chapter|section|subsection|subsubsection)\*?\s*(?:\[[^\]]*\])?\{(.+)\}/u
const SOURCE_LEVELS = { part: 1, chapter: 1, section: 1, subsection: 2, subsubsection: 3 }
// Below this share of common words two paragraphs are different paragraphs.
const PAIR_SIMILARITY = 0.35
const MAX_PAIR_CELLS = 2500
const MAX_WORD_EDITS = 600

const oneLine = value => String(value ?? '').replace(/\s*\n\s*/gu, ' ')

function collectMath(node, found, depth = 0) {
  if (!node || typeof node !== 'object' || depth > 128) return
  if (node.type === 'inlineMath' || node.type === 'blockMath') found.add(oneLine(node.attrs?.latex))
  if (Array.isArray(node.content)) for (const child of node.content) collectMath(child, found, depth + 1)
}

// Two 32-bit hashes: enough to tell versions apart without keeping each
// document, images included, in memory.
function stampOf(value) {
  const text = JSON.stringify(value) || ''
  let a = 0x811c9dc5, b = 0x9e3779b9
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index)
    a = Math.imul(a ^ code, 0x01000193)
    b = Math.imul(b ^ code, 0x85ebca6b)
  }
  return `${text.length}:${a >>> 0}:${b >>> 0}`
}

// `section` is the top-level block of the heading a line sits under, -1 before the first.
function documentLines(document) {
  const lines = []
  let section = -1
  const blocks = Array.isArray(document?.content) ? document.content : []
  blocks.forEach((node, block) => {
    const plain = documentPlainText({ type: 'doc', content: [node] })
    if (!plain.trim()) return
    if (node.type === 'heading') {
      section = block
      const [, marks, text] = /^(#+) ([\s\S]*)$/u.exec(plain) || [null, '#', plain]
      lines.push({ kind: 'heading', level: marks.length, text: text.replace(/\s+/gu, ' ').trim(), block, section })
    } else if (node.type === 'blockMath') lines.push({ kind: 'math', text: oneLine(plain), block, section })
    else for (const text of plain.split('\n')) if (text.trim()) lines.push({ kind: node.type === 'codeBlock' ? 'code' : 'text', text, block, section })
  })
  return lines
}

function sourceLines(source) {
  const lines = []
  let section = -1
  source.replace(/\r\n?/gu, '\n').split('\n').forEach((text, block) => {
    if (!text.trim()) return
    const heading = SOURCE_HEADING.exec(text)
    if (heading) section = block
    lines.push({ kind: 'code', text, block, section, ...(heading && { heading: heading[2], level: SOURCE_LEVELS[heading[1]] }) })
  })
  return lines
}

/** What the history keeps of one saved copy of a document. */
export function documentVersion(task) {
  const maths = new Set()
  collectMath(task.document, maths)
  const source = typeof task.sourceDraft === 'string' ? task.sourceDraft : ''
  let fromSource = null
  return {
    title: typeof task.title === 'string' ? task.title : '', updatedAt: Number(task.updatedAt) || 0,
    sourceEdited: Boolean(task.sourceEdited), source, maths, stamp: stampOf(task.document), text: documentLines(task.document),
    lines(view) { return view === 'source' ? fromSource ||= sourceLines(source) : this.text },
  }
}

const sameSource = (a, b) => !(a.sourceEdited || b.sourceEdited) || (a.sourceEdited === b.sourceEdited && a.source === b.source)
const sameVersion = (a, b) => a.title === b.title && a.stamp === b.stamp && sameSource(a, b)

/** Splits text into plain pieces and the formulas the document really holds. */
export function splitMath(text, maths) {
  const pieces = []
  let from = 0
  const pattern = new RegExp(MATH)
  for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
    // "$5 đến $x$": the first dollar sign opens nothing, so look again after it.
    if (!maths.has(match[1])) { pattern.lastIndex = match.index + 1; continue }
    if (match.index > from) pieces.push({ text: text.slice(from, match.index) })
    pieces.push({ text: match[0], latex: match[1] })
    from = pattern.lastIndex
  }
  if (from < text.length) pieces.push({ text: text.slice(from) })
  return pieces
}

const tokens = (text, maths) => splitMath(text, maths).flatMap(piece => piece.latex === undefined ? piece.text.match(TOKEN) || [] : [piece.text])

function countWords(text, maths) {
  return splitMath(text, maths).reduce((sum, piece) => sum + (piece.latex === undefined ? (piece.text.match(WORD) || []).length : 1), 0)
}

// Word diff of one paragraph. A lone space or comma between two changes joins
// them, so a rewritten phrase reads as one change instead of confetti.
function wordParts(before, after, maths) {
  const diff = diffItems(tokens(before, maths), tokens(after, maths), { maxEdits: MAX_WORD_EDITS })
  const runs = []
  for (const { type, text } of diff) {
    const last = runs.at(-1)
    if (type === 'same') { if (last?.same !== undefined) last.same += text; else runs.push({ same: text }) }
    else {
      const run = last && last.same === undefined ? last : (runs.push({ del: '', add: '' }), runs.at(-1))
      run[type] += text
    }
  }
  const joined = []
  runs.forEach((run, index) => {
    const last = joined.at(-1)
    const glue = run.same !== undefined && index > 0 && index < runs.length - 1 && !/[\p{L}\p{N}$]/u.test(run.same) &&
      runs[index - 1].del && runs[index - 1].add && runs[index + 1].del && runs[index + 1].add
    if (glue) { last.del += run.same; last.add += run.same }
    else if (run.same === undefined && last && last.same === undefined) { last.del += run.del; last.add += run.add }
    else joined.push({ ...run })
  })
  return joined.flatMap(run => run.same !== undefined ? [{ type: 'same', text: run.same }]
    : [run.del && { type: 'del', text: run.del }, run.add && { type: 'add', text: run.add }].filter(Boolean))
}

function similarity(a, b) {
  if (a.kind !== b.kind) return 0
  const left = a.text.toLocaleLowerCase('vi').match(WORD) || [], right = b.text.toLocaleLowerCase('vi').match(WORD) || []
  if (!left.length || !right.length) return 0
  const counts = new Map()
  for (const word of left) counts.set(word, (counts.get(word) || 0) + 1)
  let shared = 0
  for (const word of right) if (counts.get(word)) { counts.set(word, counts.get(word) - 1); shared += 1 }
  return 2 * shared / (left.length + right.length)
}

// Matches the removed paragraphs of one place with the added ones, in order,
// so an edited paragraph shows as one edited row.
function pairRun(removed, added) {
  const rows = removed.length, columns = added.length
  if (!rows || !columns || rows * columns > MAX_PAIR_CELLS) return [...removed.map(left => ({ left, right: null })), ...added.map(right => ({ left: null, right }))]
  const width = columns + 1, best = new Float64Array((rows + 1) * width), score = new Float64Array(rows * columns)
  for (let i = rows - 1; i >= 0; i -= 1) for (let j = columns - 1; j >= 0; j -= 1) {
    const value = similarity(removed[i], added[j])
    score[i * columns + j] = value
    best[i * width + j] = Math.max(best[(i + 1) * width + j], best[i * width + j + 1], value >= PAIR_SIMILARITY ? value + best[(i + 1) * width + j + 1] : 0)
  }
  const result = []
  let i = 0, j = 0
  while (i < rows && j < columns) {
    const value = score[i * columns + j]
    if (value >= PAIR_SIMILARITY && best[i * width + j] === value + best[(i + 1) * width + j + 1]) result.push({ left: removed[i++], right: added[j++] })
    else if (best[i * width + j] === best[(i + 1) * width + j]) result.push({ left: removed[i++], right: null })
    else result.push({ left: null, right: added[j++] })
  }
  while (i < rows) result.push({ left: removed[i++], right: null })
  while (j < columns) result.push({ left: null, right: added[j++] })
  return result
}

const lineKey = line => `${line.kind === 'heading' ? `#${line.level}` : line.kind} ${line.text}`

function alignLines(before, after) {
  const diff = diffItems(before.map(lineKey), after.map(lineKey))
  const rows = []
  let i = 0, j = 0, removed = [], added = []
  const flush = () => { rows.push(...pairRun(removed, added)); removed = []; added = [] }
  for (const { type } of diff) {
    if (type === 'del') removed.push(before[i++])
    else if (type === 'add') added.push(after[j++])
    else { flush(); rows.push({ left: before[i++], right: after[j++], same: true }) }
  }
  flush()
  return { rows, truncated: Boolean(diff.truncated) }
}

const headingText = (lines, section) => {
  if (section < 0) return ''
  const line = lines.find(item => item.block === section)
  return line?.heading || line?.text || ''
}

/**
 * Every line of both versions side by side. `rows` are { type, left, right,
 * parts, group }; `groups` are the sections, in reading order, with the words
 * added and removed in each; `marks` are where the document changed (0 to 1).
 */
function compare(older, newer, view) {
  const before = older.lines(view), after = newer.lines(view)
  const maths = new Set([...older.maths, ...newer.maths])
  const { rows, truncated } = alignLines(before, after)
  // A removed line belongs to the section its own heading became.
  const sections = new Map([[-1, -1]])
  for (const { left, right } of rows) if (left && right && left.block === left.section && right.block === right.section) sections.set(left.section, right.section)
  const groups = [], byKey = new Map()
  const total = after.reduce((sum, line) => sum + line.text.length, 0) || 1
  const marks = []
  let at = 0, added = 0, removed = 0
  const result = rows.map(({ left, right, same }) => {
    const key = right ? `n${right.section}` : sections.has(left.section) ? `n${sections.get(left.section)}` : `o${left.section}`
    let group = byKey.get(key)
    if (!group) {
      group = { key, title: right ? headingText(after, right.section) : sections.has(left.section) ? headingText(after, sections.get(left.section)) : headingText(before, left.section), added: 0, removed: 0, changed: 0, olderBlock: null }
      byKey.set(key, group); groups.push(group)
    }
    if (left && group.olderBlock === null) group.olderBlock = left.section
    const size = right ? right.text.length / total : 0
    const row = { type: same ? 'same' : left && right ? 'change' : left ? 'del' : 'add', left, right, group: key }
    if (!same) {
      if (row.type === 'change') row.parts = wordParts(left.text, right.text, maths)
      const parts = row.parts || [{ type: row.type, text: (left || right).text }]
      const plus = parts.reduce((sum, part) => part.type === 'add' ? sum + countWords(part.text, maths) : sum, 0)
      const minus = parts.reduce((sum, part) => part.type === 'del' ? sum + countWords(part.text, maths) : sum, 0)
      added += plus; removed += minus
      group.added += plus; group.removed += minus; group.changed += 1
      const last = marks.at(-1)
      if (last && at - (last.at + last.size) < 0.004) last.size = at + size - last.at
      else marks.push({ at, size })
    }
    at += size
    return row
  })
  const changed = groups.some(group => group.changed)
  const note = changed ? '' : older.title !== newer.title ? 'Đổi tên tài liệu'
    : older.stamp !== newer.stamp ? 'Đổi định dạng hoặc hình, chữ giữ nguyên'
      : !sameSource(older, newer) ? 'Chỉ đổi mã LaTeX' : 'Nội dung không đổi'
  return { rows: result, groups, marks, added, removed, changed, note, truncated, maths }
}

const comparisons = new WeakMap()

/** Comparison of two versions, kept while both are in use. */
export function compareVersions(older, newer, view = 'text') {
  if (!comparisons.has(newer)) comparisons.set(newer, new WeakMap())
  const known = comparisons.get(newer)
  if (!known.has(older)) known.set(older, {})
  return known.get(older)[view] ||= compare(older, newer, view)
}

export const CURRENT_VERSION = 'current'

/**
 * The timeline, newest first. `saved` are the backups read so far, newest
 * first: { id, createdAt, pinned, match, version } with `version` null when the
 * backup does not hold the document. Until `complete`, the oldest one waits for
 * the one before it. Backups in which the document did not change are left out
 * unless the person pinned or named them.
 */
export function documentHistory(current, saved, { labels = {}, complete = true } = {}) {
  const holding = saved.filter(item => item.version)
  const exact = holding.filter(item => item.match === 'id')
  const list = [{ id: CURRENT_VERSION, version: current, time: null, label: '' }, ...(exact.length ? exact : holding).map(item => {
    // The backup is made when a later save replaces this state, so the state's own time is the truthful one.
    const { updatedAt } = item.version
    return { ...item, time: updatedAt && updatedAt <= item.createdAt ? updatedAt : item.createdAt, label: labels[item.id] || '' }
  })]
  const oldestSaved = saved.findLast(item => item.version || item.missing)
  return list.flatMap((item, index) => {
    const previous = list[index + 1] || null
    if (!previous && !complete) return []
    if (index && previous && !item.pinned && !item.label && sameVersion(item.version, previous.version)) return []
    return [{ ...item, previous, created: !previous && index > 0 && Boolean(oldestSaved?.missing) }]
  })
}

/** Rows to draw: unchanged stretches fold, section names head the changes under them. */
export function comparisonItems({ rows, groups }, { unfolded = new Set(), context = 1, whole = false } = {}) {
  const items = []
  const titles = new Map(groups.map(group => [group.key, group]))
  const near = rows.map(row => row.type !== 'same')
  const visible = rows.map((row, index) => {
    if (whole || row.type !== 'same') return true
    for (let step = 1; step <= context; step += 1) if (near[index - step] || near[index + step]) return true
    return false
  })
  let group = null, index = 0
  while (index < rows.length) {
    let end = index
    while (end < rows.length && !visible[end]) end += 1
    if (end - index > 1 && !unfolded.has(index)) { items.push({ type: 'fold', key: `f${index}`, from: index, count: end - index }); index = end; continue }
    // Draw the row, or the short or opened stretch.
    for (end = Math.max(end, index + 1); index < end; index += 1) {
      const row = rows[index]
      if (!whole && row.group !== group) { group = row.group; items.push({ type: 'group', key: `g${index}`, group: titles.get(group) }) }
      // The section line already names an unchanged heading.
      if (whole || row.type !== 'same' || row.right.block !== row.right.section) items.push({ ...row, key: index })
    }
  }
  return items
}
