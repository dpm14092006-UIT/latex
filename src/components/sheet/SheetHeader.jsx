import { ArrowLeft, Clock3, FileDown, MoreHorizontal, PanelLeft, Search, SpellCheck2 } from 'lucide-react'
import PopoverMenu from '../shared/PopoverMenu.jsx'
import { formatShortcut } from '../../services/editing/KeyboardShortcuts.js'
import { useSuggestionCount } from '../../hooks/sheet/useSuggestionCount.js'

/** The seven menus as one list, opened next to the document title. */
export function DocumentMenu({ menus }) {
  return <PopoverMenu testId="sheet-menu" className="sheet-icon" label="Menu tài liệu" title="Mọi lệnh: Tệp, Chỉnh sửa, Xem, Chèn, Định dạng, Công cụ, Trợ giúp" items={menus.map(menu => ({ label: menu.label, items: menu.items, testId: `menu-${menu.id}` }))}><MoreHorizontal size={18} /></PopoverMenu>
}

// The only row above the page: tools on the left, the faces of the document on
// the right. Without the side column it also carries the title and the status.
export default function SheetHeader({ sourceOnly = false, column, readOnly, title, menus, onTitleChange, onHome, onLibrary, libraryOpen, toolbarRef, onCommand, layout, sourceShown, onLayoutChange, onLayer, isCompact, lens, onLens, onExport, exporting, canExport, status }) {
  const suggestions = useSuggestionCount(status.margin, status.openNotes)
  const faces = [
    ...(sourceOnly ? [] : [{ id: 'draft', testId: 'kind-draft', label: 'Viết', on: !sourceShown && layout !== 'preview', tip: 'Bản thảo' }]),
    { id: 'source', testId: 'kind-source', label: 'Mã', on: sourceShown, tip: 'Mã LaTeX' },
    { id: 'print', testId: 'layout-preview', label: 'In', on: layout === 'preview', tip: 'Bản in PDF' },
  ]
  return <header className="sheet-top" data-column={column || undefined}>
    {!column && <div className="sheet-title-row">
      <button type="button" className="sheet-icon" onClick={onHome} aria-label="Về màn hình chính" title="Tất cả tài liệu"><ArrowLeft size={18} /></button>
      <button type="button" className="sheet-icon" onClick={onLibrary} aria-expanded={libraryOpen} aria-controls="workspace-navigation" aria-label="Thư mục và mục lục" title="Thư mục và mục lục"><PanelLeft size={18} /></button>
      <input id="document-title-input" data-testid="doc-title" readOnly={readOnly} maxLength={160} value={title} onChange={onTitleChange} aria-label="Tên tài liệu" title={title} spellCheck={false} />
      <DocumentMenu menus={menus} />
    </div>}
    <div className="sheet-tools"><div className="doc-toolbar-slot" ref={toolbarRef} /></div>
    <div className="sheet-layers">
      {!column && <PopoverMenu className="sheet-status-button" label="Trạng thái tài liệu" title="Bản in, gợi ý, số từ, lịch sử" align="end" items={[
        { label: status.label, Icon: FileDown, run: status.onPdf },
        { label: suggestions ? `${suggestions} gợi ý` : 'Chính tả', Icon: SpellCheck2, testId: 'rail-spell', run: status.onSuggestions },
        { label: sourceOnly ? 'Lịch sử' : `Lịch sử · ${status.words.toLocaleString('vi-VN')} từ`, Icon: Clock3, run: status.onHistory },
        'separator',
        { label: status.theme === 'dark' ? 'Dùng nền sáng' : 'Dùng nền tối', run: status.onToggleTheme },
        { label: 'Cài đặt', run: status.onSettings },
      ]}><span className="status-mark" data-tone={status.tone} /></PopoverMenu>}
      <div className="sheet-faces" role="group" aria-label="Lớp của trang">
        {faces.map(face => <button type="button" key={face.id} data-testid={face.testId} aria-pressed={face.on} title={face.tip} onClick={() => onLayer(face.id)}>{face.label}</button>)}
      </div>
      {!sourceOnly && <button type="button" className="sheet-action" data-testid="lens" aria-pressed={Boolean(lens)} title="Kéo thanh dọc để xem mã LaTeX hoặc bản in ngay trên trang" onClick={onLens}>Soi</button>}
      {!isCompact && <button type="button" className="sheet-action" data-testid="layout-split" aria-pressed={layout === 'split'} title="Đặt bản in cạnh trang đang viết" onClick={() => onLayoutChange(layout === 'split' ? 'write' : 'split')}>Đối chiếu</button>}
      <button type="button" className="sheet-icon" onClick={onCommand} aria-label="Mở tìm lệnh" title={formatShortcut('Tìm lệnh hoặc tài liệu (Ctrl+K)')}><Search size={17} /></button>
      <button type="button" data-testid="export-pdf" className="sheet-primary" onClick={onExport} disabled={exporting || !canExport} title={canExport ? 'Xuất PDF' : 'Kiểm tra nguồn và tài nguyên trước khi xuất PDF'}>{exporting ? 'Đang xuất…' : 'Xuất PDF'}</button>
    </div>
  </header>
}
