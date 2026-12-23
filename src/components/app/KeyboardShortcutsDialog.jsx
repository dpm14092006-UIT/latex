import { useEffect, useRef, useState } from 'react'
import { Search, X } from 'lucide-react'
import { formatShortcut, KEYBOARD_SHORTCUTS, shortcutKeys } from '../../services/editing/KeyboardShortcuts.js'
import { matchesSearchQuery } from '../../services/editing/TextSearch.js'

export default function KeyboardShortcutsDialog({ onClose }) {
  const dialogRef = useRef(null)
  const [query, setQuery] = useState('')
  const matches = KEYBOARD_SHORTCUTS.filter(item => matchesSearchQuery(`${item.label} ${item.group} ${shortcutKeys(item.id).map(key => formatShortcut(key)).join(' ')}`, query))
  const groups = [...new Set(matches.map(item => item.group))]
  useEffect(() => {
    const dialog = dialogRef.current
    const previous = document.activeElement
    dialog.showModal()
    // showModal() puts the caret on the close button, the first control.
    dialog.querySelector('input').focus()
    return () => { dialog.close(); if (previous?.isConnected) previous.focus() }
  }, [])
  return <dialog ref={dialogRef} className="mono-command studio-shortcuts" aria-labelledby="shortcuts-title"
    onCancel={event => { event.preventDefault(); onClose() }}
    onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); if (!event.nativeEvent.isComposing) onClose() } }}>
    <header className="studio-dialog-head"><h2 id="shortcuts-title">Phím tắt</h2><button type="button" className="modal-close" onClick={onClose} aria-label="Đóng bảng phím tắt"><X size={18} /></button></header>
    <label className="mono-command-search"><Search size={16} /><input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Tìm thao tác hoặc tổ hợp phím" aria-label="Tìm phím tắt" /></label>
    <div className="studio-shortcuts-body">
      {groups.map(group => <section key={group} aria-label={group}><h3>{group}</h3><dl>{matches.filter(item => item.group === group).map(item => <div key={item.id}><dt>{item.label}</dt><dd>{shortcutKeys(item.id).map((key, index) => <span key={key}>{index > 0 && 'hoặc'}<kbd>{formatShortcut(key)}</kbd></span>)}</dd></div>)}</dl></section>)}
      {!matches.length && <p role="status">Không tìm thấy phím tắt phù hợp.</p>}
    </div>
    <footer className="studio-dialog-note">Phím soạn thảo dùng được khi con trỏ ở trong bản thảo. Ở mặt Mã, trình sửa mã có phím riêng.</footer>
  </dialog>
}
