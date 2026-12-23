import { useMemo } from 'react'
import { ArrowLeft, ChevronDown, FileText, Layers, PanelLeft, Settings2 } from 'lucide-react'
import PopoverMenu from '../shared/PopoverMenu.jsx'
import PdfPageCanvas from '../pdf/PdfPageCanvas.jsx'
import { DocumentMenu } from './SheetHeader.jsx'
import { headingNumbers } from '../../editor/HeadingNumbers.js'
import { useSpellingCount } from '../../hooks/sheet/useSpellingCount.js'
import { cvGroups, isCvProject } from '../../services/workspace/CvWorkspace.js'

const THUMB = 64
const ignore = () => {}
const versionsOf = project => cvGroups([project]).flatMap(({ master, versions }) => [master, ...versions])

// The documents beside the open one, for the folder menu and for the header when there is no side column.
export function folderItems({ project, activeTaskId, title, summary, onSelect, onSummary }) {
  const tasks = isCvProject(project) ? versionsOf(project) : project.tasks
  return [
    ...tasks.map(task => ({ label: (task.id === activeTaskId ? title : task.title) || 'Chưa đặt tên', Icon: FileText, current: task.id === activeTaskId && !summary, run: () => onSelect(project.id, task.id) })),
    ...(!isCvProject(project) && tasks.length > 1 ? ['separator', { label: 'Bản tổng hợp', testId: 'open-summary', Icon: Layers, current: summary, run: onSummary }] : []),
  ]
}

export function mapItems({ outline, ieee, onJump, ...folder }) {
  const numbers = headingNumbers(outline.map(({ level, label }) => ({ level, text: label })), ieee)
  const headings = outline.map((heading, index) => ({ label: `${'\u2003'.repeat(heading.level - 1)}${numbers[index]} ${heading.label}`, run: () => onJump(index) }))
  return [...headings, ...(headings.length ? ['separator'] : []), ...folderItems(folder)]
}

// The side column reads like a title page: name of the document, its contents,
// then what the printed copy looks like and what is left to check.
export default function SheetSidebar({ readOnly, title, onTitleChange, saved, savedAt, menus, onHome, onHide, project, activeTaskId, summary, onSelect, onSummary, pdf, stale, page, onOpenPage, outline, ieee, document, selected, onJump, status }) {
  const spelling = useSpellingCount(status.margin)
  const current = useMemo(() => (document?.content || []).slice(0, selected + 1).filter(node => node.type === 'heading').length - 1, [document, selected])
  const numbers = useMemo(() => headingNumbers(outline.map(({ level, label }) => ({ level, text: label })), ieee), [outline, ieee])
  const siblings = folderItems({ project, activeTaskId, title, summary, onSelect, onSummary })
  const isCv = isCvProject(project)
  const shown = pdf ? Math.max(1, Math.min(pdf.numPages, page)) : 0
  return <aside className="sheet-side" aria-label="Bản đồ tài liệu">
    <div className="side-top">
      <button type="button" className="side-home" onClick={onHome} aria-label="Về màn hình chính" title={isCv ? 'Tất cả CV' : 'Tất cả tài liệu'}><ArrowLeft size={16} />{isCv ? 'CV' : 'Tài liệu'}</button>
      <span>
        <button type="button" className="sheet-icon sheet-fold" data-testid="side-hide" onClick={onHide} aria-label="Ẩn cột bên" title="Ẩn cột bên"><PanelLeft size={17} /></button>
        <DocumentMenu menus={menus} />
      </span>
    </div>
    {!isCv && <PopoverMenu className="side-folder" label={`Tài liệu trong thư mục ${project.name}`} title="Chuyển tài liệu trong thư mục" items={siblings}><span>{project.name}</span><ChevronDown size={13} /></PopoverMenu>}
    <textarea id="document-title-input" data-testid="doc-title" rows={1} readOnly={readOnly} maxLength={160} value={title} onChange={onTitleChange} onKeyDown={event => { if (event.key === 'Enter') event.preventDefault() }} aria-label="Tên tài liệu" placeholder="Chưa đặt tên" spellCheck={false} />
    <span className="side-saved" role="status" title={saved && savedAt ? `Lưu trên máy lúc ${savedAt.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}` : 'Ứng dụng tự lưu khi bạn gõ'}>{saved ? 'Đã lưu trên máy' : 'Đang lưu…'}</span>
    {isCv ? <nav className="side-outline" aria-label="Các bản CV">
      {versionsOf(project).map(task => <button type="button" key={task.id} aria-current={task.id === activeTaskId ? 'true' : undefined} data-level={task.cvBase ? 2 : 1} title={task.cvBase ? 'Bản theo vị trí' : 'CV gốc'} onClick={() => onSelect(project.id, task.id)}>{task.cvBase && <i />}<span>{(task.id === activeTaskId ? title : task.title) || 'Chưa đặt tên'}</span></button>)}
    </nav> : <nav className="side-outline" aria-label="Mục lục bản thảo">
      {outline.map((heading, index) => <button type="button" key={index} aria-current={index === current ? 'true' : undefined} data-level={heading.level} title={heading.label} onClick={() => onJump(index)}><i>{numbers[index]}</i><span>{heading.label}</span></button>)}
      {!outline.length && <p>Mục lục hiện ở đây khi bạn thêm tiêu đề.</p>}
    </nav>}
    <div className="side-print">
      {pdf && <button type="button" className="side-page" onClick={() => onOpenPage(shown)} title="Mở bản in" aria-label={`Mở bản in, trang ${shown}`}>
        <PdfPageCanvas pdf={pdf} pageNumber={shown} width={THUMB + 40} zoom={1} shouldRender onRendered={ignore} onError={ignore} />
      </button>}
      <div>
        <button type="button" className="status-pdf" data-tone={status.tone} onClick={status.onPdf} title={status.tip}><span className="status-mark" data-tone={status.tone} /><span role="status">{status.label}</span></button>
        {pdf && !stale && <small>Trang {shown} trên {pdf.numPages}</small>}
      </div>
    </div>
    <div className="side-foot">
      <button type="button" data-testid="rail-spell" onClick={status.onSpelling} title="Mở danh sách chính tả">{spelling ? `${spelling.toLocaleString('vi-VN')} lỗi chính tả` : 'Chính tả'}</button>
      {status.openNotes > 0 && <button type="button" onClick={status.onNotes} title="Mở ghi chú và việc cần làm">{status.openNotes.toLocaleString('vi-VN')} ghi chú</button>}
      <button type="button" onClick={status.onHistory}>Lịch sử</button>
    </div>
    <div className="side-settings">
      <button type="button" onClick={status.onSettings}><Settings2 size={15} />Cài đặt</button>
    </div>
  </aside>
}
