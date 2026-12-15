import { unicodeScriptFormulas } from '../math-input.js'

// Replace only the token ranges so text, marks and the cursor surrounding a
// formula survive. Wait until a typed token ends (space, punctuation or blur)
// so H₂ can still become H₂O and multi-digit scripts can be entered.
export function convertUnicodeScriptMath(state, { ranges, deferAtCursor = false } = {}) {
  const nodeType = state.schema.nodes.inlineMath
  if (!nodeType) return null
  const matches = []
  const visited = new Set()
  const visit = (node, position) => {
    if (node.type.spec.code) return false
    if (!node.isTextblock) return true
    if (visited.has(position)) return false
    visited.add(position)
    node.forEach((child, offset) => {
      if (!child.isText || child.marks.some(mark => ['code', 'link'].includes(mark.type.name))) return
      for (const formula of unicodeScriptFormulas(child.text)) {
        const from = position + 1 + offset + formula.start
        const to = position + 1 + offset + formula.end
        if (ranges && !ranges.some(range => range.from <= to && range.to >= from)) continue
        if (deferAtCursor && state.selection.from >= from && state.selection.to <= to) continue
        matches.push({ from, to, latex: formula.latex, marks: child.marks })
      }
    })
    return false
  }
  if (!ranges) state.doc.descendants(visit)
  else {
    // Expand collapsed deletions by one position. Several edits can hit the
    // same paragraph, and their original step order need not be document order.
    for (const { from, to } of ranges) {
      state.doc.nodesBetween(Math.max(0, from - 1), Math.min(state.doc.content.size, to + 1), visit)
    }
    matches.sort((a, b) => a.from - b.from)
  }
  if (!matches.length) return null
  const transaction = state.tr
  for (const match of matches.reverse()) transaction.replaceWith(match.from, match.to, nodeType.create({ latex: match.latex }, null, match.marks))
  return transaction
}
