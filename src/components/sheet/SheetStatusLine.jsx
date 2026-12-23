// The printed page of the selected block, and a way to see it there.
export default function SheetStatusLine({ sourceOnly = false, map, status, draft, onPrint, slotRef }) {
  return <footer className="sheet-line" aria-label="Vị trí trong tài liệu">
    {draft && map.mark && <button type="button" onClick={onPrint} title="Xem khối này trên bản in">PDF trang <b>{map.mark.page}</b></button>}
    <span className="line-end">{!sourceOnly && `${status.words.toLocaleString('vi-VN')} từ`}</span>
    <div className="line-slot" ref={slotRef} />
  </footer>
}
