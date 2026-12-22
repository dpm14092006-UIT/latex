import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { diffLines, diffStats, documentPlainText, findTaskInBackup } from '../../services/workspace/VersionDiff.js'
import { readVersionLabels, saveVersionLabel } from '../../services/workspace/VersionLabels.js'
import { VersionExcerpt, VersionName } from './VersionTools.jsx'
import PartialRestore from './PartialRestore.jsx'
import '../../styles/version-history.css'

const CURRENT = 'current'
const CONTEXT_LINES = 3
const MAX_RENDERED_LINES = 3000
// Backups above this size are only read when the person opens them, so the
// list does not pull many large workspaces into memory just to draw badges.
const MAX_BACKGROUND_BYTES = 48 * 1024 * 1024

const formatSize = bytes => bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(2)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`
const formatTime = value => new Date(value).toLocaleString('vi-VN', { dateStyle: 'medium', timeStyle: 'short' })

function versionText(task, view) {
  if (!task) return ''
  return view === 'source' ? (typeof task.sourceDraft === 'string' ? task.sourceDraft : '') : documentPlainText(task.document)
}

// Long unchanged stretches fold into one row, like a code review.
function foldDiff(diff, expanded) {
  if (expanded) return diff.map((line, index) => ({ ...line, key: index }))
  const rows = []
  let index = 0
  while (index < diff.length) {
    if (diff[index].type !== 'same') { rows.push({ ...diff[index], key: index }); index += 1; continue }
    let end = index
    while (end < diff.length && diff[end].type === 'same') end += 1
    const leading = index === 0 ? 0 : CONTEXT_LINES, trailing = end === diff.length ? 0 : CONTEXT_LINES
    if (end - index > leading + trailing + 1) {
      for (let at = index; at < index + leading; at += 1) rows.push({ ...diff[at], key: at })
      rows.push({ type: 'fold', count: end - index - leading - trailing, key: `fold-${index}` })
      for (let at = end - trailing; at < end; at += 1) rows.push({ ...diff[at], key: at })
    } else for (let at = index; at < end; at += 1) rows.push({ ...diff[at], key: at })
    index = end
  }
  return rows
}

export default function VersionHistory({ currentTask = null, editor = null, run, onRestore, onRestoreDocument, onExport, onImport, onSnapshot, initialVersion = '' }) {
  const desktop = Boolean(window.desktopAPI?.listBackups && window.desktopAPI?.readBackup)
  const [backups, setBackups] = useState([]), [listError, setListError] = useState('')
  const [labels, setLabels] = useState({})
  const [selected, setSelected] = useState(CURRENT), [found, setFound] = useState({})
  const [view, setView] = useState('text'), [expanded, setExpanded] = useState(false)
  const [editRevision, setEditRevision] = useState(0)
  const importInput = useRef(null), pending = useRef(new Map()), alive = useRef(true)
  const taskId = currentTask?.id || '', taskTitle = currentTask?.title || ''

  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])

  // The open editor holds edits that may not be saved into the task yet.
  const currentVersion = useMemo(() => {
    if (!currentTask) return null
    let document = currentTask.document
    try { if (editor && !editor.isDestroyed) document = editor.getJSON() } catch { /* keep the saved document */ }
    return { ...currentTask, document, editorRevision: editRevision }
  }, [currentTask, editor, editRevision])

  const locate = useCallback(id => {
    if (!pending.current.has(id)) {
      const cache = pending.current
      const promise = Promise.resolve(window.desktopAPI.readBackup(id)).then(
        backup => ({ status: 'ready', result: findTaskInBackup(backup, taskId, taskTitle) }),
        error => ({ status: 'error', error: error?.message || 'Không đọc được phiên bản này.' }),
      ).then(entry => {
        if (alive.current && pending.current === cache) setFound(previous => ({ ...previous, [id]: entry }))
        return entry
      })
      pending.current.set(id, promise)
    }
    return pending.current.get(id)
  }, [taskId, taskTitle])

  const loadList = useCallback(async () => {
    if (!desktop) return []
    try {
      const list = await window.desktopAPI.listBackups()
      const sorted = (Array.isArray(list) ? list : []).slice().sort((a, b) => b.createdAt - a.createdAt)
      if (alive.current) {
        setBackups(sorted)
        setListError('')
        try { setLabels(readVersionLabels(window.localStorage, sorted)) } catch { setLabels({}) }
      }
      return sorted
    } catch (error) {
      if (alive.current) setListError(error?.message || 'Không đọc được danh sách phiên bản.')
      return []
    }
  }, [desktop])

  // A different document means every cached lookup is stale.
  useEffect(() => { pending.current = new Map(); setFound({}); setSelected(CURRENT) }, [taskId, taskTitle])

  const hasTask = Boolean(currentTask)
  useEffect(() => {
    let cancelled = false
    void (async () => {
      const list = await loadList()
      if (!cancelled && list.some(backup => backup.id === initialVersion)) { setSelected(initialVersion); if (hasTask) void locate(initialVersion) }
      if (!hasTask) return
      for (const backup of list.slice(0, 15)) {
        if (cancelled || !alive.current) return
        if (backup.size <= MAX_BACKGROUND_BYTES) await locate(backup.id)
      }
    })()
    return () => { cancelled = true }
  }, [loadList, locate, hasTask, initialVersion])

  const [target, setTarget] = useState(CURRENT)
  const choose = id => { setTarget(CURRENT); setSelected(id); setExpanded(false); if (id !== CURRENT && currentTask) void locate(id) }
  const selectedBackup = backups.find(backup => backup.id === selected) || null
  const entry = selectedBackup ? found[selectedBackup.id] : null
  const versionTask = entry?.status === 'ready' ? entry.result?.task || null : null
  const targetId = selected === CURRENT || !backups.some(b => b.id === target) ? CURRENT : target
  const destination = targetId === CURRENT ? currentVersion : found[targetId]?.result?.task
  const targetName = targetId === CURRENT ? 'bản hiện tại' : 'bản đối chiếu'
  const sourceAvailable = Boolean(destination?.sourceEdited || destination?.sourceDraft || versionTask?.sourceEdited || versionTask?.sourceDraft)
  const activeView = sourceAvailable ? view : 'text'
  const historical = useMemo(() => versionText(versionTask, activeView), [versionTask, activeView])
  const displayName = backup => labels[backup.id] ? labels[backup.id] + ' · ' + formatTime(backup.createdAt) : formatTime(backup.createdAt)

  const diff = useMemo(() => {
    if (!destination) return null
    const now = versionText(destination, activeView)
    if (selected === CURRENT) return diffLines(now, now)
    if (!versionTask) return null
    return diffLines(historical, now)
  }, [destination, versionTask, selected, activeView, historical])
  const stats = diff ? diffStats(diff) : null
  const rows = useMemo(() => diff ? foldDiff(diff, expanded) : [], [diff, expanded])

  const snapshot = () => run(async () => {
    await onSnapshot()
    const list = await loadList()
    if (list[0] && !backups.some(backup => backup.id === list[0].id)) choose(list[0].id)
    return 'Đã tạo bản lưu mới.'
  })
  const restoreCopy = () => run(async () => {
    await onRestoreDocument(structuredClone(versionTask))
    return `Đã khôi phục “${versionTask.title || 'tài liệu'}” thành bản sao trong thư mục hiện tại.`
  })
  const restoreWorkspace = () => run(async () => { await onRestore(selectedBackup.id); return 'Đã mở bản khôi phục thành thư mục mới.' })
  const togglePin = () => run(async () => {
    const pinned = !selectedBackup.pinned
    await window.desktopAPI.pinBackup(selectedBackup.id, pinned)
    await loadList()
    return pinned ? 'Đã ghim bản lưu trên máy.' : 'Đã bỏ ghim. Bản lưu có thể được dọn ở lần sao lưu tiếp theo.'
  })

  const badge = backup => {
    const item = found[backup.id]
    if (!currentTask || !item) return null
    if (item.status === 'error') return <span className="version-badge is-missing">Lỗi đọc</span>
    if (!item.result) return <span className="version-badge is-missing">Không có tài liệu này</span>
    return <span className="version-badge">{item.result.match === 'id' ? 'Có tài liệu này' : 'Cùng tên'}</span>
  }

  return <div className="version-history">
    {desktop ? <div className="version-history-layout">
      <nav className="version-list" aria-label="Các phiên bản">
        <button type="button" className="version-item" aria-pressed={selected === CURRENT} onClick={() => choose(CURRENT)}>
          <strong>Bản hiện tại</strong><small>{currentTask ? taskTitle || 'Tài liệu đang mở' : 'Chưa mở tài liệu'}</small>
        </button>
        {backups.map(backup => <button type="button" key={backup.id} className="version-item" aria-pressed={selected === backup.id} onClick={() => choose(backup.id)}>
          <strong>{labels[backup.id] || formatTime(backup.createdAt)}</strong>
          {labels[backup.id] && <small>{formatTime(backup.createdAt)}</small>}
          <small>{backup.pinned && 'Đã ghim · '}{formatSize(backup.size)}{badge(backup)}</small>
        </button>)}
        {!backups.length && !listError && <p className="version-empty">Chưa có phiên bản nào được lưu.</p>}
        {listError && <p className="version-empty" role="alert">{listError}</p>}
      </nav>
      <section className="version-preview" aria-label="Xem trước phiên bản">
        {selectedBackup && <VersionName key={selected} label={labels[selected] || ''}
          onSave={value => setLabels(saveVersionLabel(window.localStorage, backups, selected, value))} />}
        {selectedBackup && window.desktopAPI?.pinBackup && <button className="btn" type="button" aria-pressed={!!selectedBackup.pinned} onClick={togglePin}>
          {selectedBackup.pinned ? 'Bỏ ghim bản lưu' : 'Ghim bản lưu'}
        </button>}
        {!currentTask ? <p>Mở một tài liệu để xem lịch sử phiên bản của riêng tài liệu đó. Bạn vẫn có thể khôi phục toàn bộ không gian làm việc từ một phiên bản bên trái.</p> : <>
          <header className="version-preview-head">
            <div>
              <h3>{selectedBackup ? displayName(selectedBackup) : 'Bản hiện tại'}</h3>
              {versionTask && <label>So với <select aria-label="Phiên bản đối chiếu" value={targetId} onChange={event => {
                const id = event.target.value
                setTarget(id)
                setExpanded(false)
                if (id !== CURRENT) void locate(id)
              }}>
                <option value={CURRENT}>Bản hiện tại</option>
                {backups.filter(b => b.id !== selected).map(b => <option key={b.id} value={b.id}>{displayName(b)}</option>)}
              </select></label>}
              {versionTask && !destination && <p role="status">{found[targetId]?.error || (found[targetId] ? 'Bản đối chiếu thiếu tài liệu này.' : 'Đang đọc bản đối chiếu…')}</p>}
              {targetId !== CURRENT && found[targetId]?.result?.match === 'title' && <p>Bản đối chiếu chỉ khớp tên tài liệu.</p>}
              {selected !== CURRENT && stats && <p className="version-stats" aria-label={`Thêm ${stats.added} dòng, bớt ${stats.removed} dòng so với ${targetName}`}><span className="is-add">+{stats.added}</span> <span className="is-del">−{stats.removed}</span> dòng so với {targetName}</p>}
              {selected !== CURRENT && entry?.status === 'ready' && entry.result?.match === 'title' && <p className="version-note">Không tìm thấy đúng tài liệu này; đang so với tài liệu cùng tên “{versionTask.title}”.</p>}
            </div>
            {sourceAvailable && <div className="version-view" role="group" aria-label="Nội dung so sánh">
              <button type="button" aria-pressed={activeView === 'text'} onClick={() => setView('text')}>Bản thảo</button>
              <button type="button" aria-pressed={activeView === 'source'} onClick={() => setView('source')}>Mã LaTeX</button>
            </div>}
          </header>
          {selected !== CURRENT && (!entry || (entry.status === 'ready' && !entry.result) || entry.status === 'error') && <p className="version-note" role="status">{!entry ? 'Đang đọc phiên bản…' : entry.status === 'error' ? entry.error : 'Phiên bản này không chứa tài liệu đang mở. Bạn vẫn có thể khôi phục toàn bộ không gian làm việc.'}</p>}
          {historical && <VersionExcerpt key={[taskId, selected, targetId, activeView].join('/')} text={historical} diff={diff} source={activeView === 'source'} />}
          {diff && <>
            {selected !== CURRENT && <p className="version-legend"><span className="is-add">Xanh</span>: có ở {targetName}, không có ở phiên bản này. <span className="is-del">Đỏ gạch</span>: chỉ có ở phiên bản này.{diff.truncated ? ' Hai bản khác nhau quá nhiều nên phần giữa được hiển thị nguyên khối.' : ''}</p>}
            <div className="version-diff" role="region" aria-label="So sánh nội dung" tabIndex={0}>
              {!diff.length && <p className="version-empty">Tài liệu trống.</p>}
              {rows.slice(0, MAX_RENDERED_LINES).map(row => row.type === 'fold'
                ? <button type="button" key={row.key} className="version-fold" onClick={() => setExpanded(true)}>⋯ {row.count} dòng không đổi</button>
                : <div key={row.key} className={`version-line is-${row.type}`}><span aria-hidden="true">{row.type === 'add' ? '+' : row.type === 'del' ? '−' : ' '}</span><span className="version-sr">{row.type === 'add' ? 'Thêm: ' : row.type === 'del' ? 'Bỏ: ' : ''}</span>{row.type === 'del' ? <del>{row.text || ' '}</del> : row.type === 'add' ? <ins>{row.text || ' '}</ins> : (row.text || ' ')}</div>)}
              {rows.length > MAX_RENDERED_LINES && <p className="version-empty">Chỉ hiển thị {MAX_RENDERED_LINES} dòng đầu.</p>}
            </div>
          </>}
          {selected !== CURRENT && versionTask && editor && <PartialRestore
            key={`${selected}/${taskId}`}
            historicalTask={versionTask}
            currentTask={currentVersion}
            editor={editor}
            safeMatch={entry?.result?.match === 'id'}
            onChanged={() => setEditRevision(value => value + 1)}
          />}
        </>}
        {selected !== CURRENT && selectedBackup && <div className="studio-manager-actions version-actions">
          {currentTask && <button type="button" disabled={!versionTask || typeof onRestoreDocument !== 'function'} title={typeof onRestoreDocument === 'function' ? undefined : 'Chưa hỗ trợ trong bản này'} onClick={restoreCopy}>Khôi phục thành bản sao</button>}
          <button type="button" onClick={restoreWorkspace}>Khôi phục toàn bộ không gian làm việc</button>
        </div>}
      </section>
    </div> : <p className="version-web-note">Lịch sử phiên bản theo từng tài liệu chỉ có trong ứng dụng VietLaTeX Studio trên máy tính (macOS và Windows), nơi app tự lưu tối đa 15 phiên bản. Trên bản trình duyệt, hãy tải gói .vls để giữ một điểm khôi phục và nhập lại khi cần.</p>}

    <section className="version-backup" aria-labelledby="version-backup-title">
      <h3 id="version-backup-title">Sao lưu toàn bộ</h3>
      {desktop && <p>Tên và ghim áp dụng cho toàn bộ không gian làm việc trên máy này. Bản ghim được giữ riêng ngoài 15 phiên bản gần nhất và tiếp tục chiếm dung lượng đến khi bỏ ghim.</p>}
      <p>Gói .vls chứa toàn bộ thư mục, tài liệu, ghi chú, công thức, mẫu và tài nguyên. Nhập hoặc khôi phục sẽ thêm bản sao thành thư mục mới.{desktop ? ' Bản tự động được tạo trước khi lưu đè, cách nhau ít nhất hai phút.' : ''}</p>
      <div className="studio-manager-actions">
        <button type="button" onClick={() => run(onExport)}>Tải gói sao lưu .vls</button>
        <button type="button" onClick={() => importInput.current.click()}>Nhập gói sao lưu</button>
        {desktop && <button type="button" onClick={snapshot}>Tạo bản lưu ngay</button>}
      </div>
      <input ref={importInput} hidden type="file" accept=".vls,.zip" onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (file) void run(() => onImport(file)) }} />
    </section>
  </div>
}
