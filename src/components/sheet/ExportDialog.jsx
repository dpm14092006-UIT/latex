import { useState } from 'react'
import Dialog from '../shared/Dialog.jsx'

const PAPERS = [['a4paper', 'A4'], ['letterpaper', 'Letter'], ['a5paper', 'A5']]

export default function ExportDialog({ paper, onPaper, readOnly, fromSource, issue, suggestions, canExport, onExport, onClose }) {
  const [withSource, setWithSource] = useState(false)
  return <Dialog title="Xuất PDF" width={440} onClose={onClose} foot={<>
    <button type="button" className="sheet-outline" onClick={onClose}>Hủy</button>
    <button type="button" className="sheet-primary" data-testid="export-confirm" disabled={!canExport} onClick={() => { onClose(); onExport(withSource) }}>Xuất PDF</button>
  </>}>
    {fromSource ? <p className="studio-dialog-note">Khổ giấy, lề và cỡ chữ theo mã LaTeX của tài liệu này.</p> : <div className="dialog-row"><span>Khổ giấy</span><div className="sheet-segment" role="group" aria-label="Khổ giấy">{PAPERS.map(([id, label]) => <button type="button" key={id} disabled={readOnly} aria-pressed={paper === id} onClick={() => onPaper(id)}>{label}</button>)}</div></div>}
    <label className="studio-checkbox"><input type="checkbox" checked={withSource} onChange={event => setWithSource(event.target.checked)} />Kèm mã LaTeX và ảnh (.zip)</label>
    {issue && <p className="dialog-error" role="alert">{issue}</p>}
    {suggestions > 0 && <p className="studio-dialog-note">Còn {suggestions} gợi ý chính tả và ghi chú. Vẫn xuất được.</p>}
  </Dialog>
}
