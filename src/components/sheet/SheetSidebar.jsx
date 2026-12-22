import { useMemo } from 'react'
import { ArrowLeft, ChevronDown, FileText, FolderTree, Layers, Settings2 } from 'lucide-react'
import PopoverMenu from '../shared/PopoverMenu.jsx'
import { ThemeToggle } from '../shared/ToggleChoice.jsx'
import PdfPageCanvas from '../pdf/PdfPageCanvas.jsx'
import { DocumentMenu } from './SheetHeader.jsx'
import { headingNumbers } from '../../editor/HeadingNumbers.js'
import { useSuggestionCount } from '../../hooks/sheet/useSuggestionCount.js'
import { cvGroups, isCvProject } from '../../services/workspace/CvWorkspace.js'

const THUMB = 64
const ignore = () => {}

// The side column reads like a title page: name of the document, its contents,
// then what the printed copy looks like and what is left to check.
export default function SheetSidebar({ readOnly, title, onTitleChange, saved, savedAt, menus, onHome, onLibrary, project, activeTaskId, summary, onSelect, onSummary, pdf, stale, page, onOpenPage, outline, ieee, document, selected, onJump, status }) {
  const suggestions = useSuggestionCount(status.margin, status.openNotes)
  const current = useMemo(() => (document?.content || []).slice(0, selected + 1).filter(node => node.type === 'heading').length - 1, [document, selected])
  const numbers = useMemo(() => headingNumbers(outline.map(({ level, label }) => ({ level, text: label })), ieee), [outline, ieee])
  const siblings = [
    ...project.tasks.map(task => ({ label: (task.id === activeTaskId ? title : task.title) || 'Chưa đặt tên', Icon: FileText, current: task.id === activeTaskId && !summary, run: () => onSelect(project.id, task.id) })),
    ...(project.tasks.length > 1 ? ['separator', { label: 'Bản tổng hợp', testId: 'open-summary', Icon: Layers, current: summary, run: onSummary }] : []),
    'separator', { label: 'Mọi thư mục', Icon: FolderTree, run: onLibrary },
  ]
  const isCv = isCvProject(project)
  const shown = pdf ? Math.max(1, Math.min(pdf.numPages, page)) : 0
  return <aside className="sheet-side" aria-label="Bản đồ tài liệu">
    <div className="side-top">
      <button type="button" className="side-home" onClick={onHome} aria-label="Về màn hình chính" title={isCv ? 'Tất cả CV' : 'Tất cả tài liệu'}><ArrowLeft size={16} />{isCv ? 'CV' : 'Tài liệu'}</button>
      <DocumentMenu menus={menus} />
    </div>
    {!isCv && <PopoverMenu className="side-folder" label={`Tài liệu trong thư mục ${project.name}`} title="Chuyển tài liệu trong thư mục" items={siblings}><span>{project.name}</span><ChevronDown size={13} /></PopoverMenu>}
    <textarea id="document-title-input" data-testid="doc-title" rows={1} readOnly={readOnly} maxLength={160} value={title} onChange={onTitleChange} onKeyDown={event => { if (event.key === 'Enter') event.preventDefault() }} aria-label="Tên tài liệu" placeholder="Chưa đặt tên" spellCheck={false} />
    <span className="side-saved" role="status" title={saved && savedAt ? `Lưu trên máy lúc ${savedAt.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}` : 'Ứng dụng tự lưu khi bạn gõ'}>{saved ? 'Đã lưu trên máy' : 'Đang lưu…'}</span>
    {isCv ? <nav className="side-outline" aria-label="Các bản CV">
      {cvGroups([project]).flatMap(({ master, versions }) => [master, ...versions]).map(task => <button type="button" key={task.id} aria-current={task.id === activeTaskId ? 'true' : undefined} data-level={task.cvBase ? 2 : 1} title={task.cvBase ? 'Bản theo vị trí' : 'CV gốc'} onClick={() => onSelect(project.id, task.id)}>{task.cvBase && <i />}<span>{(task.id === activeTaskId ? title : task.title) || 'Chưa đặt tên'}</span></button>)}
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
        {pdf && <small>{stale ? 'Chưa cập nhật' : `Trang ${shown} trên ${pdf.numPages}`}</small>}
      </div>
    </div>
    <div className="side-foot">
      <button type="button" data-testid="rail-spell" onClick={status.onSuggestions} title="Mở danh sách chính tả và ghi chú">{suggestions ? `${suggestions.toLocaleString('vi-VN')} gợi ý` : 'Chính tả'}</button>
      <button type="button" onClick={status.onHistory}>Lịch sử</button>
      {status.onSync && <button type="button" aria-label="Mở trạng thái đồng bộ" onClick={status.onSync}>{status.syncLabel}</button>}
    </div>
    <div className="side-settings">
      <button type="button" onClick={status.onSettings}><Settings2 size={15} />Cài đặt</button>
      <ThemeToggle className="sheet-icon" theme={status.theme} onToggle={status.onToggleTheme} />
    </div>
  </aside>
}
