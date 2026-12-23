import { useEffect, useMemo, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { diffLines, diffStats, documentPlainText, findTaskInBackup } from '../../services/workspace/VersionDiff.js'
import { readVersionLabels } from '../../services/workspace/VersionLabels.js'

const formatTime = value => new Date(value).toLocaleString('vi-VN', { dateStyle: 'medium', timeStyle: 'short' })
const SAMPLE = 3, SETTLE = 160

// A slider over the saved versions of the open document. Comparing in detail
// and restoring a part stay in the version history dialog.
export default function VersionTimeline({ task, onClose, onCompare, onRestoreCopy, onOpenAll }) {
  const [versions, setVersions] = useState(null)
  const [labels, setLabels] = useState({})
  const [at, setAt] = useState(null)
  const [found, setFound] = useState({})
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const reading = useRef(new Set())
  const slider = useRef(null)
  const taskRef = useRef(task)
  taskRef.current = task
  useEffect(() => {
    let active = true
    Promise.resolve(window.desktopAPI?.listBackups?.() ?? []).then(list => {
      if (!active) return
      const sorted = [...list].sort((a, b) => a.createdAt - b.createdAt)
      setVersions(sorted)
      setAt(sorted.length)
      try { setLabels(readVersionLabels(window.localStorage, sorted)) } catch { /* names are optional */ }
    }).catch(cause => { if (active) { setVersions([]); setError(cause.message) } })
    return () => { active = false }
  }, [])
  useEffect(() => { slider.current?.focus() }, [versions])
  const version = versions?.[at] || null
  useEffect(() => {
    if (!version || reading.current.has(version.id)) return undefined
    // Dragging across many versions reads only the one it stops on.
    const timer = window.setTimeout(async () => {
      reading.current.add(version.id)
      let entry
      try {
        const result = findTaskInBackup(await window.desktopAPI.readBackup(version.id), taskRef.current.id, taskRef.current.title)
        entry = { task: result?.task || null, sameNameOnly: result?.match === 'title' }
      }
      catch (cause) {
        // Coming back to this version reads it again.
        reading.current.delete(version.id)
        entry = { error: cause.message || 'Không đọc được phiên bản này.' }
      }
      setFound(previous => ({ ...previous, [version.id]: entry }))
    }, SETTLE)
    return () => window.clearTimeout(timer)
  }, [version])
  const entry = version ? found[version.id] : null
  const diff = useMemo(() => entry?.task ? diffLines(documentPlainText(entry.task.document), documentPlainText(task.document)) : null, [entry, task.document])
  const stats = diff && diffStats(diff)
  const changes = diff?.filter(row => row.type !== 'same' && row.text.trim()).slice(0, SAMPLE) || []
  const restore = async () => { setBusy(true); try { await onRestoreCopy(structuredClone(entry.task)) } catch (cause) { setError(cause.message); setBusy(false) } }
  return <section className="version-timeline" aria-label="Lịch sử phiên bản" onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose() } }}>
    <header><h2>{version ? labels[version.id] || formatTime(version.createdAt) : 'Bản hiện tại'}</h2>
      {stats && <span>{stats.added + stats.removed ? `Từ đó tới nay thêm ${stats.added} dòng, bỏ ${stats.removed} dòng` : 'Nội dung giống bản hiện tại'}</span>}
      <button type="button" className="sheet-icon" onClick={onClose} aria-label="Đóng lịch sử" title="Đóng"><X size={16} /></button></header>
    {versions?.length > 0 && <input ref={slider} type="range" aria-label="Chọn phiên bản" min={0} max={versions.length} step={1} value={at} aria-valuetext={version ? formatTime(version.createdAt) : 'Bản hiện tại'} onChange={event => setAt(Number(event.target.value))} />}
    {versions && !versions.length && !error && <p>Chưa có phiên bản nào được lưu trên máy này.</p>}
    {error && <p role="alert">{error}</p>}
    {version && !entry && <p role="status">Đang đọc phiên bản…</p>}
    {entry?.error && <p role="alert">{entry.error}</p>}
    {entry && !entry.error && !entry.task && <p>Phiên bản này không có tài liệu đang mở.</p>}
    {entry?.sameNameOnly && <p>Bản này chỉ khớp theo tên tài liệu.</p>}
    {changes.length > 0 && <ul>{changes.map((row, index) => <li key={index} data-type={row.type}><b>{row.type === 'add' ? 'Thêm' : 'Bỏ'}</b><span>{row.text}</span></li>)}</ul>}
    <div className="timeline-actions">
      <button type="button" className="sheet-outline" onClick={onOpenAll}>Mọi phiên bản và sao lưu</button>
      {version && <button type="button" className="sheet-outline" onClick={() => onCompare(version.id)}>So sánh, khôi phục từng phần</button>}
      {entry?.task && <button type="button" className="sheet-primary" disabled={busy} onClick={() => { void restore() }}>Khôi phục thành bản sao</button>}
    </div>
  </section>
}
