// Pure helpers for the per-document version history: flatten a TipTap
// document to readable lines, diff two texts line by line, and find the same
// document inside a whole-workspace backup.

const MAX_TEXT_DEPTH = 128

function inlineText(nodes) {
  let text = ''
  for (const node of Array.isArray(nodes) ? nodes : []) {
    if (!node || typeof node !== 'object') continue
    if (node.type === 'text') text += typeof node.text === 'string' ? node.text : ''
    else if (node.type === 'inlineMath') text += `$${node.attrs?.latex ?? ''}$`
    else if (node.type === 'hardBreak') text += '\n'
    else if (node.type === 'citation') text += `[${node.attrs?.key ?? ''}]`
    else if (node.type === 'crossReference') text += `[→${node.attrs?.target ?? ''}]`
    else if (node.type === 'footnote') text += `[^${node.attrs?.text ?? ''}]`
    else if (Array.isArray(node.content)) text += inlineText(node.content)
  }
  return text
}

function blockLines(node, depth) {
  if (!node || typeof node !== 'object' || depth > MAX_TEXT_DEPTH) return []
  const children = Array.isArray(node.content) ? node.content : []
  const nested = () => children.flatMap(child => blockLines(child, depth + 1))
  switch (node.type) {
    case 'doc': return nested()
    case 'paragraph': return inlineText(children).split('\n')
    case 'heading': {
      const level = Math.min(Math.max(Number(node.attrs?.level) || 1, 1), 6)
      return inlineText(children).split('\n').map((line, index) => index ? line : `${'#'.repeat(level)} ${line}`)
    }
    case 'blockMath': return `$$${node.attrs?.latex ?? ''}$$`.split('\n')
    case 'codeBlock': return inlineText(children).split('\n')
    case 'bulletList':
    case 'orderedList': {
      const start = Number.isSafeInteger(node.attrs?.start) ? node.attrs.start : 1
      return children.flatMap((item, index) => {
        const marker = node.type === 'bulletList' ? '- ' : `${start + index}. `
        const lines = blockLines(item, depth + 1)
        if (!lines.length) return [marker.trimEnd()]
        return lines.map((line, lineIndex) => lineIndex ? `${' '.repeat(marker.length)}${line}` : `${marker}${line}`)
      })
    }
    case 'listItem': return nested()
    case 'blockquote': return nested().map(line => `> ${line}`)
    case 'table': return children.map(row => (Array.isArray(row?.content) ? row.content : [])
      .map(cell => blockLines({ type: 'doc', content: cell?.content }, depth + 2).join(' ').trim()).join(' | '))
    case 'imageBlock': return [`[Hình${node.attrs?.caption ? `: ${node.attrs.caption}` : ''}]`]
    case 'horizontalRule': return ['---']
    case 'pageBreak': return ['[Ngắt trang]']
    default: return children.length ? nested() : []
  }
}

/** Readable plain text of a TipTap document: one line per block, math as $LaTeX$. */
export function documentPlainText(document) {
  if (!document || typeof document !== 'object') return ''
  const lines = blockLines(document, 0)
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop()
  return lines.join('\n')
}

const splitLines = text => typeof text === 'string' && text.length ? text.replace(/\r\n?/g, '\n').split('\n') : []

// Myers O((N+M)·D) diff on the part between the common prefix and suffix.
// Each step keeps only its own 2d+1 diagonal slice, so memory is O(D²).
function myers(a, b, maxEdits) {
  const n = a.length, m = b.length, offset = n + m + 1
  const v = new Int32Array(2 * offset + 2)
  const trace = []
  for (let d = 0; d <= n + m; d += 1) {
    if (d > maxEdits) return null
    trace.push(v.slice(offset - d, offset + d + 1))
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[offset + k - 1] < v[offset + k + 1]) ? v[offset + k + 1] : v[offset + k - 1] + 1
      let y = x - k
      while (x < n && y < m && a[x] === b[y]) { x += 1; y += 1 }
      v[offset + k] = x
      if (x >= n && y >= m) return backtrack(trace, a, b)
    }
  }
  return backtrack(trace, a, b)
}

function backtrack(trace, a, b) {
  const result = []
  let x = a.length, y = b.length
  for (let d = trace.length - 1; d >= 0; d -= 1) {
    if (d === 0) { while (x > 0 && y > 0) { result.push({ type: 'same', text: a[x - 1] }); x -= 1; y -= 1 } break }
    const v = trace[d], at = k => v[k + d]
    const k = x - y
    const prevK = k === -d || (k !== d && at(k - 1) < at(k + 1)) ? k + 1 : k - 1
    const prevX = at(prevK), prevY = prevX - prevK
    while (x > prevX && y > prevY) { result.push({ type: 'same', text: a[x - 1] }); x -= 1; y -= 1 }
    if (x === prevX) result.push({ type: 'add', text: b[y - 1] })
    else result.push({ type: 'del', text: a[x - 1] })
    x = prevX; y = prevY
  }
  return result.reverse()
}

/**
 * Line diff from oldText to newText as [{ type: 'same' | 'add' | 'del', text }].
 * When more than `maxEdits` lines differ the middle part is reported as one
 * deleted block followed by one added block, and `truncated` is set on the
 * returned array, so very different 5k-line documents stay fast.
 */
export function diffLines(oldText, newText, { maxEdits = 2000 } = {}) {
  const a = splitLines(oldText), b = splitLines(newText)
  let start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start += 1
  let endA = a.length, endB = b.length
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA -= 1; endB -= 1 }
  const head = a.slice(0, start).map(text => ({ type: 'same', text }))
  const tail = a.slice(endA).map(text => ({ type: 'same', text }))
  const midA = a.slice(start, endA), midB = b.slice(start, endB)
  let middle = myers(midA, midB, maxEdits)
  let truncated = false
  if (!middle) {
    truncated = true
    middle = [...midA.map(text => ({ type: 'del', text })), ...midB.map(text => ({ type: 'add', text }))]
  }
  const result = [...head, ...middle, ...tail]
  if (truncated) Object.defineProperty(result, 'truncated', { value: true })
  return result
}

export function diffStats(diff) {
  let added = 0, removed = 0
  for (const line of diff) {
    if (line.type === 'add') added += 1
    else if (line.type === 'del') removed += 1
  }
  return { added, removed }
}

const titleKey = value => typeof value === 'string' ? value.trim().normalize('NFC').toLocaleLowerCase('vi') : ''

/**
 * Find the document `taskId` in a backup workspace; fall back to the most
 * recently updated document with the same title. Returns
 * { task, project, match: 'id' | 'title' } or null.
 */
export function findTaskInBackup(backup, taskId, fallbackTitle) {
  if (!backup || typeof backup !== 'object') return null
  if (!Array.isArray(backup.projects)) {
    // Single-document snapshots from before folders existed.
    if (backup.document?.type !== 'doc') return null
    const task = { id: 'legacy-document', title: typeof backup.title === 'string' && backup.title ? backup.title : 'Tài liệu', document: backup.document, sourceDraft: typeof backup.source === 'string' ? backup.source : '' }
    return titleKey(task.title) === titleKey(fallbackTitle) ? { task, project: null, match: 'title' } : null
  }
  const entries = backup.projects.flatMap(project => Array.isArray(project?.tasks) ? project.tasks.filter(task => task && typeof task === 'object').map(task => ({ task, project })) : [])
  if (taskId) {
    const exact = entries.find(entry => entry.task.id === taskId)
    if (exact) return { ...exact, match: 'id' }
  }
  const wanted = titleKey(fallbackTitle)
  if (!wanted) return null
  const sameTitle = entries.filter(entry => titleKey(entry.task.title) === wanted)
  if (!sameTitle.length) return null
  const best = sameTitle.reduce((winner, entry) => (Number(entry.task.updatedAt) || 0) > (Number(winner.task.updatedAt) || 0) ? entry : winner)
  return { ...best, match: 'title' }
}
