import { X } from 'lucide-react'

/** The frame of every dialog: a title, optional tabs, a body that scrolls and a foot that stays in view. */
export default function Dialog({ title, width = 640, busy = false, tabs, tab, onTab, foot, bottomInset = 0, className = '', onClose, children }) {
  return <div className="modal-backdrop studio-backdrop" style={bottomInset ? { bottom: bottomInset } : undefined} onMouseDown={event => { if (event.target === event.currentTarget && !busy) onClose() }}>
    <section className={`studio-dialog ${className}`.trim()} style={{ maxWidth: width }} role="dialog" aria-modal="true" aria-labelledby="dialog-title" aria-busy={busy}>
      <header className="studio-dialog-head">
        <h2 id="dialog-title">{title}</h2>
        <button type="button" className="modal-close" onClick={onClose} disabled={busy} aria-label="Đóng"><X size={18} /></button>
      </header>
      {tabs && <div className="dialog-tabs" role="tablist" aria-label={title}>
        {tabs.map(([id, label]) => <button type="button" role="tab" key={id} aria-selected={tab === id} onClick={() => onTab(id)}>{label}</button>)}
      </div>}
      <div className="studio-dialog-body">{children}</div>
      {foot && <footer className="studio-dialog-foot">{foot}</footer>}
    </section>
  </div>
}
