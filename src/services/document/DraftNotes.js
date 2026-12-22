const key = taskId => 'vls-notes-v1:' + taskId
const maxBytes = 16 * 1024 * 1024
const maxNotes = 5000
const format = 'vietlatex-draft-notes'

function validText(value, limit) {
  return typeof value === 'string' && value.length <= limit && value.trim().length > 0
}

function validateNotes(notes) {
  if (!Array.isArray(notes) || !notes.every(note => note && validText(note.id, 128) &&
    validText(note.text, 2000) && typeof note.todo === 'boolean' && typeof note.done === 'boolean' &&
    (note.anchor == null || (validText(note.anchor.quote, 1000) &&
      typeof note.anchor.before === 'string' && note.anchor.before.length <= 24 &&
      typeof note.anchor.after === 'string' && note.anchor.after.length <= 24)))) {
    throw new Error('Dữ liệu ghi chú không hợp lệ.')
  }
}

// Workspace data crosses the archive and sync boundaries. Keep the schema
// strict and bounded so older workspaces without notes remain unchanged.
export function workspaceNotes(notes) {
  if (notes === undefined) return undefined
  if (!Array.isArray(notes) || notes.length > maxNotes) throw new Error('Danh sách ghi chú vượt giới hạn hoặc không hợp lệ.')
  validateNotes(notes)
  if (new Set(notes.map(note => note.id)).size !== notes.length) throw new Error('Ghi chú có mã trùng lặp.')
  return notes.map(({ id, text, todo, done, anchor }) => ({
    id, text, todo, done,
    anchor: anchor ? { quote: anchor.quote, before: anchor.before, after: anchor.after } : null,
  }))
}

export function loadNotes(storage, taskId) {
  const raw = storage.getItem(key(taskId))
  const notes = raw === null ? [] : JSON.parse(raw)
  validateNotes(notes)
  return { raw, notes }
}

export function notesBackup(taskId, notes) {
  validateNotes(notes)
  const file = new Blob([JSON.stringify({ format, version: 1, taskId, notes })], { type: 'application/json' })
  if (file.size > maxBytes || notes.length > maxNotes) throw new Error('Vượt giới hạn 16 MB hoặc 5.000 ghi chú cho một tệp.')
  return file
}

export async function readNotesBackup(file) {
  if (file.size > maxBytes) throw new Error('Tệp ghi chú vượt 16 MB.')
  let data
  try { data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())) }
  catch { throw new Error('Không đọc được tệp JSON ghi chú.') }
  if (data?.format !== format || data.version !== 1 || !validText(data.taskId, 256)) {
    throw new Error('Tệp không phải bản sao lưu ghi chú được hỗ trợ.')
  }
  if (data.notes?.length > maxNotes) throw new Error('Tệp vượt quá 5.000 ghi chú.')
  validateNotes(data.notes)
  // Copy only the supported fields from an external file.
  const notes = data.notes.map(({ id, text, todo, done, anchor }) => ({
    id, text, todo, done,
    anchor: anchor ? { quote: anchor.quote, before: anchor.before, after: anchor.after } : null,
  }))
  return { taskId: data.taskId, notes }
}

// IDs survive export and import. Keep local resolutions and never collapse
// independently created comments that happen to have identical wording.
export function mergeNotes(current, incoming) {
  const ids = new Set(current.map(note => note.id))
  const notes = [...current]
  for (const note of incoming) {
    if (ids.has(note.id)) continue
    ids.add(note.id)
    notes.push(note)
  }
  if (notes.length > maxNotes) throw new Error('Sau khi gộp sẽ vượt 5.000 ghi chú. Chưa nhập tệp.')
  return { notes, added: notes.length - current.length, skipped: incoming.length - (notes.length - current.length) }
}

export function checkNotesSnapshot(task, previous) {
  if (!task || JSON.stringify(workspaceNotes(task.notes) || []) !== JSON.stringify(previous)) {
    throw new Error('Ghi chú đã thay đổi. Hãy đóng và mở lại để xem bản mới.')
  }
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
