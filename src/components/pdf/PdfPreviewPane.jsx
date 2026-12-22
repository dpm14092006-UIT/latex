import { Sigma, ChevronDown, RefreshCw } from 'lucide-react'
import PdfViewer from './PdfViewer.jsx'
import PopoverMenu from '../shared/PopoverMenu.jsx'
import { PDF_MODE_OPTIONS } from '../../services/pdf/PdfCompileScheduler.js'
export default function PdfPreviewPane({
  compileState,
  pdfStale,
  pdfShared = false,
  pdfMode,
  onPdfModeChange,
  compileBlocked,
  onUpdate,
  compileError,
  pdfUrl,
  images = [],
  imageFocusKey,
  imageSyncWarning = '',
  compileLog = '',
  apiRef,
  onPdfPick,
  onLayoutWarning, mark, onDocument, fitted,
}) {
  const statusLabel = compileState === 'compiling' ? 'Đang cập nhật…' : compileState === 'error' ? 'Cần kiểm tra' : compileState === 'blocked' ? 'Chờ xác nhận' : pdfStale ? 'Có thay đổi chưa cập nhật' : compileState === 'ready' ? (pdfShared ? 'Đã nhận qua đồng bộ' : 'Đã khớp bản thảo') : 'Chưa tạo'
  const statusTone = compileState === 'ready' && !pdfStale ? 'ready' : compileState === 'error' ? 'error' : compileState === 'compiling' ? 'busy' : 'idle'
  const loadingTitle = compileState === 'error' ? 'Chưa tạo được PDF' : compileState === 'compiling' ? 'Đang tạo PDF' : 'PDF chưa được tạo'
  const loadingDescription = compileState === 'error'
    ? 'Kiểm tra thông báo lỗi rồi chỉnh sửa tài liệu.'
    : 'Tiếp tục soạn thảo; công thức hiển thị ngay trong bản thảo. Bấm Cập nhật khi cần xem bản in.'
  const currentMode = PDF_MODE_OPTIONS.find(([id]) => id === pdfMode) || PDF_MODE_OPTIONS[0]

  return (
    <section className="relative flex h-full min-h-0 w-full flex-col overflow-hidden" aria-label="Bản PDF xem trước">
      <div className="studio-panel-head pdf-head">
        <div className="studio-panel-title">
          <h2>PDF</h2>
          <span className="studio-panel-status" data-tone={statusTone} role="status">{statusLabel}</span>
        </div>
        <div className="studio-panel-actions">
          <PopoverMenu testId="pdf-mode" className="pdf-mode" label="Cách cập nhật PDF" title={currentMode[2]} align="end" items={PDF_MODE_OPTIONS.map(([id, label, hint]) => ({ testId: `pdf-mode-${id}`, label, hint: id === pdfMode ? '✓' : '', current: id === pdfMode, run: () => onPdfModeChange(id), title: hint }))}>{currentMode[1]}<ChevronDown size={12} /></PopoverMenu>
          <button type="button" data-testid="pdf-update" className="btn btn--icon btn--ghost" aria-label="Cập nhật PDF ngay" title={compileState === 'compiling' ? 'Xếp bản mới nhất' : 'Cập nhật PDF ngay'} onClick={onUpdate} disabled={compileBlocked}><RefreshCw size={15} className={compileState === 'compiling' ? 'animate-spin' : undefined} /></button>
        </div>
      </div>
      {compileLog && <details className="studio-compile-log"><summary>{compileLog.startsWith('Kiểm tra bố cục PDF') ? compileLog.split('\n')[0] : 'Nhật ký biên dịch'}</summary>{compileLog.startsWith('Kiểm tra bố cục PDF') ? <ul>{compileLog.split('\n').slice(1).map((text, index) => {
        const line = Number(/ · dòng LaTeX (\d+) · /u.exec(text)?.[1])
        return <li key={index}>{line && onLayoutWarning ? <button type="button" disabled={pdfStale} title={pdfStale ? 'Cập nhật PDF để mở đúng dòng' : 'Mở mã LaTeX tại dòng này'} onClick={() => onLayoutWarning(line)}>{text}</button> : text}</li>
      })}</ul> : <pre>{compileLog}</pre>}</details>}

      {compileError && <div className="studio-alert max-h-28 overflow-auto" role="alert"><code>{compileError}</code></div>}
      {imageSyncWarning && <div className="studio-alert" role="alert">{imageSyncWarning}</div>}
      <div className="min-h-0 flex-1 overflow-hidden">
        {pdfUrl ? (
          <PdfViewer src={pdfUrl} imageCount={images.length} imageFocusKey={imageFocusKey} imageSyncWarning={imageSyncWarning} apiRef={apiRef} onPdfPick={onPdfPick} mark={mark} onDocument={onDocument} fitted={fitted} />
        ) : (
          <div className="studio-empty studio-pdf-canvas">
            <div className="studio-empty-mark"><Sigma size={24} /></div>
            <strong>{loadingTitle}</strong>
            <span>{loadingDescription}</span>
            <button type="button" className="btn btn--solid" onClick={onUpdate} disabled={compileBlocked || compileState === 'compiling'}>{compileState === 'compiling' ? 'Đang tạo bản in…' : 'Tạo bản xem trước'}</button>
          </div>
        )}
      </div>
    </section>
  )
}
