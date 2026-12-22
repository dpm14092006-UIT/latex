import { useEffect, useRef, useState } from 'react'
import { Search, X, ClipboardCheck, MessageSquare } from 'lucide-react'
import DraftNotes from '../editor/DraftNotes.jsx'
import { selectedQuote } from '../../services/document/DraftNotes.js'
import ProjectTools from '../review/ProjectTools.jsx'
import { matchesSearchQuery } from '../../services/editing/TextSearch.js'
import { featureForName } from '../../services/usage/UsageCatalog.js'
import { recordUsage } from '../../services/usage/UsageMeter.js'

export default function CommandPalette({ commands, onClose, projectTools, notesContext, initialTool = null }) {
  const [selection] = useState(() => notesContext && {
    taskId: notesContext.taskId, anchor: selectedQuote(notesContext.editor.state.selection),
  })
  const [tool, setTool] = useState(initialTool)
  const ref = useRef(null)
  const [query, setQuery] = useState('')
  const matches = [...commands, ...(projectTools ? [
    { id: 'review-project', label: 'Kiểm tra dự án trước khi xuất · Tiếng Việt và thống kê', Icon: ClipboardCheck, tool: 'review' },
    { id: 'search-project', label: 'Tìm và thay thế toàn dự án', Icon: Search, tool: 'search' },
  ] : []), ...(notesContext ? [
    { id: 'draft-notes', label: 'Bình luận và việc cần làm · TODO · Ghi chú bản thảo', Icon: MessageSquare, tool: 'notes' },
  ] : [])].filter(command => matchesSearchQuery(command.label, query))
  useEffect(() => { const dialog = ref.current; const previous = document.activeElement; dialog.showModal(); return () => { dialog.close(); if (previous?.isConnected) previous.focus() } }, [])
  const run = command => { recordUsage(featureForName(command.label)); if (command.tool) return setTool(command.tool); onClose(); command.run() }
  // Escape is consumed here (onCancel stays as a fallback) so the editor's document-level Escape does not also collapse its toolbar.
  return <dialog ref={ref} className="mono-command" aria-labelledby="command-title" onCancel={event => { event.preventDefault(); onClose() }} onKeyDown={event => { if (event.key === 'Escape' && !event.nativeEvent.isComposing) { event.preventDefault(); onClose() } }} onClick={event => { if (event.target === ref.current) { const bounds = ref.current.getBoundingClientRect(); if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) onClose() } }}>
    {tool === 'notes' && notesContext ? <DraftNotes key={notesContext.taskId} {...notesContext} anchor={selection?.taskId === notesContext.taskId ? selection.anchor : null} close={onClose} /> : tool && tool !== 'notes' ? <ProjectTools {...projectTools} tool={tool} close={onClose} /> : <>
    <h2 id="command-title" className="sr-only">Bảng lệnh</h2>
    <div className="mono-command-search"><Search size={18} /><input autoFocus value={query} onChange={event => setQuery(event.target.value)} placeholder="Tìm thao tác…" aria-label="Tìm lệnh" onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); /* or the opened dialog's close button receives it */ const command = matches.find(item => !item.disabled); if (command) run(command) } if (event.key === 'ArrowDown') { event.preventDefault(); ref.current.querySelector('.mono-command-results button:not(:disabled)')?.focus() } }} /><button type="button" className="btn btn--icon btn--ghost" onClick={onClose} aria-label="Đóng bảng lệnh"><X size={16} /></button></div>
    <div className="mono-command-results" onKeyDown={event => { if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return; event.preventDefault(); const items = [...event.currentTarget.querySelectorAll('button:not(:disabled)')]; const index = items.indexOf(document.activeElement); items[(index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus() }}>
      {matches.map(command => <button type="button" key={command.id} disabled={command.disabled} onClick={() => run(command)}><command.Icon size={16} /><span>{command.label}</span></button>)}
      {!matches.length && <p>Không tìm thấy thao tác. Thử “PDF”, “công thức” hoặc “tài liệu”.</p>}
    </div>
    </>}
  </dialog>
}
