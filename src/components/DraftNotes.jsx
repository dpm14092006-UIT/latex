import { useState } from 'react'
import { loadNotes, locateQuote, persistNotes } from '../services/DraftNotes.js'

export default function DraftNotes({ editor, taskId, anchor, close }) {
  const [snapshot, setSnapshot] = useState(() => {
    try { return loadNotes(window.localStorage, taskId) } catch { return null }
  })
  const [notice, setNotice] = useState('')
  const [confirmId, setConfirmId] = useState(null)
  function save(notes) {
    try {
      setSnapshot(persistNotes(window.localStorage, taskId, snapshot, notes))
      setConfirmId(null)
      setNotice('Đã lưu trên máy.')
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
    <p>Chỉ lưu trên máy này, không đồng bộ hoặc đưa vào tệp xuất và bản sao lưu dự án.</p>
    {!snapshot ? <p role="alert">Không đọc được ghi chú. Dữ liệu cũ vẫn được giữ nguyên.</p> : <>
      {anchor ? <blockquote>“{anchor.quote}”</blockquote> :
        <p>Ghi chú cho cả tài liệu. Để gắn vào văn bản, chọn tối đa 1.000 ký tự trong một đoạn, không kèm công thức hoặc hình.</p>}
      <form onSubmit={add}>
        <textarea autoFocus required name="text" aria-label="Nội dung ghi chú" maxLength={2000} rows={3} style={{width:'100%'}} />
        <p><label><input type="checkbox" name="todo" /> Việc cần làm</label></p>
        <button className="btn" type="submit">Thêm ghi chú</button>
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
