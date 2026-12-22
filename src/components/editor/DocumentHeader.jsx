import { Check, ChevronLeft, Columns2, FileDown, Folder, PanelLeft, PanelRight, RefreshCw, Search } from 'lucide-react'
import PopoverMenu from '../shared/PopoverMenu.jsx'
import { ThemeToggle } from '../shared/ToggleChoice.jsx'
import { formatShortcut } from '../../services/editing/KeyboardShortcuts.js'

const layouts = [
  { id: 'write', label: 'Chỉ soạn', tip: 'Chỉ hiện bản thảo', Icon: PanelLeft },
  { id: 'split', label: 'Chia đôi', tip: 'Bản thảo bên trái, PDF bên phải', Icon: Columns2 },
  { id: 'preview', label: 'Chỉ PDF', tip: 'Chỉ hiện bản in PDF', Icon: PanelRight },
]

// Document title bar: back to the start screen, title, folder, save state,
// the seven menus, command search and the layout switch.
export default function DocumentHeader({ readOnly = false, title, projectName, menus = [], savedAt = null, onTitleChange, saved, exporting, canExport, onExport, layout, onLayoutChange, onHome, onToggleNav, navOpen, onCommand, onOpenSync, isCompact, theme, onToggleTheme }) {
  return <header className="studio-header mono-topbar doc-header">
    <button type="button" className="doc-home" onClick={onHome} aria-label="Về màn hình chính" title="Về danh sách tài liệu"><ChevronLeft size={20} /></button>
    <div className="doc-meta">
      <div className="doc-title-row">
        <input id="document-title-input" data-testid="doc-title" className="doc-title" readOnly={readOnly} maxLength={160} value={title} onChange={onTitleChange} aria-label="Tên tài liệu" spellCheck={false} />
        <button type="button" className="doc-folder" onClick={onToggleNav} aria-expanded={navOpen} aria-controls="workspace-navigation" title={`${navOpen ? 'Ẩn' : 'Hiện'} bảng thư mục và mục lục`}><Folder size={13} aria-hidden="true" /><span>{projectName}</span></button>
        <span className="studio-save doc-save" role="status" data-saving={!saved} title={saved && savedAt ? `Mọi thay đổi đã được lưu trên máy lúc ${savedAt.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}` : 'Ứng dụng tự lưu khi bạn gõ'}>{saved ? <><Check size={12} />Đã lưu</> : 'Đang lưu…'}</span>
      </div>
      <nav className="doc-menubar" aria-label="Menu">
        {menus.map(menu => <PopoverMenu key={menu.id} testId={`menu-${menu.id}`} className="doc-menu" label={menu.label} title={menu.label} items={menu.items}>{menu.label}</PopoverMenu>)}
        <button type="button" className="doc-command" onClick={onCommand} title="Tìm lệnh hoặc tài liệu"><Search size={13} aria-hidden="true" /><span>Tìm lệnh, tài liệu…</span><kbd>{formatShortcut('Ctrl K')}</kbd></button>
      </nav>
    </div>
    <div className="doc-actions">
      <div className="doc-layouts" role="group" aria-label="Bố cục">
        {layouts.filter(item => !isCompact || item.id !== 'split').map(({ id, label, tip, Icon }) => <button type="button" key={id} data-testid={`layout-${id}`} onClick={() => onLayoutChange(id)} aria-pressed={layout === id} title={tip}><Icon size={14} aria-hidden="true" /><span>{label}</span></button>)}
      </div>
      {onToggleTheme && <ThemeToggle className="doc-theme" theme={theme} onToggle={onToggleTheme} />}
      {onOpenSync && <button type="button" className="btn doc-sync" title="Đồng bộ thư mục với thiết bị khác" onClick={onOpenSync}><RefreshCw size={15} /><span>Đồng bộ</span></button>}
      <button type="button" data-testid="export-pdf" className="btn btn--solid studio-export" onClick={onExport} disabled={exporting || !canExport} title={canExport ? 'Cập nhật nội dung mới nhất rồi lưu PDF' : 'Kiểm tra nguồn và tài nguyên trước khi xuất PDF'} aria-label="Xuất PDF"><FileDown size={15} /><span>{exporting ? 'Đang chuẩn bị…' : 'Xuất PDF'}</span></button>
    </div>
  </header>
}
