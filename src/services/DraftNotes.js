const key = taskId => 'vls-notes-v1:' + taskId

export function loadNotes(storage, taskId) {
  const raw = storage.getItem(key(taskId))
  const notes = raw === null ? [] : JSON.parse(raw)
  if (!Array.isArray(notes) || !notes.every(note => note && typeof note.id === 'string' &&
    typeof note.text === 'string' && typeof note.todo === 'boolean' && typeof note.done === 'boolean' &&
    (!note.anchor || (typeof note.anchor.quote === 'string' && note.anchor.quote.length > 0 &&
      typeof note.anchor.before === 'string' && typeof note.anchor.after === 'string')))) {
    throw new Error('Dữ liệu ghi chú không hợp lệ.')
  }
  return { raw, notes }
}

export function persistNotes(storage, taskId, previous, notes) {
  if (storage.getItem(key(taskId)) !== previous.raw) throw new Error('Ghi chú đã thay đổi ở cửa sổ khác. Đóng và mở lại để xem bản mới.')
  const raw = notes.length ? JSON.stringify(notes) : null
  if (raw === null) storage.removeItem(key(taskId))
  else storage.setItem(key(taskId), raw)
  return { raw, notes }
}

// Use UTF-16 document offsets. Inline atoms occupy one position, like the placeholder.
export function selectedQuote(selection) {
  const { $from, $to, empty } = selection
  if (empty) return null
  if (!$from.sameParent($to) || !$from.parent.isTextblock || $to.pos - $from.pos > 1000) return null
  const text = $from.parent.textBetween(0, $from.parent.content.size, '', '\uFFFC')
  const quote = text.slice($from.parentOffset, $to.parentOffset)
  if (!quote.trim() || quote.includes('\uFFFC')) return null
  return {
    quote,
    before: text.slice(Math.max(0, $from.parentOffset - 24), $from.parentOffset),
    after: text.slice($to.parentOffset, $to.parentOffset + 24),
  }
}

// A moved paragraph can be found again. Refuse ambiguous duplicates instead
// of silently jumping to whichever happens to be nearest the old position.
export function locateQuote(doc, { quote, before, after }) {
  let matches = 0, exact = 0, last = null, contextual = null
  doc.descendants((node, pos) => {
    if (exact > 1) return false
    if (!node.isTextblock) return true
    const text = node.textBetween(0, node.content.size, '', '\uFFFC')
    for (let i = text.indexOf(quote); i >= 0; i = text.indexOf(quote, i + 1)) {
      matches++
      last = { from: pos + 1 + i, to: pos + 1 + i + quote.length }
      if (text.startsWith(before, i - before.length) && i >= before.length && text.startsWith(after, i + quote.length)) {
        contextual = last
        if (++exact > 1) break
      }
    }
    return false
  })
  return matches === 1 ? last : exact === 1 ? contextual : null
}
