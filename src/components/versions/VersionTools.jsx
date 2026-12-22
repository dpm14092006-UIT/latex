import { useRef, useState } from 'react'
import { MAX_VERSION_LABEL, versionLabel } from '../../services/workspace/VersionLabels.js'

export function VersionName({ label, onSave }) {
  const [value, setValue] = useState(label)
  const [message, setMessage] = useState('')
  const save = next => {
    try {
      const name = versionLabel(next)
      onSave(name)
      setValue(name)
      setMessage(name ? 'Đã lưu tên trên máy này.' : 'Đã xóa tên bản lưu.')
    } catch { setMessage('Không lưu được tên. Hãy kiểm tra dung lượng lưu trữ trên máy.') }
  }
  return <div className="version-name">
    <input aria-label="Tên bản lưu" placeholder="Đặt tên bản lưu…" value={value} maxLength={MAX_VERSION_LABEL}
      onChange={event => { setValue(event.target.value); setMessage('') }}
      onKeyDown={event => {
        if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
        event.preventDefault()
        if (versionLabel(value)) save(value)
      }} />
    <button type="button" disabled={!versionLabel(value) || versionLabel(value) === label} onClick={() => save(value)}>Lưu tên</button>
    {label && <button type="button" onClick={() => save('')}>Xóa tên</button>}
    {message && <small role="status">{message}</small>}
  </div>
}

// Only render a second copy of long text when explicitly requested. The
// source is the chosen backup, never the target or the clipped diff preview.
export function VersionExcerpt({ text, diff, source }) {
  const [open, setOpen] = useState(false)
  const [removed, setRemoved] = useState(false)
  const [message, setMessage] = useState('')
  const field = useRef(null)
  const copy = async () => {
    const node = field.current
    const { selectionStart, selectionEnd } = node
    if (selectionStart === selectionEnd) {
      node.focus()
      setMessage('Hãy chọn phần cần sao chép trong ô văn bản.')
      return
    }
    try {
      await navigator.clipboard.writeText(node.value.slice(selectionStart, selectionEnd))
      setMessage('Đã sao chép phần đã chọn. Dán vào nơi bạn muốn khôi phục.')
    } catch {
      node.focus()
      setMessage('Không truy cập được bộ nhớ tạm. Nhấn Ctrl+C hoặc ⌘C để sao chép.')
    }
  }
  return <details className="version-excerpt" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>Sao chép một phần từ bản lưu</summary>
    {open && <>
      <p>{source ? 'Mã LaTeX đã lưu.' : 'Văn bản thuần, công thức ở dạng LaTeX.'} Chọn nội dung bên dưới để sao chép. Bản thảo đang mở vẫn giữ nguyên.</p>
      {diff && !diff.truncated && diff.some(row => row.type === 'del') && <label>
        <input type="checkbox" checked={removed} onChange={event => { setRemoved(event.target.checked); setMessage('') }} />
        Chỉ hiện các dòng màu đỏ của bản lưu
      </label>}
      <textarea key={String(removed)} ref={field} rows={6} readOnly aria-label="Nội dung bản lưu để sao chép"
        value={removed ? diff.filter(row => row.type === 'del').map(row => row.text).join('\n') : text}
        onSelect={() => setMessage('')} />
      <button type="button" onClick={copy}>Sao chép phần đã chọn</button>
      {message && <p role="status">{message}</p>}
    </>}
  </details>
}
