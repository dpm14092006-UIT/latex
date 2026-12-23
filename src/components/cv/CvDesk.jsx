import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowRight, FileCode2, MoreHorizontal, Plus, Settings2 } from 'lucide-react'
import '../../styles/cv.css'
import HomeStreams from '../shared/HomeStreams.jsx'
import PopoverMenu from '../shared/PopoverMenu.jsx'
import { MAX_LATEX_SOURCE_BYTES } from '../../services/document/DocumentLimits.js'
import { cvSections, visibleCvSource } from '../../services/latex/CvSections.js'
import { importLatexProject } from '../../services/workspace/ArchiveService.js'
import { cvGroups } from '../../services/workspace/CvWorkspace.js'
import { diffLines } from '../../services/workspace/VersionDiff.js'

const nameOf = task => task.title || 'Chưa đặt tên'
const formatTime = value => new Date(value).toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', year: 'numeric' })

// A pasted CV survives leaving this screen; only Hủy or creating the CV clears it.
const EMPTY_CV = { name: '', latex: '', assets: [] }
let unfinishedCv = EMPTY_CV

function NewCv({ onCreate, onCancel }) {
  const [draft, setDraft] = useState(unfinishedCv)
  const { name, latex, assets } = draft
  const [error, setError] = useState('')
  const change = next => setDraft(current => { unfinishedCv = { ...current, ...next }; return unfinishedCv })
  const fileRef = useRef(null)
  const readFile = async file => {
    setError('')
    try {
      const value = /\.zip$/iu.test(file.name) ? await importLatexProject(file)
        : { latex: (await file.text()).replace(/^\uFEFF/u, ''), assets: [], title: file.name.replace(/\.tex$/iu, '') }
      change({ latex: value.latex, assets: value.assets, name: unfinishedCv.name || value.title })
    } catch (reason) { setError(reason.message || 'Không mở được tệp.') }
  }
  const submit = event => {
    event.preventDefault()
    if (!latex.includes('\\begin{document}')) return setError('Code CV cần đủ từ \\documentclass đến \\end{document}.')
    if (new TextEncoder().encode(latex).length > MAX_LATEX_SOURCE_BYTES) return setError('Code LaTeX vượt quá giới hạn 800 KB.')
    unfinishedCv = EMPTY_CV
    onCreate({ title: name.trim() || 'CV gốc', latex, assets })
  }
  return <form className="cv-panel" aria-label="Thêm CV gốc" onSubmit={submit}>
    <label>Tên CV<input autoFocus maxLength={160} value={name} onChange={event => change({ name: event.target.value })} placeholder="Ví dụ: CV tiếng Anh" /></label>
    <label>Code LaTeX<textarea rows={10} spellCheck={false} value={latex} onChange={event => { change({ latex: event.target.value }); setError('') }} placeholder="Dán code CV của bạn vào đây" /></label>
    {assets.length > 0 && <p>Kèm {assets.length} tệp: {assets.map(asset => asset.filename).join(', ')}</p>}
    {error && <p role="alert">{error}</p>}
    <input ref={fileRef} type="file" hidden accept=".tex,.zip" aria-label="Tệp CV" onChange={event => { const file = event.target.files[0]; event.target.value = ''; if (file) void readFile(file) }} />
    <div className="cv-actions">
      <button type="submit" className="sheet-primary">Tạo CV gốc</button>
      <button type="button" className="sheet-outline" onClick={() => fileRef.current.click()}><FileCode2 size={14} />Mở tệp .tex hoặc .zip</button>
      <button type="button" className="sheet-action" onClick={() => { unfinishedCv = EMPTY_CV; onCancel() }}>Hủy</button>
    </div>
  </form>
}

// Name and visible sections of a new version, or the sections of an existing one.
function VersionForm({ task, isNew, onSave, onCancel }) {
  const sections = useMemo(() => cvSections(task.sourceDraft), [task.sourceDraft])
  const [name, setName] = useState('')
  const [hidden, setHidden] = useState(() => new Set(sections.flatMap((section, index) => section.hidden ? [index] : [])))
  const toggle = index => setHidden(current => { const next = new Set(current); if (!next.delete(index)) next.add(index); return next })
  return <form className="cv-panel" aria-label={isNew ? 'Tạo bản theo vị trí' : 'Chọn mục hiện'} onSubmit={event => { event.preventDefault(); if (!isNew || name.trim()) onSave([...hidden], name.trim()) }}>
    {isNew && <label>Tên bản<input autoFocus maxLength={160} value={name} onChange={event => setName(event.target.value)} placeholder="Ví dụ: Công ty A, Backend" /></label>}
    {sections.length > 0 ? <fieldset><legend>Mục hiện trong bản này</legend>
      {sections.map((section, index) => <label className="cv-check" key={index}><input type="checkbox" checked={!hidden.has(index)} onChange={() => toggle(index)} />{section.title}</label>)}
    </fieldset> : <p>Không tìm thấy lệnh \section trong code nên chưa chọn mục được. Bạn vẫn sửa code của bản này như bình thường.</p>}
    <div className="cv-actions"><button type="submit" className="sheet-primary" disabled={isNew && !name.trim()}>{isNew ? 'Tạo bản' : 'Lưu'}</button><button type="button" className="sheet-action" onClick={onCancel}>Hủy</button></div>
  </form>
}

function Compare({ master, version, onClose }) {
  const changes = useMemo(() => diffLines(visibleCvSource(master.sourceDraft), visibleCvSource(version.sourceDraft)).filter(row => row.type !== 'same' && row.text.trim()), [master, version])
  return <section className="cv-panel" aria-label={`So ${nameOf(version)} với CV gốc`}>
    {changes.length ? <ul className="cv-diff">{changes.map((row, index) => <li key={index} data-type={row.type}><b>{row.type === 'add' ? 'Thêm' : 'Bỏ'}</b><code>{row.text}</code></li>)}</ul> : <p>Bản này đang giống CV gốc.</p>}
    <div className="cv-actions"><button type="button" className="sheet-outline" onClick={onClose}>Đóng so sánh</button></div>
  </section>
}

function Rename({ task, onSave, onCancel }) {
  const [name, setName] = useState(task.title)
  return <form className="cv-panel" aria-label="Đổi tên CV" onSubmit={event => { event.preventDefault(); if (name.trim()) onSave(name.trim()) }}>
    <label>Tên mới<input autoFocus maxLength={160} value={name} onChange={event => setName(event.target.value)} /></label>
    <div className="cv-actions"><button type="submit" className="sheet-primary">Lưu tên</button><button type="button" className="sheet-action" onClick={onCancel}>Hủy</button></div>
  </form>
}

/** The CV shelf: every master CV with the versions made from it. */
export default function CvDesk({ projects, activeTaskId, onOpen, onCreate, onCreateVersion, onSections, onAction, onStream, onClose, onOpenSettings, notices }) {
  const groups = useMemo(() => cvGroups(projects), [projects])
  const [panel, setPanel] = useState(null)
  const close = () => setPanel(null)
  useEffect(() => {
    const keyboard = event => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || document.querySelector('.popover-menu, .modal-backdrop, dialog[open]')) return
      event.preventDefault()
      if (panel) setPanel(null); else onClose()
    }
    document.addEventListener('keydown', keyboard)
    return () => document.removeEventListener('keydown', keyboard)
  }, [panel, onClose])
  const menuOf = (project, task, versions) => [
    { label: 'Mở', run: () => onOpen(project.id, task.id) },
    { label: 'Đổi tên', run: () => setPanel({ kind: 'rename', id: task.id }) },
    ...(task.cvBase ? [
      { label: 'Chọn mục hiện hoặc ẩn', run: () => setPanel({ kind: 'sections', id: task.id }) },
      { label: 'So với CV gốc', run: () => setPanel({ kind: 'compare', id: task.id }) },
    ] : []),
    { label: 'Tạo bản sao', run: () => onAction('duplicate-task', project.id, task.id) },
    'separator',
    { label: 'Xóa CV', danger: true, confirmLabel: 'Xóa CV', run: () => { close(); onAction('delete-task', project.id, task.id) },
      confirm: `Xóa “${nameOf(task)}”?${versions?.length ? ` ${versions.length} bản tách từ CV này được giữ lại thành các CV riêng.` : ''} Ứng dụng tự tạo bản sao lưu trước khi xóa.` },
  ]
  const panelOf = (project, task, master) => {
    if (panel?.id !== task.id) return null
    if (panel.kind === 'rename') return <Rename task={task} onCancel={close} onSave={name => { onAction('rename-task', project.id, task.id, name); close() }} />
    if (panel.kind === 'compare') return <Compare master={master} version={task} onClose={close} />
    if (panel.kind === 'sections') return <VersionForm key={task.sourceDraft} task={task} onCancel={close} onSave={hidden => { onSections(project.id, task.id, hidden); close() }} />
    return <VersionForm task={task} isNew onCancel={close} onSave={(hidden, name) => onCreateVersion(project.id, task.id, name, hidden)} />
  }
  const row = (project, task, master, versions) => {
    const hidden = cvSections(task.sourceDraft).filter(section => section.hidden).map(section => section.title)
    return <li key={task.id} data-current={task.id === activeTaskId || undefined} data-master={!task.cvBase || undefined}>
      <div className="cv-row">
        <button type="button" className="cv-open" onClick={() => onOpen(project.id, task.id)}>
          <strong>{nameOf(task)}</strong>
          <small>{[task.cvBase ? hidden.length ? `Ẩn: ${hidden.join(', ')}` : 'Đủ mục' : `CV gốc, ${versions.length} bản theo vị trí`, task.id === activeTaskId ? 'đang mở' : `sửa ${formatTime(task.updatedAt)}`].join(' · ')}</small>
        </button>
        {!task.cvBase && <button type="button" className="sheet-outline" onClick={() => setPanel({ kind: 'version', id: task.id })}><Plus size={14} />Tạo bản theo vị trí</button>}
        <PopoverMenu className="sheet-icon" label={`Thao tác với ${nameOf(task)}`} title="Thao tác" align="end" items={menuOf(project, task, versions)}><MoreHorizontal size={16} /></PopoverMenu>
      </div>
      {panelOf(project, task, master)}
    </li>
  }
  const adding = panel?.kind === 'new' || !groups.length
  return <div className="sheet-home cv-desk" role="region" aria-label="Quản lý CV">
    <aside className="sheet-side">
      <strong className="sheet-brand">VietLaTeX</strong>
      <HomeStreams stream="cv" onChange={onStream} />
      <button type="button" className="side-back" onClick={onClose} title="Quay lại tài liệu đang mở (Esc)">Về tài liệu đang mở<ArrowRight size={15} /></button>
      <nav className="side-outline" aria-label="CV gốc">
        {groups.map(({ master, versions }) => <button type="button" key={master.id} title={nameOf(master)} onClick={() => document.getElementById(`cv-${master.id}`)?.scrollIntoView({ block: 'start', behavior: 'smooth' })}><span>{nameOf(master)}</span> <small>{versions.length + 1}</small></button>)}
      </nav>
      <div className="side-settings"><button type="button" onClick={onOpenSettings}><Settings2 size={15} />Cài đặt</button></div>
    </aside>
    <div className="home-main">
      {notices}
      <div className="cv-head"><h1>CV</h1>{!adding && <button type="button" className="sheet-primary" onClick={() => setPanel({ kind: 'new' })}><Plus size={14} />Thêm CV gốc</button>}</div>
      {adding && <NewCv onCreate={onCreate} onCancel={groups.length ? close : () => onStream('documents')} />}
      {groups.map(({ project, master, versions }) => <ul className="cv-list" key={master.id} id={`cv-${master.id}`} aria-label={nameOf(master)}>
        {row(project, master, master, versions)}
        {versions.map(version => row(project, version, master))}
      </ul>)}
    </div>
  </div>
}
