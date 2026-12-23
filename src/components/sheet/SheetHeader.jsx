import { ArrowLeft, Clock3, FileDown, MessageSquare, MoreHorizontal, ListTree, PanelLeft, Search, SpellCheck2 } from 'lucide-react'
import PopoverMenu from '../shared/PopoverMenu.jsx'
import { formatShortcut } from '../../services/editing/KeyboardShortcuts.js'
import { useSpellingCount } from '../../hooks/sheet/useSpellingCount.js'

/** The seven menus as one list, opened next to the document title. */
export function DocumentMenu({ menus }) {
  return <PopoverMenu testId="sheet-menu" className="sheet-icon" label="Menu tài liệu" title="Mọi lệnh: Tệp, Chỉnh sửa, Xem, Chèn, Định dạng, Công cụ, Trợ giúp" items={menus.map(menu => ({ label: menu.label, items: menu.items, testId: `menu-${menu.id}` }))}><MoreHorizontal size={18} /></PopoverMenu>
}

// The only row above the page: tools on the left, the faces of the document on
// the right. Without the side column it also carries the title and the status.
export default function SheetHeader({ sourceOnly = false, column, readOnly, title, menus, onTitleChange, onHome, onShowSide, mapItems, toolbarRef, onCommand, layout, sourceShown, onLayoutChange, onLayer, isCompact, onExport, exporting, canExport, status }) {
  const spelling = useSpellingCount(status.margin)
  const faces = [
    ...(sourceOnly ? [] : [{ id: 'draft', testId: 'kind-draft', label: 'Viết', on: !sourceShown && layout !== 'preview', tip: 'Bản thảo' }]),
    { id: 'source', testId: 'kind-source', label: 'Mã', on: sourceShown, tip: 'Mã LaTeX' },
    { id: 'print', testId: 'layout-preview', label: 'PDF', on: layout === 'preview', tip: 'Bản in PDF' },
  ]
  return <header className="sheet-top" data-column={column || undefined}>
    {!column && <div className="sheet-title-row">
      {onShowSide && <button type="button" className="sheet-icon sheet-fold" data-testid="side-show" onClick={onShowSide} aria-label="Hiện cột bên" title="Hiện cột bên"><PanelLeft size={17} /></button>}
      <button type="button" className="sheet-icon" onClick={onHome} aria-label="Về màn hình chính" title="Tất cả tài liệu"><ArrowLeft size={18} /></button>
      <PopoverMenu testId="document-map" className="sheet-icon" label="Mục lục và tài liệu" title="Mục lục và tài liệu" items={mapItems}><ListTree size={18} /></PopoverMenu>
      <input id="document-title-input" data-testid="doc-title" readOnly={readOnly} maxLength={160} value={title} onChange={onTitleChange} aria-label="Tên tài liệu" title={title} spellCheck={false} />
      <DocumentMenu menus={menus} />
    </div>}
    <div className="sheet-tools"><div className="doc-toolbar-slot" ref={toolbarRef} /></div>
    <div className="sheet-layers">
      {!column && <PopoverMenu className="sheet-status-button" label="Trạng thái tài liệu" title="Bản in, chính tả, ghi chú, số từ, lịch sử" align="end" items={[
        { label: status.label, Icon: FileDown, run: status.onPdf },
        { label: spelling ? `${spelling} lỗi chính tả` : 'Chính tả', Icon: SpellCheck2, testId: 'rail-spell', run: status.onSpelling },
        ...(status.openNotes ? [{ label: `${status.openNotes} ghi chú`, Icon: MessageSquare, run: status.onNotes }] : []),
        { label: sourceOnly ? 'Lịch sử' : `Lịch sử · ${status.words.toLocaleString('vi-VN')} từ`, Icon: Clock3, run: status.onHistory },
        'separator',
        { label: 'Cài đặt', run: status.onSettings },
      ]}><span className="status-mark" data-tone={status.tone} /></PopoverMenu>}
      <div className="sheet-faces" role="group" aria-label="Lớp của trang">
        {faces.map(face => <button type="button" key={face.id} data-testid={face.testId} aria-pressed={face.on} title={face.tip} onClick={() => onLayer(face.id)}>{face.label}</button>)}
      </div>
      {!isCompact && <button type="button" className="sheet-action" data-testid="layout-split" aria-pressed={layout === 'split'} title="Đặt bản in cạnh trang đang viết" onClick={() => onLayoutChange(layout === 'split' ? 'write' : 'split')}>Đối chiếu</button>}
      <button type="button" className="sheet-icon" onClick={onCommand} aria-label="Mở tìm lệnh" title={formatShortcut('Tìm lệnh hoặc tài liệu (Ctrl+K)')}><Search size={17} /></button>
      <button type="button" data-testid="export-pdf" className="sheet-primary" onClick={onExport} disabled={exporting || !canExport} title={canExport ? 'Xuất PDF' : 'Kiểm tra nguồn và tài nguyên trước khi xuất PDF'}>{exporting ? 'Đang xuất…' : 'Xuất PDF'}</button>
    </div>
  </header>
}
