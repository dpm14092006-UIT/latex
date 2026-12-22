import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowRight, Check, ChevronDown, FilePlus2, FileText, Folder, MoreHorizontal, Pencil, Plus, RefreshCw, Settings2 } from 'lucide-react'
import HomeSelection from './HomeSelection.jsx'
import HomeStreams from '../shared/HomeStreams.jsx'
import PopoverMenu from '../shared/PopoverMenu.jsx'
import { ThemeToggle } from '../shared/ToggleChoice.jsx'
import { matchesSearchQuery } from '../../services/editing/TextSearch.js'

const COVER_LENGTH = 2600

const formatTime = value => {
  if (!Number.isFinite(value)) return ''
  const date = new Date(value)
  const time = date.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })
  return date.toDateString() === new Date().toDateString() ? `${time} hôm nay` : date.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' })
}

const plainText = node => node.type === 'text' ? node.text || '' : node.type === 'inlineMath' ? '𝑥' : (node.content || []).map(plainText).join(node.type === 'tableRow' ? '  ' : '')

// The cover is the first page itself, set very small.
function coverBlocks(document) {
  const blocks = []
  let length = 0
  for (const node of document?.content || []) {
    if (length > COVER_LENGTH) break
    if (node.type === 'table') { blocks.push({ kind: 'rows', rows: Math.min(5, node.content?.length || 1) }); length += 160; continue }
    if (['blockMath', 'imageBlock'].includes(node.type)) { blocks.push({ kind: node.type === 'blockMath' ? 'formula' : 'figure' }); length += 120; continue }
    const text = plainText(node).trim().slice(0, 900)
    if (!text) continue
    blocks.push({ kind: node.type === 'heading' ? 'heading' : 'text', text })
    length += Math.max(60, text.length)
  }
  return blocks
}

function Cover({ row, current, onOpen, menu, picking, picked, onPick }) {
  const { project, task } = row
  const title = task.title || 'Chưa đặt tên'
  const blocks = useMemo(() => coverBlocks(task.document), [task.document])
  return <article className="cover" data-current={current || undefined} data-picked={picked || undefined}>
    <button type="button" className="cover-open" aria-label={title} title={`${title} · ${project.name}`} aria-pressed={picking ? picked : undefined} onClick={event => { if (picking || event.ctrlKey || event.metaKey || event.shiftKey) onPick(event.shiftKey); else onOpen(project.id, task.id) }}>
      {picking && <span className="cover-check" aria-hidden="true">{picked && <Check size={14} />}</span>}
      <span className="cover-page" aria-hidden="true"><strong>{title}</strong>{blocks.map((block, index) => <span key={index} data-kind={block.kind}>{block.text}{block.rows && Array.from({ length: block.rows }, (_, row) => <i key={row} />)}</span>)}</span>
    </button>
    <div className="cover-caption"><div><strong title={title}>{title}</strong><small>{current ? 'Đang mở' : formatTime(task.updatedAt)}</small></div>
      {!picking && <PopoverMenu className="sheet-icon" label={`Thao tác với ${title}`} title="Thao tác" align="end" items={menu}><MoreHorizontal size={16} /></PopoverMenu>}</div>
  </article>
}

// Start screen: name a new document, or pick one from the shelf.
export default function SheetHome({ onStream, projects, activeProjectId, activeTaskId, templates, newMenu, onOpen, onCreate, onNewFolder, onAction, onBulk, onOpenSettings, onOpenSync, onClose, theme, onToggleTheme }) {
  const [name, setName] = useState('')
  const [template, setTemplate] = useState('')
  const [folder, setFolder] = useState('')
  const [query, setQuery] = useState('')
  const [renaming, setRenaming] = useState(null)
  const [picked, setPicked] = useState(null)
  const lastPicked = useRef(null)
  const nameRef = useRef(null)
  useEffect(() => { nameRef.current?.focus() }, [])
  useEffect(() => {
    const keyboard = event => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || document.querySelector('.popover-menu, .modal-backdrop, dialog[open]')) return
      event.preventDefault()
      if (picked) setPicked(null); else onClose()
    }
    document.addEventListener('keydown', keyboard)
    return () => document.removeEventListener('keydown', keyboard)
  }, [onClose, picked])
  const active = projects.find(project => project.id === folder)
  const rows = useMemo(() => projects.filter(project => !active || project === active)
    .flatMap(project => project.tasks.map(task => ({ project, task })))
    .filter(({ project, task }) => matchesSearchQuery(`${task.title} ${project.name}`, query))
    .sort((a, b) => (b.task.updatedAt || 0) - (a.task.updatedAt || 0)), [projects, active, query])
  const chosen = picked ? rows.filter(row => picked.has(row.task.id)) : []
  // Shift picks everything between the previous document and this one.
  const pick = (index, range) => {
    const next = new Set(picked), id = rows[index].task.id
    const from = range ? rows.findIndex(row => row.task.id === lastPicked.current) : -1
    if (from >= 0) rows.slice(Math.min(from, index), Math.max(from, index) + 1).forEach(row => next.add(row.task.id))
    else if (!next.delete(id)) next.add(id)
    lastPicked.current = id
    setRenaming(null)
    setPicked(next)
  }
  const total = projects.reduce((sum, project) => sum + project.tasks.length, 0)
  const create = event => {
    event.preventDefault()
    if (!name.trim()) { nameRef.current?.focus(); return }
    onCreate(name, template, active?.id)
  }
  const menuOf = ({ project, task }) => {
    const others = projects.filter(item => item.id !== project.id)
    return [
      { label: 'Mở', Icon: FileText, run: () => onOpen(project.id, task.id) },
      { label: 'Đổi tên', Icon: Pencil, run: () => setRenaming({ action: 'rename-task', projectId: project.id, taskId: task.id, value: task.title }) },
      { label: 'Tạo bản sao', Icon: FilePlus2, run: () => onAction('duplicate-task', project.id, task.id) },
      { label: 'Chuyển đến thư mục', Icon: Folder, disabled: !others.length, items: others.map(target => ({ label: target.name, Icon: Folder, run: () => onAction('move-task', project.id, task.id, target.id) })) },
      'separator',
      { label: 'Xóa tài liệu', danger: true, confirm: `Xóa “${task.title || 'Chưa đặt tên'}”? Ứng dụng tự tạo bản sao lưu trước khi xóa.`, confirmLabel: 'Xóa tài liệu', run: () => onAction('delete-task', project.id, task.id) },
    ]
  }
  const folderMenu = active && [
    { label: 'Đổi tên thư mục', Icon: Pencil, run: () => setRenaming({ action: 'rename-project', projectId: active.id, value: active.name }) },
    { label: 'Tạo bản sao thư mục', Icon: FilePlus2, run: () => onAction('duplicate-project', active.id) },
    'separator',
    { label: 'Xóa thư mục', danger: true, confirm: `Xóa thư mục “${active.name}” và ${active.tasks.length} tài liệu bên trong? Ứng dụng tự tạo bản sao lưu trước khi xóa.`, confirmLabel: 'Xóa thư mục', run: () => { setFolder(''); onAction('delete-project', active.id) } },
  ]
  return <div className="sheet-home" role="region" aria-label="Màn hình chính">
    <aside className="sheet-side">
      <strong className="sheet-brand">VietLaTeX</strong>
      <HomeStreams stream="documents" onChange={onStream} />
      <button type="button" className="side-back" onClick={onClose} title="Quay lại tài liệu đang mở (Esc)">Về tài liệu đang mở<ArrowRight size={15} /></button>
      <nav className="side-outline" aria-label="Thư mục">
        <button type="button" aria-current={!active ? 'true' : undefined} onClick={() => setFolder('')}>Tất cả <small>{total}</small></button>
        {projects.map(project => <button type="button" key={project.id} aria-current={project === active ? 'true' : undefined} onClick={() => setFolder(project.id)}>{project.name} <small>{project.tasks.length}</small></button>)}
        <button type="button" className="side-add" onClick={onNewFolder}><Plus size={14} />Thư mục mới</button>
      </nav>
      <div className="side-settings">
        <button type="button" onClick={onOpenSettings}><Settings2 size={15} />Cài đặt</button>
        {onOpenSync && <button type="button" className="sheet-icon" onClick={onOpenSync} title="Đồng bộ với thiết bị khác" aria-label="Đồng bộ"><RefreshCw size={16} /></button>}
        <ThemeToggle className="sheet-icon" theme={theme} onToggle={onToggleTheme} />
      </div>
    </aside>
    <div className="home-main">
      <form className="home-create" onSubmit={create}>
        <div className="home-name"><input ref={nameRef} value={name} maxLength={160} onChange={event => setName(event.target.value)} aria-label="Tên tài liệu mới" placeholder="Tên tài liệu mới" autoComplete="off" spellCheck={false} /><button type="submit" className="sheet-primary">Bắt đầu viết</button></div>
        <div className="home-starters" role="group" aria-label="Mẫu">
          <button type="button" aria-pressed={!template} onClick={() => setTemplate('')}>Trang trống</button>
          {templates.map(item => <button type="button" key={item.id} aria-pressed={template === item.id} title={item.description} onClick={() => setTemplate(item.id)}>{item.name}</button>)}
          <PopoverMenu className="home-import" label="Mới" title="Nhập tệp hoặc tạo thư mục" items={newMenu}>Nhập tệp<ChevronDown size={14} /></PopoverMenu>
        </div>
      </form>
      <section aria-label="Tài liệu">
        {picked ? <HomeSelection chosen={chosen} total={rows.length} projects={projects} onAll={all => setPicked(new Set(all ? rows.map(row => row.task.id) : []))} onBulk={onBulk} onClose={() => setPicked(null)} /> : <div className="home-filter">
          <h1>{active ? active.name : 'Tất cả tài liệu'}</h1>
          {folderMenu && <PopoverMenu className="sheet-icon" label={`Tùy chọn thư mục ${active.name}`} title="Tùy chọn thư mục" items={folderMenu}><MoreHorizontal size={16} /></PopoverMenu>}
          <input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Tìm theo tên" aria-label="Tìm tài liệu hoặc thư mục" />
          {rows.length > 1 && <button type="button" className="sheet-action" data-testid="home-select" title="Chọn nhiều tài liệu để xóa, chuyển thư mục hoặc tạo bản sao (Ctrl + bấm vào bìa)" onClick={() => { lastPicked.current = null; setRenaming(null); setPicked(new Set()) }}>Chọn nhiều</button>}
        </div>}
        {renaming && <form className="home-rename" onSubmit={event => { event.preventDefault(); if (renaming.value.trim()) { onAction(renaming.action, renaming.projectId, renaming.taskId, renaming.value.trim()); setRenaming(null) } }}>
          <input autoFocus maxLength={160} aria-label="Tên mới" value={renaming.value} onChange={event => setRenaming({ ...renaming, value: event.target.value })} onKeyDown={event => { if (event.key === 'Escape' && !event.nativeEvent.isComposing) { event.preventDefault(); event.stopPropagation(); setRenaming(null) } }} />
          <button type="submit" className="sheet-primary">Lưu tên</button><button type="button" className="sheet-outline" onClick={() => setRenaming(null)}>Hủy</button>
        </form>}
        {rows.length ? <div className="home-shelf">{rows.map((row, index) => <Cover key={row.task.id} row={row} picking={Boolean(picked)} picked={Boolean(picked?.has(row.task.id))} onPick={range => pick(index, range)} current={row.project.id === activeProjectId && row.task.id === activeTaskId} onOpen={onOpen} menu={menuOf(row)} />)}</div>
          : <p>{query.trim() ? `Không có tài liệu khớp “${query.trim()}”.` : 'Thư mục này chưa có tài liệu.'}</p>}
      </section>
    </div>
  </div>
}
