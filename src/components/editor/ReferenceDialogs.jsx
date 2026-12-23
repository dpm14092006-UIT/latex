import { useState } from 'react'
import Dialog from '../shared/Dialog.jsx'
import { formatShortcut } from '../../services/editing/KeyboardShortcuts.js'
import { foldSearchText } from '../../services/editing/TextSearch.js'
import { renderFormula } from '../../services/math/FormulaHtml.js'

const KINDS = [['heading', 'Mục'], ['equation', 'Công thức'], ['figure', 'Hình'], ['table', 'Bảng']]
const KIND_NAMES = Object.fromEntries(KINDS)
const SHOWN = 150

function CrossReferenceDialog({ editing, findTargets, onPick, onShow, onRemove, onClose }) {
  const [targets] = useState(findTargets)
  const [kind, setKind] = useState('all'), [query, setQuery] = useState('')
  const kinds = KINDS.filter(([id]) => targets.some(target => target.kind === id))
  const needle = foldSearchText(query.trim())
  const found = targets.filter(target => (kind === 'all' || target.kind === kind)
    && (!needle || foldSearchText(`${KIND_NAMES[target.kind]} ${target.number} ${target.name} ${target.label}`).includes(needle)))
  const current = editing && targets.find(target => target.label === editing.target)
  return <Dialog title={editing ? 'Sửa tham chiếu' : 'Tham chiếu chéo'} width={600} onClose={onClose}
    tabs={kinds.length > 1 ? [['all', 'Tất cả'], ...kinds] : undefined} tab={kind} onTab={setKind}
    foot={editing && <>
      <button type="button" className="sheet-action foot-start" onClick={onRemove}>Xóa tham chiếu</button>
      {current && !current.from && <button type="button" className="sheet-outline" onClick={() => onShow(current)}>Đến chỗ được nhắc</button>}
    </>}>
    {targets.length > 0 && <input type="search" className="field" aria-label="Tìm mục, công thức, hình, bảng" placeholder="Tìm theo tên hoặc số" value={query} onChange={event => setQuery(event.target.value)}
      onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing && found.length) { event.preventDefault(); onPick(found[0]) } }} />}
    {editing && !current && <p className="dialog-error">Không tìm thấy nhãn {editing.target}. Chọn lại nơi cần nhắc tới.</p>}
    {!found.length && <p className="cite-empty">{targets.length ? 'Không có kết quả.' : 'Bản thảo chưa có tiêu đề, công thức, hình hay bảng.'}</p>}
    {found.length > 0 && <ul className="dialog-list">
      {found.slice(0, SHOWN).map((target, index) => <li key={`${target.pos ?? target.from}-${index}`} className={target === current ? 'is-current' : undefined}>
        <button type="button" className="dialog-pick reference-pick" onClick={() => onPick(target)}>
          <span className="reference-pick-number">{target.number || (target.from || target.kind === 'heading' ? '' : '??')}</span>
          {target.kind === 'equation'
            ? <span className="dialog-formula" dangerouslySetInnerHTML={{ __html: renderFormula(target.name, false) }} />
            : <span className="reference-pick-name">{target.name || 'Chưa có tên'}</span>}
          <small>{target.from ? `Ở “${target.from}”` : target.number ? KIND_NAMES[target.kind] : `${KIND_NAMES[target.kind]} chưa có số`}</small>
        </button>
      </li>)}
    </ul>}
    {found.length > SHOWN && <p className="studio-dialog-note">Còn {found.length - SHOWN} chỗ khác. Gõ để lọc.</p>}
  </Dialog>
}

function FootnoteDialog({ editing, onSaveNote, onRemove, onClose }) {
  const [text, setText] = useState(editing?.text || '')
  const ready = text.trim()
  const save = () => { if (ready) onSaveNote(ready) }
  return <Dialog title="Chú thích chân trang" width={560} onClose={onClose} foot={<>
    {editing && <button type="button" className="sheet-action foot-start" onClick={onRemove}>Xóa chú thích</button>}
    <button type="button" className="sheet-primary" disabled={!ready} title={formatShortcut('Ctrl+Enter')} onClick={save}>{editing ? 'Lưu chú thích' : 'Chèn chú thích'}</button>
  </>}>
    <textarea className="field reference-note" aria-label="Nội dung chú thích" rows={5} maxLength={5000} placeholder="Nội dung in ở cuối trang" value={text} onChange={event => setText(event.target.value)}
      onKeyDown={event => { if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.nativeEvent.isComposing) { event.preventDefault(); save() } }} />
  </Dialog>
}

export default function ReferenceDialogs({ type, ...props }) {
  return type === 'footnote' ? <FootnoteDialog {...props} /> : <CrossReferenceDialog {...props} />
}
