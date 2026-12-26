import { useMemo, useState } from 'react'
import { ChevronLeft, Columns2, Copy, FileCode2, FileText, MoreHorizontal, Pin, PinOff, Rows3, Tag, Undo2 } from 'lucide-react'
import PopoverMenu from '../shared/PopoverMenu.jsx'
import ToggleChoice from '../shared/ToggleChoice.jsx'
import { useMedia } from '../../hooks/app/useMedia.js'
import { useDocumentVersions } from '../../hooks/workspace/useDocumentVersions.js'
import { CURRENT_VERSION, compareVersions, documentHistory, documentVersion } from '../../services/workspace/DocumentHistory.js'
import { historyTime } from '../../services/workspace/HistoryTime.js'
import { diffLines, documentPlainText } from '../../services/workspace/VersionDiff.js'
import { saveVersionLabel, versionLabel } from '../../services/workspace/VersionLabels.js'
import HistoryCompare from './HistoryCompare.jsx'
import HistoryTimeline, { WordCount } from './HistoryTimeline.jsx'
import PartialRestore from './PartialRestore.jsx'
import { VersionExcerpt, VersionName } from './VersionTools.jsx'
import WorkspaceBackups from './WorkspaceBackups.jsx'
import '../../styles/version-history.css'

const BACKUPS = 'backups', PREVIOUS = 'previous'
const COLUMNS_KEY = 'vietlatex-history-columns'
const readColumns = () => { try { return window.localStorage.getItem(COLUMNS_KEY) !== '0' } catch { return true } }

export default function VersionHistory({ currentTask = null, editor = null, run, onRestore, onRestoreDocument, onExport, onImport, onSnapshot }) {
  const versions = useDocumentVersions(currentTask?.id || '', currentTask?.title || '')
  const { desktop, backups, labels, saved, readTask } = versions
  const [chosen, setChosen] = useState('')
  const [against, setAgainst] = useState(PREVIOUS)
  const [view, setView] = useState(currentTask?.sourceEdited ? 'source' : 'text')
  const [columns, setColumns] = useState(readColumns)
  const [naming, setNaming] = useState(false)
  // A part taken from a saved version: { kind, id, block, task, match }, shown instead of the comparison.
  const [part, setPart] = useState(null)
  const [editRevision, setEditRevision] = useState(0)
  const roomy = useMedia('(min-width: 900px)')

  // The open editor holds edits that may not be saved into the task yet.
  const { document: savedDocument, title, sourceDraft, sourceEdited } = currentTask || {}
  const currentDocument = useMemo(() => {
    try { if (editRevision >= 0 && editor && !editor.isDestroyed) return editor.getJSON() } catch { /* keep the saved document */ }
    return savedDocument
  }, [savedDocument, editor, editRevision])
  const opened = Boolean(currentTask)
  const current = useMemo(() => opened ? documentVersion({ title, sourceDraft, sourceEdited, document: currentDocument }) : null, [opened, title, sourceDraft, sourceEdited, currentDocument])
  const entries = useMemo(() => current && desktop ? documentHistory(current, saved, { labels, complete: !versions.waiting }) : [], [current, desktop, saved, labels, versions.waiting])

  // Open on the newest edit that changed something.
  const newest = entries.find(entry => entry.previous && compareVersions(entry.previous.version, entry.version, view).changed)
  const selected = !current || !desktop || chosen === BACKUPS ? BACKUPS : (entries.find(entry => entry.id === chosen) || newest || entries[0])?.id
  const entry = entries.find(item => item.id === selected) || null
  const choose = id => { setChosen(id); setAgainst(PREVIOUS); setNaming(false); setPart(null) }

  const nameOf = item => item.id === CURRENT_VERSION ? 'bản hiện tại' : item.label ? `${item.label} (${historyTime(item.time)})` : historyTime(item.time)
  const other = entry && (entries.find(item => item.id === against && item !== entry) || entry.previous)
  // The older version is always on the left, whichever of the two was chosen first.
  const position = item => item.id === CURRENT_VERSION ? Infinity : item.createdAt
  const [older, newer] = other ? position(other) < position(entry) ? [other, entry] : [entry, other] : [entry, entry]
  const sourceAvailable = Boolean(older?.version.source || newer?.version.source)
  const activeView = sourceAvailable ? view : 'text'
  const comparison = entry && compareVersions(older.version, newer.version, activeView)
  const isCurrent = entry?.id === CURRENT_VERSION

  const label = (id, value) => {
    versions.setLabels(saveVersionLabel(window.localStorage, backups, id, value))
    void run(async () => { await window.desktopAPI?.labelBackup?.(id, versionLabel(value)); await versions.reload() })
  }
  const pin = window.desktopAPI?.pinBackup && (backup => run(async () => {
    await window.desktopAPI.pinBackup(backup.id, !backup.pinned)
    await versions.reload()
    return backup.pinned ? 'Đã bỏ ghim. Bản lưu có thể được dọn ở lần sao lưu tiếp theo.' : 'Đã ghim bản lưu trên máy.'
  }))
  const snapshot = () => run(async () => { await onSnapshot(); await versions.reload(); return 'Đã tạo bản lưu mới.' })
  const restoreCopy = () => run(async () => {
    const { task } = await readTask(entry.id)
    await onRestoreDocument(structuredClone(task))
    return `Đã khôi phục “${task.title || 'tài liệu'}” thành bản sao trong thư mục hiện tại.`
  })
  const openPart = (kind, item, block) => run(async () => setPart({ kind, block, name: nameOf(item), id: item.id, ...await readTask(item.id) }))
  const changeColumns = value => {
    setColumns(value === 'columns')
    try { window.localStorage.setItem(COLUMNS_KEY, value === 'columns' ? '1' : '0') } catch { /* the choice lasts until the window closes */ }
  }

  const menu = [
    ...(isCurrent ? [] : [
      { label: 'Khôi phục một phần…', Icon: Undo2, run: () => openPart('restore', entry) },
      { label: 'Sao chép một phần…', Icon: Copy, run: () => openPart('excerpt', entry) },
      'separator',
      { label: entry?.label ? 'Đổi tên bản này…' : 'Đặt tên bản này…', Icon: Tag, run: () => setNaming(true) },
      ...(pin ? [{ label: entry?.pinned ? 'Bỏ ghim bản lưu' : 'Ghim bản lưu', Icon: entry?.pinned ? PinOff : Pin, run: () => pin(entry) }] : []),
    ]),
    ...(sourceAvailable ? [...(isCurrent ? [] : ['separator']), activeView === 'text'
      ? { label: 'Đối chiếu mã LaTeX', Icon: FileCode2, run: () => setView('source') }
      : { label: 'Đối chiếu bản thảo', Icon: FileText, run: () => setView('text') }] : []),
  ]
  const partText = part?.kind === 'excerpt' ? activeView === 'source' ? part.task.sourceDraft || '' : documentPlainText(part.task.document) : ''

  return <div className="version-history">
    {current && desktop && <aside className="history-side">
      <HistoryTimeline entries={entries} view={view} selected={selected} onSelect={choose}>
        {(versions.loading || (versions.waiting > 0 && !versions.paused)) && <p role="status">{versions.waiting ? `Đang đọc ${versions.waiting} bản cũ hơn…` : 'Đang đọc lịch sử…'}</p>}
        {versions.paused && <button type="button" className="history-older" onClick={versions.readOlder}>Đọc {versions.waiting} bản cũ hơn</button>}
        {versions.error && <p role="alert">{versions.error}</p>}
        {saved.some(item => item.error) && <p role="alert">{saved.filter(item => item.error).length} bản lưu không đọc được.</p>}
        {!versions.loading && !versions.waiting && !versions.error && entries.length < 2 && <p>Chưa có phiên bản cũ nào của tài liệu này.</p>}
      </HistoryTimeline>
      <button type="button" className="history-all" aria-pressed={selected === BACKUPS} onClick={() => choose(BACKUPS)}>Sao lưu toàn bộ</button>
    </aside>}
    {selected === BACKUPS ? <WorkspaceBackups desktop={desktop} backups={backups} labels={labels} run={run} onLabel={label} onPin={pin} onRestore={onRestore} onExport={onExport} onImport={onImport} onSnapshot={snapshot} />
      : entry && <section className="history-detail" aria-label="Chi tiết lần sửa">
        <header>
          <div className="history-title">
            <h3>{isCurrent ? 'Bản hiện tại' : entry.label || historyTime(entry.time)}</h3>
            <p className="version-stats">{!other ? entry.created ? 'Lần lưu đầu tiên của tài liệu này.' : 'Bản cũ nhất còn giữ trên máy.'
              : comparison.changed ? <><WordCount {...comparison} /> từ, ở {comparison.groups.filter(group => group.changed).length} mục</> : `${comparison.note}.`}</p>
          </div>
          <label className="history-against"><span>Đối chiếu với</span>
            <select value={other ? against : ''} disabled={entries.length < 2} onChange={event => { setAgainst(event.target.value); setPart(null) }}>
              {entry.previous ? <option value={PREVIOUS}>bản ngay trước</option> : <option value="">không có bản trước</option>}
              {entries.filter(item => item !== entry).map(item => <option key={item.id} value={item.id}>{nameOf(item)}</option>)}
            </select></label>
          {roomy && other && <ToggleChoice label="Cách đối chiếu" value={columns ? 'columns' : 'merged'} options={[['columns', 'Hai cột', Columns2], ['merged', 'Gộp', Rows3]]} onChange={changeColumns} />}
          {!isCurrent && <button type="button" className="sheet-primary" disabled={typeof onRestoreDocument !== 'function'} onClick={restoreCopy}>Khôi phục thành bản sao</button>}
          {menu.length > 0 && <PopoverMenu label="Thao tác khác với bản này" title="Thao tác khác" className="sheet-icon" align="end" items={menu}><MoreHorizontal size={16} /></PopoverMenu>}
        </header>
        {naming && !isCurrent && <VersionName key={entry.id} label={labels[entry.id] || ''} onSave={value => label(entry.id, value)} />}
        {[entry, other].some(item => item?.match === 'title') && <p className="history-note">Bản lưu này chỉ khớp theo tên tài liệu, có thể là một tài liệu khác cùng tên.</p>}
        {comparison.truncated && !part && <p className="history-note">Hai bản khác nhau quá nhiều nên phần giữa được hiển thị nguyên khối.</p>}
        {part ? <div className="history-part">
          <button type="button" className="history-return" onClick={() => setPart(null)}><ChevronLeft size={14} />Về phần đối chiếu</button>
          {part.kind === 'excerpt'
            ? <VersionExcerpt text={partText} diff={diffLines(partText, activeView === 'source' ? sourceDraft || '' : documentPlainText(currentDocument))} source={activeView === 'source'} />
            : <PartialRestore key={`${part.id}/${part.block}`} historicalTask={part.task} currentTask={{ ...currentTask, document: currentDocument }} name={part.name} block={part.block}
              editor={editor} safeMatch={part.match === 'id'} onChanged={() => setEditRevision(value => value + 1)} />}
        </div> : <HistoryCompare key={`${older.id}/${newer.id}/${activeView}`} comparison={comparison} source={activeView === 'source'} columns={columns && roomy} whole={!other || !comparison.changed}
          names={[nameOf(older), nameOf(newer)]} onRestoreGroup={other && editor && !sourceEdited && activeView === 'text' ? block => openPart('restore', older, block) : null} />}
      </section>}
  </div>
}
