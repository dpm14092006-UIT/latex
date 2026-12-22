import { useRef, useState } from 'react'
import { loadNotes, locateQuote, mergeNotes, notesBackup, readNotesBackup, workspaceNotes } from '../../services/document/DraftNotes.js'
import { downloadBlob } from '../../services/workspace/ArchiveService.js'

export default function DraftNotes({ editor, taskId, anchor, close, notes: taskNotes, onSave }) {
  const [legacy] = useState(() => {
    try { return loadNotes(window.localStorage, taskId).notes } catch { return null }
  })
  const [snapshot, setSnapshot] = useState(() => {
    try { return { notes: workspaceNotes(taskNotes) || [] } } catch { return null }
  })
  const [notice, setNotice] = useState('')
  const [confirmId, setConfirmId] = useState(null)
  const [backup, setBackup] = useState(null)
  const [reading, setReading] = useState(false)
  const picker = useRef(null)
  function download() {
    try {
      const name = taskId.replace(/[^a-z0-9-]/gi, '').slice(-12)
      downloadBlob(notesBackup(taskId, snapshot.notes), 'ghi-chu-' + name + '-' + Date.now() + '.json')
      setNotice('Đã yêu cầu tải bản sao lưu ghi chú.')
    } catch (error) { setNotice('Chưa thể sao lưu. ' + error.message) }
  }
  async function preview(event) {
    const file = event.target.files?.[0]
    if (!file) return
    event.target.value = ''
    setReading(true)
    setBackup(null)
    setNotice('')
    try {
      const incoming = await readNotesBackup(file)
      setBackup({ ...mergeNotes(snapshot.notes, incoming.notes), different: incoming.taskId !== taskId })
    } catch (error) { setNotice('Chưa nhập ghi chú. ' + error.message) }
    finally { setReading(false) }
  }
  function save(notes) {
    if (reading) return false
    try {
      const valid = workspaceNotes(notes)
      const pending = onSave(snapshot.notes, valid)
      setSnapshot({ notes: valid })
      setBackup(null)
      setConfirmId(null)
      setNotice('Đang lưu ghi chú…')
      setReading(true)
      pending.then(saved => setNotice(saved ? 'Đã lưu trên máy.' : 'Chưa ghi được xuống đĩa. Hãy sao lưu ghi chú trước khi đóng.'))
        .catch(() => setNotice('Lưu không thành công. Hãy sao lưu ghi chú trước khi đóng.'))
        .finally(() => setReading(false))
      return true
    } catch (error) {
      setNotice('Chưa lưu được ghi chú. ' + error.message)
      return false
    }
  }
  function add(event) {
    event.preventDefault()
    const form = event.currentTarget
    const data = new FormData(form)
    const text = data.get('text').trim()
    if (!text) return setNotice('Hãy nhập nội dung ghi chú.')
    const note = { id: crypto.randomUUID(), text, anchor, todo: data.has('todo'), done: false }
    if (save([note, ...snapshot.notes])) form.reset()
  }
  function jump(note) {
    const range = locateQuote(editor.state.doc, note.anchor)
    if (!range) return setNotice('Không xác định được đoạn gốc. Nội dung đã thay đổi hoặc trùng ở nhiều vị trí.')
    close()
    editor.chain().focus().setTextSelection(range).scrollIntoView().run()
  }
  return <section style={{padding:16, maxHeight:'72vh', overflow:'auto', overflowWrap:'anywhere'}}>
    <button className="btn" style={{float:'right'}} onClick={close}>Đóng</button>
    <h3 id="command-title">Bình luận và việc cần làm</h3>
    <p>Ghi chú và trích đoạn nằm trong bản sao lưu .vls và được chia sẻ khi bật đồng bộ tài liệu. Không đưa vào PDF, Word hoặc LaTeX.</p>
    {!snapshot ? <p role="alert">Không đọc được ghi chú. Dữ liệu cũ vẫn được giữ nguyên.</p> : <>
      {!legacy && <p role="alert">Chưa đọc được ghi chú cục bộ trước đây. Dữ liệu cũ vẫn được giữ nguyên.</p>}
      {legacy?.length > 0 && <button className="btn" disabled={reading} onClick={() => setBackup(mergeNotes(snapshot.notes, legacy))}>Xem trước khi gộp {legacy.length} ghi chú cũ từ máy này</button>}
      <button className="btn" disabled={!snapshot.notes.length} onClick={download}>Sao lưu ghi chú</button>
      <button className="btn" disabled={reading} onClick={() => picker.current.click()}>Nhập ghi chú</button>
      <input hidden type="file" accept=".json,application/json" ref={picker} onChange={preview} />
      {backup && <div>
        {backup.different && <p role="alert">Tệp thuộc tài liệu khác. Một số đoạn trích có thể không khớp với bản thảo này.</p>}
        <p>Thêm {backup.added} ghi chú, bỏ qua {backup.skipped} mục trùng mã. Giữ nguyên ghi chú hiện tại.</p>
        {backup.added > 0 && <button className="btn" onClick={() => save(backup.notes)}>Gộp vào tài liệu này</button>}
        <button className="btn" onClick={() => setBackup(null)}>Đóng xem trước</button>
      </div>}
      {anchor ? <blockquote>“{anchor.quote}”</blockquote> :
        <p>Ghi chú cho cả tài liệu. Để gắn vào văn bản, chọn tối đa 1.000 ký tự trong một đoạn, không kèm công thức hoặc hình.</p>}
      <form onSubmit={add}>
        <textarea autoFocus required name="text" aria-label="Nội dung ghi chú" maxLength={2000} rows={3} style={{width:'100%'}} />
        <p><label><input type="checkbox" name="todo" /> Việc cần làm</label></p>
        <button className="btn" type="submit" disabled={reading}>Thêm ghi chú</button>
      </form>
      <p role="status">{notice}</p>
      <p>{snapshot.notes.filter(note => !note.done).length} mục đang mở · {snapshot.notes.length} mục</p>
      {snapshot.notes.map(note => <article key={note.id}>
        <hr />
        <strong>{note.todo ? 'Việc cần làm' : 'Bình luận'} · {note.done ? 'Đã giải quyết' : 'Đang mở'}</strong>
        {note.anchor && <blockquote>“{note.anchor.quote}”</blockquote>}
        <p style={{whiteSpace:'pre-wrap'}}>{note.text}</p>
        {note.anchor && <button className="btn" onClick={() => jump(note)}>Đi tới đoạn</button>}
        <button className="btn" onClick={() => save(snapshot.notes.map(item => item === note ? {...item, done: !item.done} : item))}>{note.done ? 'Mở lại' : 'Giải quyết'}</button>
        {confirmId === note.id ? <>
          <button className="btn" onClick={() => save(snapshot.notes.filter(item => item !== note))}>Xác nhận xóa</button>
          <button className="btn" onClick={() => setConfirmId(null)}>Hủy</button>
        </> : <button className="btn" onClick={() => setConfirmId(note.id)}>Xóa</button>}
      </article>)}
    </>}
  </section>
}
