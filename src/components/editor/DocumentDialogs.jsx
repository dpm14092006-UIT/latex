import { Check, Trash2, X } from 'lucide-react'
import { useLayoutEffect, useState } from 'react'
import { recognizeFormula } from '../../services/math/FormulaRecognition.js'
import AbstractSettings from './AbstractSettings.jsx'
import Dialog from '../shared/Dialog.jsx'
import FormulaImage from '../math/FormulaImage.jsx'
import { renderFormula } from '../../services/math/FormulaHtml.js'
import { formatShortcut } from '../../services/editing/KeyboardShortcuts.js'

export function WorkspaceDialog({ type, value, onChange, onClose, onCancel, onSave, frame, onFrameChange, templates = [], folderName = '' }) {
  if (!type) return null
  const isProject = type === 'project'
  const label = isProject ? 'Tên thư mục' : 'Tên tài liệu'
  const setFrame = settings => onFrameChange({ ...frame, settings: { ...frame.settings, ...settings } })
  return <Dialog title={isProject ? 'Thư mục mới' : 'Tài liệu mới'} width={560} onClose={onClose} foot={<>
    <button type="button" className="sheet-outline" onClick={onCancel}>Hủy</button>
    <button type="button" className="sheet-primary" disabled={!value.trim()} onClick={onSave}>{isProject ? 'Tạo thư mục' : 'Tạo tài liệu'}</button>
  </>}>
    <input className="dialog-name" aria-label={label} autoFocus maxLength={160} value={value} onChange={event => onChange(event.target.value)} onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing && value.trim()) onSave() }} placeholder={label} />
    <p className="studio-dialog-note">{isProject ? 'Thư mục gom các tài liệu liên quan, ví dụ các chương của luận văn. Có thể ghép chúng thành một bản tổng hợp.' : `Nằm trong thư mục “${folderName}”. Chuyển sang thư mục khác lúc nào cũng được.`}</p>
    {frame && <>
      <label className="dialog-row"><span>Mẫu</span><select aria-label="Mẫu khung tài liệu" className="field" value={frame.templateId} onChange={event => onFrameChange({ ...frame, templateId: event.target.value })}><option value="">Bài viết mặc định, một cột</option>{templates.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
      {isProject && <label className="dialog-row"><span>Tài liệu đầu tiên</span><input className="field" maxLength={160} value={frame.documentTitle} onChange={event => onFrameChange({ ...frame, documentTitle: event.target.value })} placeholder="Lấy tên thư mục" /></label>}
      <details className="dialog-more">
        <summary>Tác giả, ngày, Abstract, mục lục<small>{[frame.settings.abstractEnabled ? 'có Abstract' : 'không Abstract', frame.settings.tableOfContents ? 'có mục lục' : 'không mục lục'].join(', ')}</small></summary>
        <label className="dialog-row"><span>Tác giả</span><input className="field" maxLength={500} value={frame.settings.author} onChange={event => setFrame({ author: event.target.value })} /></label>
        <label className="dialog-row"><span>Ngày hiển thị</span><input className="field" maxLength={100} placeholder="Ví dụ: October 2026" value={frame.settings.date} onChange={event => setFrame({ date: event.target.value })} /></label>
        <label className="studio-checkbox"><input type="checkbox" checked={frame.settings.tableOfContents} onChange={event => setFrame({ tableOfContents: event.target.checked })} />In mục lục trong PDF</label>
        <AbstractSettings settings={frame.settings} onSettings={setFrame} />
      </details>
    </>}
  </Dialog>
}

const INPUT_MODES = [['visual', 'Trực quan'], ['latex', 'LaTeX'], ['recognize', 'Gõ thường']]

function FormulaPreview({ html }) {
  return <div className="studio-preview-box" aria-label="Xem trước" role="img" dangerouslySetInnerHTML={{ __html: html }} />
}

export function FormulaDialog({
  editing = false,
  inlineOnly = false,
  insertError = '',
  open,
  onClose,
  formula,
  onFormulaChange,
  formulaType,
  onFormulaTypeChange,
  inputMode,
  onInputModeChange,
  mathFieldRef,
  onUntrustedPaste,
  mathliveReady,
  mathKeyboard = { visible: false, height: 0 },
  onHideKeyboard,
  katexRenderer,
  onInsert,
  normalizeFormula,
}) {
  const [plainFormula, setPlainFormula] = useState('')
  useLayoutEffect(() => {
    if (!open || inputMode !== 'visual' || !mathKeyboard.visible) return
    const frame = window.requestAnimationFrame(() => {
      const container = mathFieldRef.current?.parentElement
      if (container) container.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    })
    return () => window.cancelAnimationFrame(frame)
  }, [open, inputMode, mathKeyboard.visible, mathKeyboard.height, mathFieldRef])
  const recognized = recognizeFormula(plainFormula)
  const recognitionActive = inputMode === 'recognize'
  const canInsert = Boolean(formula.trim()) && (!recognitionActive || !recognized.error)
  if (!open) return null
  const chooseMode = mode => {
    if (mode === 'recognize' && !recognitionActive) {
      setPlainFormula('')
      onFormulaChange('')
    }
    onInputModeChange(mode)
  }
  const insertOnEnter = event => {
    if (event.key !== 'Enter' || !(event.ctrlKey || event.metaKey)) return
    event.preventDefault()
    if (canInsert) onInsert()
  }

  return (
    <Dialog title={editing ? 'Sửa công thức' : 'Chèn công thức'} width={600} onClose={onClose} bottomInset={mathKeyboard.visible ? mathKeyboard.height : 0} foot={<>
      {!inlineOnly && <div className="sheet-segment foot-start" role="group" aria-label="Kiểu hiển thị">
        <button type="button" onClick={() => onFormulaTypeChange('inline')} aria-pressed={formulaType === 'inline'}>Trong dòng</button>
        <button type="button" onClick={() => onFormulaTypeChange('block')} aria-pressed={formulaType === 'block'}>Căn giữa</button>
      </div>}
      <button type="button" className="sheet-primary" disabled={!canInsert} title={formatShortcut('Ctrl+Enter')} onClick={onInsert}>{editing ? 'Lưu công thức' : 'Chèn công thức'}</button>
    </>}>
      <div className="dialog-tabs is-inside" role="group" aria-label="Cách nhập">
        {INPUT_MODES.map(([mode, label]) => <button type="button" key={mode} aria-pressed={inputMode === mode} onClick={() => chooseMode(mode)}>{label}</button>)}
      </div>
      {recognitionActive && <>
        <label className="label" htmlFor="plain-formula">Công thức cần nhận diện</label>
        <textarea id="plain-formula" className="field" rows={3} value={plainFormula}
          autoFocus={recognitionActive} maxLength={4000} placeholder="p >= N_train hoặc (a+b)/sqrt(x^2+1)"
          onChange={event => {
            const value = event.target.value
            setPlainFormula(value)
            onFormulaChange(recognizeFormula(value).latex)
          }}
          onKeyDown={insertOnEnter} />
        <p className="studio-dialog-note">Dùng / cho phân số, ^ cho số mũ, _ cho chỉ số, ngoặc để nhóm. Công thức dán từ PDF như Macro-F1=F1Emerging+F1Stable+F1Declining3 cũng đọc được.</p>
        {plainFormula && recognized.error && <p role="alert" className="dialog-error">{recognized.error}</p>}
        <label className="label" htmlFor="recognized-latex">LaTeX nhận diện được</label>
        <textarea id="recognized-latex" className="field" rows={2} readOnly value={recognized.latex} />
        <div className="dialog-actions">
          <button type="button" className="sheet-outline" disabled={!recognized.latex} onClick={() => onInputModeChange('latex')}>Sửa mã LaTeX</button>
          <button type="button" className="sheet-outline" disabled={!recognized.latex} onClick={() => onInputModeChange('visual')}>Sửa trực quan</button>
        </div>
      </>}
      {inputMode === 'visual' && <div className="formula-visual">
        {mathliveReady ? <math-field ref={mathFieldRef} className="mathlive-field" aria-label="Nhập công thức toán học" math-virtual-keyboard-policy="manual" math-mode-space={'\\;'} smart-mode="on" smart-fence smart-superscript /> : <p className="studio-dialog-note">Đang tải bàn phím công thức…</p>}
        {mathKeyboard.visible && <button type="button" className="sheet-outline" onClick={onHideKeyboard} title="Đóng bàn phím · Esc"><X size={14} />Đóng bàn phím</button>}
      </div>}
      <textarea
        hidden={inputMode !== 'latex'}
        className="field"
        rows={4}
        aria-label="Mã LaTeX của công thức"
        autoFocus={inputMode === 'latex'}
        value={formula}
        onChange={event => onFormulaChange(event.target.value)}
        onPaste={onUntrustedPaste}
        onKeyDown={insertOnEnter}
        placeholder="\frac{a}{b}"
      />
      {/* The visual field already shows the formula as it will look. */}
      {inputMode !== 'visual' && <FormulaPreview html={renderFormula(katexRenderer, normalizeFormula(formula) || '\\,', formulaType === 'block')} />}
      {insertError && <p role="alert" className="dialog-error">{insertError}</p>}
      {window.desktopAPI?.ai?.formulaImage && <FormulaImage onUse={value => {
        onUntrustedPaste()
        onInputModeChange('latex')
        onFormulaChange(value)
      }} />}
    </Dialog>
  )
}

export function FormulaLibraryDialog({
  open,
  onClose,
  builtInTemplates,
  customTemplates,
  katexRenderer,
  onInsert,
  onRemove,
  adding,
  onAdd,
  name,
  onNameChange,
  latex,
  onLatexChange,
  type,
  onTypeChange,
  onSave,
}) {
  if (!open) return null
  if (adding) return <Dialog title="Mẫu công thức mới" width={600} onClose={onClose} foot={<>
    <div className="sheet-segment foot-start" role="group" aria-label="Kiểu hiển thị">
      <button type="button" onClick={() => onTypeChange('inline')} aria-pressed={type === 'inline'}>Trong dòng</button>
      <button type="button" onClick={() => onTypeChange('block')} aria-pressed={type === 'block'}>Căn giữa</button>
    </div>
    <button type="button" className="sheet-outline" onClick={() => onAdd(false)}>Hủy</button>
    <button type="button" className="sheet-primary" disabled={!name.trim() || !latex.trim()} onClick={onSave}>Lưu mẫu</button>
  </>}>
    <label className="label" htmlFor="formula-template-name">Tên mẫu</label>
    <input id="formula-template-name" autoFocus className="field" value={name} onChange={event => onNameChange(event.target.value)} placeholder="Ví dụ: Xác suất có điều kiện" />
    <label className="label" htmlFor="formula-template-latex">Mã LaTeX</label>
    <textarea id="formula-template-latex" className="field" rows={3} value={latex} onChange={event => onLatexChange(event.target.value)} placeholder="P(A|B) = \frac{P(A \cap B)}{P(B)}" />
    <FormulaPreview html={renderFormula(katexRenderer, latex || '\\,', type === 'block')} />
  </Dialog>

  return <Dialog title="Thư viện công thức" width={600} onClose={onClose} foot={<button type="button" className="sheet-outline" onClick={() => onAdd(true)}>Thêm mẫu riêng</button>}>
    <ul className="dialog-list">
      {[...builtInTemplates, ...customTemplates].map(item => <li key={item.id}>
        <button type="button" className="dialog-pick" onClick={() => onInsert(item.latex, item.type, item.untrusted === true)}>
          <span>{item.name}<small>{item.type === 'block' ? 'Căn giữa' : 'Trong dòng'}</small></span>
          <span className="dialog-formula" dangerouslySetInnerHTML={{ __html: renderFormula(katexRenderer, item.latex, item.type === 'block') }} />
        </button>
        {item.id.startsWith('custom-') && <button type="button" className="sheet-icon" aria-label={`Xóa mẫu ${item.name}`} title="Xóa mẫu" onClick={() => onRemove(item.id)}><Trash2 size={16} /></button>}
      </li>)}
    </ul>
  </Dialog>
}

export function DocumentTemplatesDialog({
  open,
  onClose,
  templates,
  activeId,
  onApply,
  onRemove,
  adding,
  onAdd,
  name,
  onNameChange,
  source,
  onSourceChange,
  onSave,
  defaultTemplate,
}) {
  if (!open) return null
  if (adding) return <Dialog title="Mẫu LaTeX mới" width={720} onClose={onClose} foot={<>
    <button type="button" className="sheet-outline" onClick={() => onAdd(false)}>Hủy</button>
    <button type="button" className="sheet-primary" disabled={!name.trim() || !source.includes('{{content}}')} onClick={onSave}>Lưu và dùng</button>
  </>}>
    <label className="label" htmlFor="document-template-name">Tên mẫu</label>
    <input id="document-template-name" autoFocus className="field" value={name} onChange={event => onNameChange(event.target.value)} placeholder="Ví dụ: Báo cáo có bìa" />
    <label className="label" htmlFor="document-template-source">Mã LaTeX đầy đủ</label>
    <textarea id="document-template-source" className="field" rows={14} value={source} onChange={event => onSourceChange(event.target.value)} spellCheck={false} placeholder="Dán mã LaTeX của bạn tại đây…" />
    <p className="studio-dialog-note">Bắt buộc có <code>{'{{content}}'}</code>. Dùng <code>{'{{title}}'}</code> cho tiêu đề và đặt <code>{'{{abstract}}'}</code> ngay sau <code>{'\\maketitle'}</code> để nhận Abstract từ thiết lập.</p>
  </Dialog>

  return <Dialog title="Mẫu tài liệu" width={600} onClose={onClose} foot={<button type="button" className="sheet-outline" onClick={() => { onSourceChange(defaultTemplate); onAdd(true) }}>Thêm mẫu LaTeX riêng</button>}>
    <ul className="dialog-list">
      {[{ id: '', name: 'Bài viết', description: 'Article · 11 pt · lề 1 in', builtIn: true }, ...templates].map(item => {
        const current = (activeId || '') === item.id
        return <li key={item.id} aria-current={current || undefined}>
          <span className="dialog-pick">
            <span>{item.name}<small>{item.description || 'Mẫu riêng'}</small></span>
          </span>
          {current ? <span className="dialog-current"><Check size={15} />Đang dùng</span> : <button type="button" className="sheet-outline" aria-label={`Dùng mẫu ${item.name}`} onClick={() => onApply(item.id)}>Dùng mẫu</button>}
          {!item.builtIn && <button type="button" className="sheet-icon" title={`Xóa mẫu ${item.name}`} aria-label={`Xóa mẫu ${item.name}`} onClick={() => onRemove(item.id)}><Trash2 size={16} /></button>}
        </li>
      })}
    </ul>
  </Dialog>
}
