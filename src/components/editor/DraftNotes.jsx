import { useEffect, useMemo, useRef, useState } from 'react'
import { MoreHorizontal, X } from 'lucide-react'
import PopoverMenu from '../shared/PopoverMenu.jsx'
import { loadNotes, locateQuote, mergeNotes, notesBackup, readNotesBackup, selectedQuote, workspaceNotes } from '../../services/document/DraftNotes.js'
import { downloadBlob } from '../../services/workspace/ArchiveService.js'

// The passage selected in the draft right now; it survives focus moving to this drawer.
function useSelectedQuote(editor) {
  const [quote, setQuote] = useState(() => selectedQuote(editor.state.selection))
  useEffect(() => {
    const update = () => setQuote(selectedQuote(editor.state.selection))
    editor.on('selectionUpdate', update)
    editor.on('update', update)
    return () => { editor.off('selectionUpdate', update); editor.off('update', update) }
  }, [editor])
  return quote
}

/** Comments and tasks of the open document, in a drawer beside the draft. */
export default function DraftNotes({ editor, taskId, notes: taskNotes, onSave, onDraft, onClose }) {
  const anchor = useSelectedQuote(editor)
  const notes = useMemo(() => { try { return workspaceNotes(taskNotes) || [] } catch { return null } }, [taskNotes])
  const [legacy] = useState(() => { try { return loadNotes(window.localStorage, taskId).notes } catch { return null } })
  const [notice, setNotice] = useState('')
  const [confirmId, setConfirmId] = useState(null)
  const [backup, setBackup] = useState(null)
  const [busy, setBusy] = useState(false)
  const picker = useRef(null)
  const download = () => {
    try {
      const name = taskId.replace(/[^a-z0-9-]/gi, '').slice(-12)
      downloadBlob(notesBackup(taskId, notes), 'ghi-chu-' + name + '-' + Date.now() + '.json')
      setNotice('Đã yêu cầu tải bản sao lưu ghi chú.')
    } catch (error) { setNotice('Chưa thể sao lưu. ' + error.message) }
  }
  const preview = async event => {
    const file = event.target.files?.[0]
    if (!file) return
    event.target.value = ''
    setBusy(true); setBackup(null); setNotice('')
    try {
      const incoming = await readNotesBackup(file)
      setBackup({ ...mergeNotes(notes, incoming.notes), different: incoming.taskId !== taskId })
    } catch (error) { setNotice('Chưa nhập ghi chú. ' + error.message) }
    finally { setBusy(false) }
  }
  const save = next => {
    if (busy) return false
    try {
      const pending = onSave(notes, workspaceNotes(next))
      setBackup(null); setConfirmId(null); setBusy(true); setNotice('')
      pending.then(saved => { if (!saved) setNotice('Chưa ghi được xuống đĩa. Hãy sao lưu ghi chú trước khi đóng.') })
        .catch(() => setNotice('Lưu không thành công. Hãy sao lưu ghi chú trước khi đóng.'))
        .finally(() => setBusy(false))
      return true
    } catch (error) { setNotice('Chưa lưu được ghi chú. ' + error.message); return false }
  }
  const add = event => {
    event.preventDefault()
    const form = event.currentTarget, data = new FormData(form)
    const text = data.get('text').trim()
    if (!text) return setNotice('Hãy nhập nội dung ghi chú.')
    if (save([{ id: crypto.randomUUID(), text, anchor, todo: data.has('todo'), done: false }, ...notes])) form.reset()
  }
  const jump = note => {
    const range = locateQuote(editor.state.doc, note.anchor)
    if (!range) return setNotice('Không xác định được đoạn gốc. Nội dung đã thay đổi hoặc trùng ở nhiều vị trí.')
    setNotice('')
    onDraft(() => editor.chain().focus().setTextSelection(range).scrollIntoView().run())
  }
  const change = (note, next) => save(notes.map(item => item === note ? { ...item, ...next } : item))
  const card = note => <article key={note.id} data-done={note.done || undefined}>
    {note.todo && <small>Việc cần làm</small>}
    <p>{note.text}</p>
    {note.anchor && <blockquote>{note.anchor.quote}</blockquote>}
    <div className="note-actions">
      {note.anchor && <button type="button" onClick={() => jump(note)}>Đi tới đoạn</button>}
      <button type="button" disabled={busy} onClick={() => change(note, { done: !note.done })}>{note.done ? 'Mở lại' : 'Giải quyết'}</button>
      {confirmId === note.id
        ? <><button type="button" className="is-danger" disabled={busy} onClick={() => save(notes.filter(item => item !== note))}>Xác nhận xóa</button><button type="button" onClick={() => setConfirmId(null)}>Hủy</button></>
        : <button type="button" onClick={() => setConfirmId(note.id)}>Xóa</button>}
    </div>
  </article>
  const open = notes?.filter(note => !note.done) || [], done = notes?.filter(note => note.done) || []
  return <aside className="tool-drawer notes-drawer" aria-label="Bình luận và việc cần làm">
    <div className="tool-drawer-head"><strong>Ghi chú</strong>
      {notes && <PopoverMenu className="sheet-icon" label="Sao lưu và nhập ghi chú" title="Sao lưu và nhập ghi chú" align="end" items={[
        { label: 'Sao lưu ghi chú', disabled: !notes.length, run: download },
        { label: 'Nhập ghi chú', disabled: busy, run: () => picker.current.click() },
        ...(legacy?.length ? [{ label: `Xem ${legacy.length} ghi chú cũ trên máy này`, disabled: busy, run: () => setBackup(mergeNotes(notes, legacy)) }] : []),
      ]}><MoreHorizontal size={17} /></PopoverMenu>}
      <button type="button" className="sheet-icon" aria-label="Đóng ngăn ghi chú" title="Đóng" onClick={onClose}><X size={17} /></button>
    </div>
    {!notes ? <p role="alert">Không đọc được ghi chú. Dữ liệu cũ vẫn được giữ nguyên.</p> : <>
      {!legacy && <p role="alert">Chưa đọc được ghi chú cục bộ trước đây. Dữ liệu cũ vẫn được giữ nguyên.</p>}
      <input hidden type="file" accept=".json,application/json" ref={picker} onChange={preview} />
      <form onSubmit={add}>
        {anchor ? <blockquote>{anchor.quote}</blockquote> : <p>Ghi chú cho cả tài liệu. Chọn chữ trong một đoạn để gắn ghi chú vào đoạn đó.</p>}
        <textarea autoFocus required name="text" aria-label="Nội dung ghi chú" placeholder="Viết ghi chú" maxLength={2000} rows={3} />
        <div className="note-submit"><label><input type="checkbox" name="todo" />Việc cần làm</label><button className="sheet-primary" type="submit" disabled={busy}>Thêm ghi chú</button></div>
      </form>
      {notice && <p role="status">{notice}</p>}
      {backup && <div className="note-merge" role="region" aria-label="Xem trước khi gộp">
        {backup.different && <p role="alert">Tệp thuộc tài liệu khác. Một số đoạn trích có thể không khớp với bản thảo này.</p>}
        <p>Thêm {backup.added} ghi chú, bỏ qua {backup.skipped} mục trùng mã. Giữ nguyên ghi chú hiện tại.</p>
        <div className="note-submit"><button type="button" className="sheet-action" onClick={() => setBackup(null)}>Đóng xem trước</button>{backup.added > 0 && <button type="button" className="sheet-outline" disabled={busy} onClick={() => save(backup.notes)}>Gộp vào tài liệu này</button>}</div>
      </div>}
      {open.length > 0 && <section aria-label="Ghi chú đang mở"><h3>Đang mở <span>{open.length}</span></h3>{open.map(card)}</section>}
      {done.length > 0 && <section aria-label="Ghi chú đã giải quyết"><h3>Đã giải quyết <span>{done.length}</span></h3>{done.map(card)}</section>}
      <p className="drawer-foot">Ghi chú nằm trong gói sao lưu .vls, không vào PDF, Word hoặc LaTeX.</p>
    </>}
  </aside>
}
