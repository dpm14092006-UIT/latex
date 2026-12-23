import { previewRegex } from '../../services/review/RegexPreview.js'
import { searchFormats } from '../../services/review/ProseSearch.js'
import { useState, useEffect, useRef, useCallback } from 'react'
import { X } from 'lucide-react'
import { findFormulas, planReplacement, reviewProject, sameSnapshot } from '../../services/review/ProjectReview.js'
import { abbreviationsToLatex } from '../../services/review/AcronymCatalog.js'
import { createProjectReviewSnapshot } from '../../services/review/ProjectReviewSnapshot.js'
import MathSymbolCatalog from '../math/MathSymbolCatalog.jsx'
import { downloadBlob } from '../../services/workspace/ArchiveService.js'

function downloadAbbreviations(rows) {
  downloadBlob(new Blob([abbreviationsToLatex(rows)], { type: 'application/x-tex;charset=utf-8' }), 'danh-muc-tu-viet-tat.tex')
}

export default function ProjectTools({ tool, read, apply, locked, open, close }) {
  const current = useCallback(() => {
    const snapshot = read()
    return snapshot.projects.find(item => item.id === snapshot.activeProjectId)
  }, [read])
  const review = tool === 'review'
  const [report, setReport] = useState(null)
  const reviewedTasks = useRef(new Map())
  // Read with the review: reading again on every render would rescan all formulas.
  const [catalogProject, setCatalogProject] = useState(null)
  const [reviewError, setReviewError] = useState('')
  const [plan, setPlan] = useState(null)
  const [undo, setUndo] = useState(null)
  const [notice, setNotice] = useState('')
  const [page, setPage] = useState(0)
  const results = report?.issues || plan?.rows || []
  const pageSize = 50
  const pages = Math.ceil(results.length/pageSize)
  const [math, setMath] = useState(false)
  const [regex, setRegex] = useState(false)
  const [contentType, setContentType] = useState('all')
  const citation = !math && contentType === 'citation'
  const [chapters] = useState(() => current().tasks.map(({id,title}) => ({id,title})))
  const job = useRef(null)
  useEffect(() => () => job.current?.abort(),[])
  useEffect(() => {
    if (!review) { setReport(null); setReviewError(''); return undefined }
    const controller = new AbortController()
    const project = current()
    setCatalogProject(project)
    reviewedTasks.current = new Map(project.tasks.map(task => [task.id, task.document]))
    let worker = null
    let cancelled = false
    const fallback = error => {
      if (cancelled) return
      worker?.terminate()
      worker = null
      setNotice('Đang rà soát trên luồng chính…')
      window.setTimeout(() => {
        if (cancelled) return
        try {
          setReport(reviewProject(project))
          setReviewError('')
          setNotice('')
        } catch (fallbackError) {
          setReviewError(fallbackError.message || error?.message || 'Không thể kiểm tra dự án.')
          setNotice('')
        }
      }, 0)
    }
    void (async () => {
      try {
        const snapshot = await createProjectReviewSnapshot(project, { signal: controller.signal })
        if (cancelled) return
        if (typeof Worker === 'undefined') { fallback(new Error('Web Worker không khả dụng.')); return }
        worker = new Worker(new URL('../../workers/project-review.worker.js', import.meta.url), { type: 'module' })
        worker.addEventListener('message', event => {
          if (cancelled || event.data?.requestId !== 'review') return
          worker?.terminate()
          worker = null
          if (event.data.error) { fallback(new Error(event.data.error)); return }
          setReport(event.data.report)
          setReviewError('')
          setNotice('')
        })
        worker.addEventListener('error', event => {
          event.preventDefault()
          fallback(event.error || new Error(event.message || 'Không thể chạy rà soát trong Worker.'))
        })
        worker.postMessage({ requestId: 'review', project: snapshot })
      } catch (error) {
        if (error.name === 'AbortError') return
        if (error.name === 'ProjectReviewSnapshotTooLarge') {
          setReviewError(error.message)
          return
        }
        fallback(error)
      }
    })()
    return () => { cancelled = true; controller.abort(); worker?.terminate() }
  }, [review, current])
  function saveMeanings({ mathSymbolMeanings }) {
    const project = { ...current(), mathSymbolMeanings }
    apply(project)
    setCatalogProject(project)
  }
  function openResult(row) {
    const task = current().tasks.find(item => item.id === row.id)
    if (row.block != null && !sameSnapshot(task?.document?.content?.[row.block], reviewedTasks.current.get(row.id)?.content?.[row.block])) {
      setNotice('Nội dung đã thay đổi sau lần kiểm tra. Hãy đóng và mở lại mục này để kiểm tra lại.')
      return
    }
    open(current().id, row)
    close()
  }
  async function preview(event) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    job.current?.abort()
    const controller = new AbortController()
    job.current = controller
    setPlan(null)
    setNotice('Đang tìm…')
    try {
      const before = current()
      const query = data.get('query'), replacement = data.get('replacement'), matchCase = data.has('case')
      const chapter = data.get('chapter')
      const taskId = chapter.startsWith('task:') ? chapter.slice(5) : ''
      const scope = taskId ? 'all' : chapter
      const format = data.get('format') || 'all'
      const result = math ? findFormulas(before,query,matchCase,taskId,scope)
        : regex ? await previewRegex(before,{query,replacement,matchCase,taskId,scope,format,contentType},controller.signal)
          : planReplacement(before,query,replacement,matchCase,taskId,false,contentType,{scope,format,ignoreAccents:data.has('ignoreAccents')})
      if (controller.signal.aborted) return
      setPage(0)
      setPlan({ ...result, before })
      setNotice(result.count + ' kết quả' + (result.count > result.rows.length ? ' · Hiện 10.000 vị trí đầu tiên' : ''))
    } catch (error) { if (!controller.signal.aborted) { setPlan(null); setNotice(error.message) } }
  }
  function commit(revert) {
    job.current?.abort()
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
  return <>
    <div className="studio-dialog-head"><h2 id="command-title">{review ? 'Kiểm tra dự án trước khi xuất' : 'Tìm và thay thế toàn dự án'}</h2><button type="button" className="modal-close" onClick={close} aria-label="Đóng"><X size={18} /></button></div>
    <section className="project-tools" aria-labelledby="command-title">
    {review ? report ? <>
      <p>Kiểm tra cấu trúc và văn bản của các chương được tổng hợp. Chưa biên dịch PDF.</p>
      {report.stats.map(row => <p key={row.id}><strong>{row.title}</strong> · {row.skipped || [row.words+' từ', row.math+' công thức', row.tables+' bảng', row.images+' hình'].join(' · ')}</p>)}
      {report.abbreviations.length > 0 && <section aria-labelledby="abbreviation-catalog-title">
        <h4 id="abbreviation-catalog-title">Danh mục từ viết tắt · {report.abbreviations.length}</h4>
        <p>Tự nhận diện dạng “Tên đầy đủ (ABC)” và “ABC (Tên đầy đủ)” trong chương thuộc bản tổng hợp. Bỏ qua mã, công thức, liên kết, source LaTeX riêng và chương đã loại khỏi bản tổng hợp. Kiểm tra cảnh báo trước khi dùng.</p>
        <button type="button" className="sheet-outline" onClick={() => downloadAbbreviations(report.abbreviations)}>Tải danh mục LaTeX</button>
        {report.abbreviations.length > 200 && <p>Đang hiển thị 200 mục đầu tiên. Tệp tải xuống chứa các mục đã nhận diện.</p>}
        <ul>{report.abbreviations.slice(0, 200).map(row => <li key={row.acronym}>
          <strong>{row.acronym}</strong> · {row.expansions.join(' / ')}
          {row.inconsistent && <span> · Định nghĩa không nhất quán</span>}
          {row.usedBefore > 0 && <span> · Dùng trước định nghĩa {row.usedBefore} lần</span>}
          {row.unused && <span> · Chưa dùng</span>}
        </li>)}</ul>
      </section>}
      <MathSymbolCatalog project={catalogProject} locked={locked} apply={saveMeanings} open={(id, row) => { open(id, row); close() }} />
      <strong>{report.issueCount} mục cần xem lại{report.issueCount > 300 && ' · Hiện 300 mục đầu tiên'}</strong>
      {notice && <p role="status">{notice}</p>}
    </> : <p role="status">{reviewError || notice || 'Đang kiểm tra dự án…'}</p> : <>
      <p>{math ? 'Chỉ tìm trong công thức và từng dòng mã LaTeX riêng.'
        : citation ? 'Chỉ tìm theo khóa hoặc văn bản gốc của trích dẫn. Mỗi trích dẫn hiện một lần.'
          : 'Bỏ qua mã riêng, công thức, liên kết và khối mã. Khi thay qua nhiều định dạng, chữ mới dùng định dạng đầu cụm.'}</p>
      <form onSubmit={preview} onChange={() => { job.current?.abort(); setPlan(null); setNotice('') }}>
        <select name="chapter" aria-label="Phạm vi tìm">
          <option value="all">Toàn dự án</option>
          <option value="included">Trong bản tổng hợp</option>
          <option value="excluded">Ngoài bản tổng hợp</option>
          {chapters.map(item => <option key={item.id} value={'task:' + item.id}>{item.title}</option>)}
        </select>
        {!math && <select name="contentType" aria-label="Loại nội dung tìm" value={contentType} onChange={event => setContentType(event.target.value)}>
          <option value="all">Văn bản, tiêu đề và bảng</option>
          <option value="body">Đoạn văn</option>
          <option value="heading">Tiêu đề</option>
          <option value="table">Ô trong bảng</option>
          <option value="citation">Trích dẫn (chỉ tìm)</option>
        </select>}
        {!math && !citation && <select name="format" aria-label="Định dạng tìm">
          {Object.entries(searchFormats).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>}
        <div className="tool-texts">
        <input autoFocus required name="query" maxLength={256} placeholder="Tìm nội dung" aria-label="Tìm nội dung" />
        {!math && !citation && !locked && <input name="replacement" maxLength={512} placeholder="Thay bằng (trống để xóa)" aria-label="Thay bằng" />}
        </div>
        <div className="tool-checks">
          <label><input type="checkbox" name="case" /> Phân biệt hoa thường</label>
          {!math && <label><input type="checkbox" name="ignoreAccents" disabled={regex} /> Bỏ qua dấu tiếng Việt</label>}
          {!math && <label title={citation ? undefined : 'Văn bản thay thế được giữ nguyên'}><input type="checkbox" name="regex" checked={regex} onChange={event => setRegex(event.target.checked)} /> Biểu thức chính quy (regex)</label>}
          <label><input type="checkbox" checked={math} onChange={event => setMath(event.target.checked)} /> Tìm công thức và mã LaTeX</label>
        </div>
        <div className="tool-submit"><button className="sheet-primary">Xem trước</button></div>
      </form>
      {notice && <p role="status">{notice}</p>}
      {locked && <p>Chỉ tìm kiếm khi đang dùng AI, xem tổng hợp hoặc dùng mã riêng.</p>}
      {plan?.changed && !locked && <button className="sheet-outline" onClick={() => commit(false)}>Áp dụng {plan.count} thay thế</button>}
      {undo && !locked && <button className="sheet-outline" onClick={() => commit(true)}>Hoàn tác lần thay thế cuối</button>}
    </>}
    {pages > 1 && <nav aria-label="Trang kết quả">
      <button className="sheet-outline" disabled={!page} onClick={() => setPage(page-1)}>Trang trước</button>
      <span aria-live="polite"> {page+1} / {pages} </span>
      <button className="sheet-outline" disabled={page+1 >= pages} onClick={() => setPage(page+1)}>Trang sau</button>
    </nav>}
    {results.length > 0 && <div key={page} className="mono-command-results">
      {results.slice(page*pageSize,(page+1)*pageSize).map((row, i) => <button key={i} disabled={!row.id} onClick={() => openResult(row)}>
        <span>{row.title && row.title + ' · '}{row.kind && ({body:'Đoạn văn',heading:'Tiêu đề',table:'Bảng',citation:'Trích dẫn'}[row.kind] + ' · ')}{row.message}{row.change && !locked && <strong> · {row.change}</strong>}</span>
      </button>)}
    </div>}
    </section>
  </>
}
