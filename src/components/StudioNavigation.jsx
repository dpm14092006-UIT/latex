import { useEffect, useRef, useState } from 'react'
import { formatShortcut } from '../services/KeyboardShortcuts.js'
import { matchesSearchQuery } from '../services/TextSearch.js'
import { BookOpen, ChevronDown, ChevronRight, Copy, FilePlus2, FileText, Folder, FolderInput, FolderOpen, MoreHorizontal, Pencil, Plus, Search, Trash2, X } from 'lucide-react'
import PopoverMenu from './PopoverMenu.jsx'

function RenameField({ value, label, onSave, onCancel }) {
  const [text, setText] = useState(value)
  const done = useRef(false)
  const finish = save => {
    if (done.current) return
    done.current = true
    if (save && text.trim() && text.trim() !== value) onSave(text.trim()); else onCancel()
  }
  return <input className="mono-tree-rename" autoFocus maxLength={160} value={text} aria-label={label} onFocus={event => event.target.select()} onChange={event => setText(event.target.value)} onBlur={() => finish(true)} onKeyDown={event => {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Enter') { event.preventDefault(); finish(true) }
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); finish(false) }
  }} />
}

export default function StudioNavigation({ projects, activeProject, activeTaskId, currentTitle, outline, open, onToggle, onClose, isCompact, onSelect, onCreateProject, onCreateTaskIn, onAction, newMenu = [], onJump, onTemplates, onCommand, blocked, summary = false }) {
  const [query, setQuery] = useState('')
  const [expanded, setExpanded] = useState(() => new Set([activeProject.id]))
  const [renaming, setRenaming] = useState(null)
  const searchRef = useRef(null)
  const runAction = action => { if (isCompact) onClose(); action() }
  useEffect(() => { setExpanded(current => current.has(activeProject.id) ? current : new Set([...current, activeProject.id])) }, [activeProject.id])
  const searching = Boolean(query.trim())
  const titleOf = (task, project) => (project.id === activeProject.id && task.id === activeTaskId ? currentTitle : task.title) || 'Chưa đặt tên'
  const tree = projects.map(project => {
    const folderMatch = searching && matchesSearchQuery(project.name, query)
    const tasks = project.tasks.filter(task => !searching || folderMatch || matchesSearchQuery(titleOf(task, project), query))
    return { project, tasks, visible: !searching || folderMatch || tasks.length > 0 }
  }).filter(item => item.visible)
  const toggleFolder = id => setExpanded(current => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next })
  const folderMenu = project => [
    { label: 'Tài liệu mới trong thư mục', Icon: FilePlus2, run: () => runAction(() => onCreateTaskIn(project.id)) },
    'separator',
    { label: 'Đổi tên', Icon: Pencil, run: () => setRenaming({ kind: 'project', projectId: project.id }) },
    { label: 'Tạo bản sao', Icon: Copy, run: () => onAction('duplicate-project', project.id) },
    'separator',
    { label: 'Xóa thư mục', Icon: Trash2, danger: true, confirm: `Xóa thư mục “${project.name}” và ${project.tasks.length} tài liệu bên trong? Ứng dụng tự tạo bản sao lưu trước khi xóa.`, confirmLabel: 'Xóa thư mục', run: () => onAction('delete-project', project.id) },
  ]
  const taskMenu = (project, task) => {
    const others = projects.filter(item => item.id !== project.id)
    const lastInFolder = project.tasks.length === 1
    return [
      { label: 'Mở', Icon: FileText, run: () => runAction(() => onSelect(project.id, task.id)) },
      { label: 'Đổi tên', Icon: Pencil, disabled: summary && project.id === activeProject.id, run: () => setRenaming({ kind: 'task', projectId: project.id, taskId: task.id }) },
      { label: 'Tạo bản sao', Icon: Copy, run: () => onAction('duplicate-task', project.id, task.id) },
      { label: 'Chuyển đến thư mục', Icon: FolderInput, disabled: !others.length, items: others.map(target => ({ label: target.name, Icon: Folder, run: () => { onAction('move-task', project.id, task.id, target.id); setExpanded(current => new Set([...current, target.id])) } })) },
      'separator',
      { label: 'Xóa tài liệu', Icon: Trash2, danger: true, confirm: lastInFolder ? `Xóa “${titleOf(task, project)}”? Đây là tài liệu cuối cùng nên thư mục sẽ còn một tài liệu trống. Ứng dụng tự tạo bản sao lưu trước khi xóa.` : `Xóa “${titleOf(task, project)}”? Ứng dụng tự tạo bản sao lưu trước khi xóa.`, confirmLabel: 'Xóa tài liệu', run: () => onAction('delete-task', project.id, task.id) },
    ]
  }
  useEffect(() => {
    if (!isCompact || !open) return
    const previous = document.activeElement
    const nav = document.getElementById('workspace-navigation')
    searchRef.current?.focus()
    const keyboard = event => {
      if (document.querySelector('[role="dialog"], dialog[open], .popover-menu') || document.activeElement?.classList.contains('mono-tree-rename') || event.isComposing) return
      if (event.key === 'Escape') { event.preventDefault(); onClose(); return }
      if (event.key !== 'Tab') return
      const elements = [...nav.querySelectorAll('button, input, select')].filter(item => !item.disabled && item.getClientRects().length)
      const first = elements[0], last = elements.at(-1)
      if (event.shiftKey && (document.activeElement === first || !nav.contains(document.activeElement))) { event.preventDefault(); last?.focus() }
      else if (!event.shiftKey && (document.activeElement === last || !nav.contains(document.activeElement))) { event.preventDefault(); first?.focus() }
    }
    // Capture phase: the drawer's Escape runs (and is consumed) before the editor's document-level Escape handler.
    document.addEventListener('keydown', keyboard, true)
    return () => { document.removeEventListener('keydown', keyboard, true); if (previous?.isConnected) previous.focus() }
  }, [isCompact, open, onClose])
  return <>
    {isCompact && open && <button type="button" className="mono-nav-shade" onClick={onClose} aria-label="Đóng điều hướng" />}
    <aside id="workspace-navigation" className="mono-navigator" aria-label="Điều hướng tài liệu" hidden={!open} inert={blocked}>
      <div className="mono-nav-head">
        <svg className="mono-brand-mark" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M7.2 3.8c3.1 0 5 3.5 5 8.2s-1.9 8.2-5 8.2S2.2 16.7 2.2 12s1.9-8.2 5-8.2Z" />
          <path d="M16.8 3.8c-3.1 0-5 3.5-5 8.2s1.9 8.2 5 8.2 5-3.5 5-8.2-1.9-8.2-5-8.2Z" />
          <path d="m9 8.8 6 6.4m0-6.4-6 6.4" />
        </svg>
        <div className="aurora-brand"><strong>VietLaTeX<span>studio</span></strong><small>Ý tưởng thành bản thảo.</small></div>
        {isCompact && <button type="button" className="btn btn--icon btn--ghost" title="Đóng" aria-label="Thu gọn điều hướng" onClick={onToggle}><X size={16} /></button>}
      </div>
      <label className="mono-search"><Search size={15} /><input ref={searchRef} type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Tìm tài liệu, thư mục…" aria-label="Tìm theo tên tài liệu hoặc thư mục" /><button type="button" className="mono-search-command" title={formatShortcut('Bảng lệnh (Ctrl+K)')} aria-label="Bảng lệnh" onClick={() => runAction(onCommand)}><kbd>{formatShortcut('Ctrl K')}</kbd></button></label>
      <div className="mono-new-row">
        <PopoverMenu className="btn mono-new-button" label="Mới" title="Tạo tài liệu, thư mục hoặc nhập tệp" items={newMenu}><Plus size={16} /><span>Mới</span></PopoverMenu>
        <button type="button" className="btn btn--icon btn--ghost" title="Thư mục mới" aria-label="Thư mục mới" onClick={() => runAction(onCreateProject)}><Folder size={15} /></button>
      </div>
      <div className="mono-doc-section"><div className="mono-section-title"><span>Thư mục</span><span>{projects.length}</span></div>
        <nav className="mono-tree" aria-label="Thư mục và tài liệu">{tree.map(({ project, tasks }) => {
          const isOpen = searching || expanded.has(project.id)
          const isActiveFolder = project.id === activeProject.id
          const FolderIcon = isOpen ? FolderOpen : Folder
          return <div className="mono-tree-folder" key={project.id} data-active={isActiveFolder || undefined}>
            <div className="mono-tree-row mono-tree-folder-row">
              {renaming?.kind === 'project' && renaming.projectId === project.id
                ? <><FolderIcon size={15} /><RenameField value={project.name} label="Tên thư mục" onSave={value => { onAction('rename-project', project.id, undefined, value); setRenaming(null) }} onCancel={() => setRenaming(null)} /></>
                : <button type="button" className="mono-tree-label" aria-expanded={isOpen} title={project.name} onClick={() => toggleFolder(project.id)} onDoubleClick={() => setRenaming({ kind: 'project', projectId: project.id })}>
                  {isOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}<FolderIcon size={15} /><span>{project.name}</span><small>{project.tasks.length}</small>
                </button>}
              <PopoverMenu className="btn btn--icon btn--ghost mono-tree-more" label={`Tùy chọn thư mục ${project.name}`} title="Tùy chọn thư mục" align="end" items={folderMenu(project)}><MoreHorizontal size={15} /></PopoverMenu>
            </div>
            {isOpen && <div className="mono-tree-children" role="group">{tasks.map(task => {
              const current = isActiveFolder && task.id === activeTaskId && !summary
              const name = titleOf(task, project)
              return <div className="mono-tree-row mono-tree-doc-row" key={task.id} data-current={current || undefined}>
                {renaming?.kind === 'task' && renaming.taskId === task.id
                  ? <><FileText size={15} /><RenameField value={task.title} label="Tên tài liệu" onSave={value => { onAction('rename-task', project.id, task.id, value); setRenaming(null) }} onCancel={() => setRenaming(null)} /></>
                  : <button type="button" className="mono-doc-item" aria-current={current ? 'page' : undefined} title={`${name} · sửa lúc ${new Date(task.updatedAt).toLocaleString('vi-VN')}`} onClick={() => { onSelect(project.id, task.id); if (isCompact) onClose() }} onDoubleClick={() => { if (!(summary && isActiveFolder)) setRenaming({ kind: 'task', projectId: project.id, taskId: task.id }) }}><FileText size={15} /><span>{name}</span></button>}
                <PopoverMenu className="btn btn--icon btn--ghost mono-tree-more" label={`Tùy chọn tài liệu ${name}`} title="Tùy chọn tài liệu" align="end" items={taskMenu(project, task)}><MoreHorizontal size={15} /></PopoverMenu>
              </div>
            })}
              {!searching && <button type="button" className="mono-tree-add" onClick={() => runAction(() => onCreateTaskIn(project.id))}><Plus size={13} /><span>Tài liệu mới</span></button>}
            </div>}
          </div>
        })}{!tree.length && <p className="mono-empty-note">Không tìm thấy thư mục hoặc tài liệu phù hợp.</p>}</nav>
      </div>
      <section className="mono-outline-wrap"><div className="mono-section-title"><span>Mục lục</span><span>{outline.length}</span></div><nav aria-label="Mục lục bản thảo" className="mono-outline">{outline.map((heading, index) => <button type="button" key={index} style={{ paddingLeft: 9 + (heading.level - 1) * 11 }} title={heading.label} onClick={() => { onJump(index); if (isCompact) onClose() }}>{heading.label}</button>)}</nav>{!outline.length && <p className="mono-empty-note">Thêm tiêu đề vào bản thảo để điều hướng nhanh giữa các phần.</p>}</section>
      <div className="mono-nav-foot"><button type="button" disabled={summary} onClick={() => runAction(onTemplates)}><BookOpen size={15} />Thư viện mẫu</button></div>

    </aside>
  </>
}
