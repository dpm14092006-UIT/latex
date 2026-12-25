import { useRef } from 'react'
import { Pin } from 'lucide-react'
import { CURRENT_VERSION, compareVersions } from '../../services/workspace/DocumentHistory.js'
import { historyClock, historyDay } from '../../services/workspace/HistoryTime.js'

const NAMED_SECTIONS = 2

/** "+24 −3", in words. */
export function WordCount({ added, removed }) {
  return <span className="history-count" aria-label={`Thêm ${added} từ, bỏ ${removed} từ`}>
    {added > 0 && <span className="is-add">+{added.toLocaleString('vi-VN')}</span>}
    {removed > 0 && <span className="is-del">−{removed.toLocaleString('vi-VN')}</span>}
  </span>
}

// The document from its first line to its last, marked where this edit touched it.
function PlaceStrip({ marks }) {
  return <span className="history-strip" aria-hidden="true" title="Vị trí sửa, từ đầu đến cuối tài liệu">
    {marks.map((mark, index) => <i key={index} style={{ left: `${mark.at * 100}%`, width: `${mark.size * 100}%` }} />)}
  </span>
}

function sectionNames(change) {
  const names = change.groups.filter(group => group.changed).map(group => group.title || 'Phần đầu tài liệu')
  const shown = names.slice(0, NAMED_SECTIONS).join(', ')
  return names.length > NAMED_SECTIONS ? `${shown} và ${names.length - NAMED_SECTIONS} mục khác` : shown
}

function Edit({ entry, view, selected, onSelect }) {
  const current = entry.id === CURRENT_VERSION
  const change = entry.previous && compareVersions(entry.previous.version, entry.version, view)
  const summary = !change ? entry.created ? 'Tạo tài liệu' : 'Bản cũ nhất còn giữ'
    : change.changed ? sectionNames(change) : current ? 'Chưa sửa gì thêm' : change.note
  return <button type="button" className="history-edit" data-id={entry.id} aria-pressed={selected} onClick={() => onSelect(entry.id)}>
    <span className="history-edit-head">
      <strong>{current ? 'Bản hiện tại' : entry.label || historyClock(entry.time)}</strong>
      {entry.label && <small>{historyClock(entry.time)}</small>}
      {entry.pinned && <Pin size={12} role="img" aria-label="Đã ghim" />}
      {change?.changed && <WordCount {...change} />}
    </span>
    <span className="history-edit-sections">{summary}</span>
    {change?.changed && <PlaceStrip marks={change.marks} />}
  </button>
}

/** The edits of the open document, newest first, under the day they were made. */
export default function HistoryTimeline({ entries, view, selected, onSelect, children }) {
  const list = useRef(null)
  const move = event => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key]
    if (!step) return
    const buttons = [...list.current.querySelectorAll('.history-edit')]
    const next = buttons[buttons.indexOf(document.activeElement) + step]
    if (!next) return
    event.preventDefault()
    next.focus()
    onSelect(next.dataset.id)
  }
  const days = []
  for (const entry of entries) {
    const name = entry.time === null ? '' : historyDay(entry.time)
    if (!days.length || days.at(-1).name !== name) days.push({ name, entries: [] })
    days.at(-1).entries.push(entry)
  }
  return <nav ref={list} className="history-timeline" aria-label="Các lần sửa" onKeyDown={move}>
    {days.map(day => <section key={day.name || CURRENT_VERSION} aria-label={day.name || undefined}>
      {day.name && <h3>{day.name}</h3>}
      {day.entries.map(entry => <Edit key={entry.id} entry={entry} view={view} selected={selected === entry.id} onSelect={onSelect} />)}
    </section>)}
    {children}
  </nav>
}
