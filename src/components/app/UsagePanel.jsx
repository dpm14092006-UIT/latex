import { useState } from 'react'
import ToggleChoice from '../shared/ToggleChoice.jsx'
import { readUsage, resetUsage, usageReport, usageText } from '../../services/usage/UsageMeter.js'

const formatDate = time => new Date(time).toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' })

export default function UsagePanel() {
  const [usage, setUsage] = useState(() => readUsage())
  const [view, setView] = useState('used')
  const [confirming, setConfirming] = useState(false)
  const [message, setMessage] = useState('')
  const report = usageReport(usage)
  const rows = report[view]
  const copy = () => navigator.clipboard.writeText(usageText(usage)).then(() => setMessage('Đã sao chép số liệu.'), () => setMessage('Không sao chép được.'))
  const reset = () => {
    try { resetUsage(); setMessage('Đã đếm lại từ đầu.') } catch { setMessage('Không xóa được số liệu.') }
    setUsage(readUsage())
    setConfirming(false)
  }
  return <section aria-label="Mức sử dụng tính năng">
    <p>{usage.since ? `Đếm từ ${formatDate(usage.since)}: đã dùng ${report.used.length} trên ${report.used.length + report.unused.length} tính năng.` : 'Chưa có số liệu. Ứng dụng đếm khi bạn bấm nút, chọn menu hoặc dùng phím tắt.'} Chỉ lưu tên tính năng, số lần và ngày dùng gần nhất trên máy này; không ghi nội dung tài liệu và không gửi đi đâu.</p>
    <div className="toggle-choice-row"><span>Danh sách</span><ToggleChoice label="Danh sách tính năng" value={view} options={[['used', 'Đã dùng'], ['unused', 'Chưa dùng']]} onChange={setView} /></div>
    <div className="studio-manager-actions">
      <button type="button" onClick={copy}>Sao chép số liệu</button>
      {confirming
        ? <><button type="button" onClick={reset}>Xóa và đếm lại</button><button type="button" onClick={() => setConfirming(false)}>Hủy</button></>
        : <button type="button" disabled={!report.used.length} onClick={() => setConfirming(true)}>Đếm lại từ đầu</button>}
    </div>
    {message && <p role="status">{message}</p>}
    {rows.map(row => <div className="studio-manager-row" key={row.id}><span>{row.label} <small>· {row.group}</small></span>{row.count > 0 && <span>{row.count.toLocaleString('vi-VN')} lần · {formatDate(row.last)}</span>}</div>)}
    {!rows.length && <p>{view === 'used' ? 'Chưa dùng tính năng nào.' : 'Bạn đã dùng mọi tính năng trong danh mục.'}</p>}
  </section>
}
