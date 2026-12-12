import { useState } from 'react'
import { findFormulas, planReplacement, reviewProject, sameSnapshot } from '../services/ProjectReview.js'

export default function ProjectTools({ tool, read, apply, locked, open, close }) {
  const current = () => {
    const snapshot = read()
    return snapshot.projects.find(item => item.id === snapshot.activeProjectId)
  }
  const review = tool === 'review'
  const [report] = useState(() => review ? reviewProject(current()) : null)
  const [plan, setPlan] = useState(null)
  const [undo, setUndo] = useState(null)
  const [notice, setNotice] = useState('')
  const [math, setMath] = useState(false)
  const [chapters] = useState(() => current().tasks.map(({id,title}) => ({id,title})))
  function preview(event) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    try {
      const before = current()
      const result = math ? findFormulas(before, data.get('query'), data.has('case'), data.get('chapter'))
        : planReplacement(before, data.get('query'), data.get('replacement') ?? '', data.has('case'), data.get('chapter'))
      setPlan({ ...result, before })
      setNotice(result.count + ' kết quả' + (result.count > 150 ? ' · Hiện 150 vị trí đầu tiên' : ''))
    } catch (error) { setPlan(null); setNotice(error.message) }
  }
  function commit(revert) {
    const {before, project} = revert ? undo : plan
    const expected = revert ? project : before
    const latest = current()
    if (locked || !sameSnapshot(latest, expected)) {
      setNotice('Dự án đã thay đổi hoặc đang bận. Hãy kiểm tra lại.')
      return
    }
    const next = revert ? {...before, tasks: before.tasks.map((task, i) => task === project.tasks[i] ? task : {...task, updatedAt: Date.now()})} : project
    apply(next)
    setUndo(revert ? null : plan)
    setPlan(null)
    setNotice(revert ? 'Đã hoàn tác.' : 'Đã thay thế. Có thể hoàn tác trước khi đóng.')
  }
  return <section style={{padding:16, maxHeight:'72vh', overflow:'auto'}}>
    <button className="btn" style={{float:'right'}} onClick={close}>Đóng</button>
    <h3 id="command-title">{review ? 'Kiểm tra dự án trước khi xuất' : 'Tìm và thay thế toàn dự án'}</h3>
    {review ? <>
      <p>Kiểm tra cấu trúc và văn bản của các chương được tổng hợp. Chưa biên dịch PDF.</p>
      {report.stats.map(row => <p key={row.id}><strong>{row.title}</strong> · {row.skipped || [row.words+' từ', row.math+' công thức', row.tables+' bảng', row.images+' hình'].join(' · ')}</p>)}
      <strong>{report.issueCount} mục cần xem lại{report.issueCount > 300 && ' · Hiện 300 mục đầu tiên'}</strong>
    </> : <>
      <p>{math ? 'Chỉ tìm trong công thức và từng dòng mã LaTeX riêng.' : 'Gồm cả chương ngoài bản tổng hợp. Bỏ qua mã riêng, công thức, liên kết, khối mã và cụm từ qua nhiều định dạng.'}</p>
      <form onSubmit={preview} onChange={() => { setPlan(null); setNotice('') }}>
        <select className="field" name="chapter" aria-label="Phạm vi tìm"><option value="">Toàn dự án</option>{chapters.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}</select>
        <p><label><input type="checkbox" checked={math} onChange={event => setMath(event.target.checked)} /> Tìm công thức và mã LaTeX</label></p>
        <input required name="query" maxLength={256} placeholder="Tìm nội dung" aria-label="Tìm nội dung" />
        {!math && !locked && <input name="replacement" maxLength={512} placeholder="Thay bằng (trống để xóa)" aria-label="Thay bằng" />}
        <p><label><input type="checkbox" name="case" /> Phân biệt hoa thường</label></p>
        <button className="btn">Xem trước</button>
      </form>
      <p role="status">{notice}</p>
      {locked && <p>Chỉ tìm kiếm khi đang đồng bộ, dùng AI, xem tổng hợp hoặc dùng mã riêng.</p>}
      {plan?.changed && !locked && <button className="btn" onClick={() => commit(false)}>Áp dụng {plan.count} thay thế</button>}
      {undo && !locked && <button className="btn" onClick={() => commit(true)}>Hoàn tác lần thay thế cuối</button>}
    </>}
    <div className="mono-command-results">
      {(report?.issues || plan?.rows || []).map((row, i) => <button key={i} disabled={!row.id} onClick={() => {open(current().id, row.id); close()}}>
        <span>{row.title && row.title + ' · '}{row.message}{row.change && !locked && <strong> · {row.change}</strong>}</span>
      </button>)}
    </div>
  </section>
}
