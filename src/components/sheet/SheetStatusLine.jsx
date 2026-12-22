// Where the selected block is in each layer. Both coordinates open the lens there.
export default function SheetStatusLine({ sourceOnly = false, map, total, status, draft, onCode, onPrint, slotRef }) {
  const line = map.blockLines?.[map.selected]
  return <footer className="sheet-line" aria-label="Vị trí trong tài liệu">
    {draft && <>
      <span>Khối <b>{Math.min(total, map.selected + 1)}</b>/{total}</span>
      <button type="button" disabled={!line} onClick={onCode} title={line ? 'Soi mã LaTeX của khối này' : 'Khối này không có dòng LaTeX riêng'}>LaTeX dòng <b>{line || '–'}</b></button>
      <button type="button" onClick={map.mark ? onPrint : status.onPdf} title={map.mark ? 'Soi khối này trên bản in' : status.tip}>PDF {map.mark ? <>trang <b>{map.mark.page}</b></> : 'chưa khớp'}</button>
    </>}
    <span className="line-end">{!sourceOnly && `${status.words.toLocaleString('vi-VN')} từ`}</span>
    {status.formulas > 0 && <span className="line-extra">{status.formulas} công thức</span>}
    <div className="line-slot" ref={slotRef} />
  </footer>
}
