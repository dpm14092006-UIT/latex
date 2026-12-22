import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowRight, Clock, FilePlus2, FileText, Folder, FolderPlus, MoreHorizontal, Plus, RefreshCw, Search, Settings2 } from 'lucide-react'
import HomeStreams from '../shared/HomeStreams.jsx'
import PopoverMenu from '../shared/PopoverMenu.jsx'
import { ThemeToggle } from '../shared/ToggleChoice.jsx'

const formatTime = value => {
  if (!Number.isFinite(value)) return ''
  const date = new Date(value)
  const today = new Date()
  if (date.toDateString() === today.toDateString()) return date.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })
  return date.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' })
}

// Start screen: pick a template, browse folders and open any document.
// The editor stays mounted underneath; this only chooses what to open.
export default function HomeScreen({ onStream, projects, activeProjectId, activeTaskId, templates = [], newMenu = [], onOpen, onNewFromTemplate, onNewFolder, onNewIn, onAction, onOpenSettings, onOpenSync, onClose, theme, onToggleTheme }) {
  const [filter, setFilter] = useState('recent')
  const [query, setQuery] = useState('')
  const searchRef = useRef(null)
  useEffect(() => { searchRef.current?.focus() }, [])
  useEffect(() => {
    const keyboard = event => {
      if (event.key !== 'Escape' || event.defaultPrevented || document.querySelector('.popover-menu, .modal-backdrop')) return
      event.preventDefault()
      onClose()
    }
    document.addEventListener('keydown', keyboard)
    return () => document.removeEventListener('keydown', keyboard)
  }, [onClose])

  const rows = useMemo(() => {
    const all = projects.flatMap(project => project.tasks.map(task => ({ project, task })))
    const needle = query.trim().toLocaleLowerCase('vi')
    let list = filter === 'recent' || filter === 'all' ? all : all.filter(row => row.project.id === filter)
    if (needle) list = all.filter(({ project, task }) => `${task.title} ${project.name}`.toLocaleLowerCase('vi').includes(needle))
    list = [...list].sort((a, b) => (b.task.updatedAt || 0) - (a.task.updatedAt || 0))
    return filter === 'recent' && !needle ? list.slice(0, 12) : list
  }, [projects, filter, query])

  const folder = projects.find(project => project.id === filter)
  const heading = query.trim() ? `Kết quả cho “${query.trim()}”` : filter === 'recent' ? 'Gần đây' : filter === 'all' ? 'Tất cả tài liệu' : folder?.name || 'Tài liệu'
  const otherFolders = projectId => projects.filter(project => project.id !== projectId)
  const run = (action, projectId, taskId, name) => onAction(action, projectId, taskId, name)

  const docMenu = ({ project, task }) => [
    { label: 'Mở', Icon: FileText, run: () => onOpen(project.id, task.id) },
    { label: 'Tạo bản sao', Icon: FilePlus2, run: () => run('duplicate-task', project.id, task.id) },
    { label: 'Chuyển đến thư mục', Icon: Folder, disabled: !otherFolders(project.id).length, items: otherFolders(project.id).map(target => ({ label: target.name, Icon: Folder, run: () => run('move-task', project.id, task.id, target.id) })) },
    'separator',
    { label: 'Xóa tài liệu', danger: true, confirm: `Xóa “${task.title || 'Chưa đặt tên'}”? Ứng dụng tự tạo bản sao lưu trước khi xóa.`, confirmLabel: 'Xóa tài liệu', run: () => run('delete-task', project.id, task.id) },
  ]

  return <div className="home-screen" role="region" aria-label="Màn hình chính">
    <header className="home-top">
      <HomeStreams stream="documents" onChange={onStream} />
      <label className="home-search"><Search size={16} aria-hidden="true" /><input ref={searchRef} type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Tìm tài liệu hoặc thư mục" aria-label="Tìm tài liệu hoặc thư mục" /></label>
      {onOpenSync && <button type="button" className="home-icon" onClick={onOpenSync} title="Đồng bộ với thiết bị khác" aria-label="Đồng bộ"><RefreshCw size={17} /></button>}
      {onToggleTheme && <ThemeToggle className="home-icon" theme={theme} onToggle={onToggleTheme} />}
      <button type="button" className="home-icon" onClick={onOpenSettings} title="Cài đặt" aria-label="Cài đặt"><Settings2 size={17} /></button>
      <button type="button" className="home-back" onClick={onClose} title="Quay lại tài liệu đang mở (Esc)">Về tài liệu đang mở<ArrowRight size={15} /></button>
    </header>

    <section className="home-templates" aria-label="Bắt đầu tài liệu mới">
      <h2>Bắt đầu tài liệu mới</h2>
      <div className="home-template-row">
        <button type="button" className="home-template" onClick={() => onNewFromTemplate('')}>
          <span className="home-template-page home-template-blank"><Plus size={28} /></span>
          <strong>Tài liệu trống</strong><small>Một cột, có Abstract</small>
        </button>
        {templates.map(template => <button type="button" key={template.id} className="home-template" onClick={() => onNewFromTemplate(template.id)} title={template.description}>
          <span className="home-template-page" aria-hidden="true"><i /><i /><i /><i /><i /></span>
          <strong>{template.name}</strong><small>{template.description || 'Mẫu của bạn'}</small>
        </button>)}
      </div>
    </section>

    <div className="home-body">
      <nav className="home-nav" aria-label="Thư mục">
        <PopoverMenu className="home-new" label="Mới" title="Tạo tài liệu, thư mục hoặc nhập tệp" items={newMenu}><Plus size={16} />Mới</PopoverMenu>
        <button type="button" aria-pressed={filter === 'recent'} onClick={() => { setQuery(''); setFilter('recent') }}><Clock size={15} />Gần đây</button>
        <button type="button" aria-pressed={filter === 'all'} onClick={() => { setQuery(''); setFilter('all') }}><FileText size={15} />Tất cả tài liệu</button>
        <div className="home-nav-label"><span>THƯ MỤC</span><button type="button" onClick={onNewFolder} title="Thư mục mới" aria-label="Thư mục mới"><FolderPlus size={14} /></button></div>
        {projects.map(project => <button type="button" key={project.id} aria-pressed={filter === project.id} onClick={() => { setQuery(''); setFilter(project.id) }}><Folder size={15} /><span>{project.name}</span><small>{project.tasks.length}</small></button>)}
      </nav>

      <section className="home-list" aria-label={heading}>
        <div className="home-list-head">
          <h2>{heading}</h2>
          {folder && <button type="button" className="home-add" onClick={() => onNewIn(folder.id)}><FilePlus2 size={15} />Tài liệu mới trong thư mục</button>}
        </div>
        {rows.length ? <table>
          <thead><tr><th scope="col">Tên</th><th scope="col">Thư mục</th><th scope="col">Sửa lần cuối</th><th scope="col"><span className="sr-only">Thao tác</span></th></tr></thead>
          <tbody>{rows.map(row => {
            const current = row.project.id === activeProjectId && row.task.id === activeTaskId
            return <tr key={`${row.project.id}-${row.task.id}`} data-current={current || undefined}>
              <td><button type="button" className="home-open" onClick={() => onOpen(row.project.id, row.task.id)}><FileText size={16} aria-hidden="true" /><span>{row.task.title || 'Chưa đặt tên'}</span>{current && <small>Đang mở</small>}</button></td>
              <td><span className="home-folder"><Folder size={13} aria-hidden="true" />{row.project.name}</span></td>
              <td>{formatTime(row.task.updatedAt)}</td>
              <td><PopoverMenu className="home-more" label={`Thao tác với ${row.task.title || 'tài liệu'}`} title="Thao tác" items={docMenu(row)}><MoreHorizontal size={16} /></PopoverMenu></td>
            </tr>
          })}</tbody>
        </table> : <p className="home-empty">{query.trim() ? 'Không tìm thấy tài liệu phù hợp.' : 'Thư mục này chưa có tài liệu.'}</p>}
      </section>
    </div>
  </div>
}
