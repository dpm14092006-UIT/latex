import Dialog from '../shared/Dialog.jsx'
import ToggleChoice from '../shared/ToggleChoice.jsx'
import { useEffect, useMemo, useState } from 'react'
import { formatShortcut } from '../../services/editing/KeyboardShortcuts.js'
import { TableMap } from '@tiptap/pm/tables'
import { AlignCenter, AlignLeft, AlignRight } from 'lucide-react'
import { tableLatexPreview } from '../../services/latex/DocumentSerializer.js'
import { tableCaptionParts } from '../../services/tables/TableCaptions.js'
import {
  createPresetTable,
  normalizeCellAlign,
  normalizeTableStyle,
  TABLE_CAPTION_POSITIONS,
  TABLE_FONT_SIZES,
  TABLE_PRESETS,
  TABLE_ROW_SPACINGS,
  TABLE_STYLES,
  TABLE_WIDTHS,
} from '../../services/tables/TableStyles.js'

const ALIGN_OPTIONS = [
  ['left', 'Trái', AlignLeft],
  ['center', 'Giữa', AlignCenter],
  ['right', 'Phải', AlignRight],
]

// Position of the table that contains the selection, or -1.
export function findSelectedTable(state) {
  const { $from } = state.selection
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    if ($from.node(depth).type.name === 'table') return $from.before(depth)
  }
  return -1
}

function StyleThumb({ style }) {
  return <table className="table-library-thumb" data-table-style={style} aria-hidden="true">
    <tbody>
      <tr><th /><th /><th /></tr>
      <tr><td /><td /><td /></tr>
      <tr><td /><td /><td /></tr>
      <tr><td /><td /><td /></tr>
    </tbody>
  </table>
}

function columnInfo(table) {
  const map = TableMap.get(table)
  const columns = Array.from({ length: map.width }, () => ({ label: '', aligns: [] }))
  const seen = new Set()
  for (let index = 0; index < map.map.length; index += 1) {
    const offset = map.map[index]
    if (seen.has(offset)) continue
    seen.add(offset)
    const column = map.colCount(offset)
    const cell = table.nodeAt(offset)
    if (!cell) continue
    if (!columns[column].label && cell.type.name === 'tableHeader') columns[column].label = cell.textContent.trim()
    if (cell.attrs.colspan === 1) columns[column].aligns.push(normalizeCellAlign(cell.attrs.align))
  }
  return columns.map(({ label, aligns }, index) => {
    const explicit = aligns.filter(Boolean)
    const align = explicit.length && explicit.length === aligns.length && explicit.every(value => value === explicit[0]) ? explicit[0] : explicit.length ? 'mixed' : null
    return { label: label || `Cột ${index + 1}`, align }
  })
}

export default function TableLibrary({ editor, onClose }) {
  const [tablePos] = useState(() => (editor ? findSelectedTable(editor.state) : -1))
  const editing = tablePos >= 0
  const [mode, setMode] = useState(editing ? 'edit' : 'insert')
  const [revision, setRevision] = useState(0)
  const [presetId, setPresetId] = useState(TABLE_PRESETS[0].id)
  const [draftStyle, setDraftStyle] = useState(() => normalizeTableStyle(TABLE_PRESETS[0].style))
  const [size, setSize] = useState({ rows: TABLE_PRESETS[0].rows, cols: TABLE_PRESETS[0].header.length })
  const [caption, setCaption] = useState('')
  const [tableNumber, setTableNumber] = useState('')
  const [copied, setCopied] = useState(false)
  const [message, setMessage] = useState('')

  useEffect(() => {
    if (!editor) return undefined
    const refresh = () => setRevision(value => value + 1)
    editor.on('transaction', refresh)
    return () => editor.off('transaction', refresh)
  }, [editor])

  // The dialog is modal, so the table keeps its position; it is still re-checked before every change.
  const table = useMemo(() => {
    if (!editor || !editing) return null
    const node = editor.state.doc.nodeAt(tablePos)
    return node?.type.name === 'table' ? node : null
    // revision tracks editor transactions.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor, editing, tablePos, revision])
  const editMode = mode === 'edit' && table
  const captionParts = tableCaptionParts(table?.attrs)
  const style = editMode ? normalizeTableStyle(table.attrs) : draftStyle
  const columns = useMemo(() => (editMode ? columnInfo(table) : []), [editMode, table])
  const preset = TABLE_PRESETS.find(item => item.id === presetId) || TABLE_PRESETS[0]
  const draftTable = useMemo(() => {
    const json = createPresetTable({ ...preset, style: draftStyle }, size)
    json.attrs.caption = caption.trim()
    json.attrs.tableNumber = tableNumber.trim()
    return json
  }, [preset, draftStyle, size, caption, tableNumber])
  const latex = useMemo(() => {
    try {
      return tableLatexPreview(editMode ? table.toJSON() : draftTable)
    } catch {
      return ''
    }
  }, [editMode, table, draftTable])

  const dispatchTable = build => {
    const current = editor?.state.doc.nodeAt(tablePos)
    if (!current || current.type.name !== 'table') {
      setMessage('Không còn tìm thấy bảng này trong bản thảo. Hãy đóng hộp thoại và chọn lại bảng.')
      return
    }
    const transaction = editor.state.tr
    build(transaction, current)
    if (transaction.docChanged) editor.view.dispatch(transaction)
  }
  const updateStyle = patch => {
    if (!editMode) {
      setDraftStyle(value => normalizeTableStyle({ ...value, ...patch }))
      return
    }
    dispatchTable((transaction, current) => transaction.setNodeMarkup(tablePos, null, { ...current.attrs, ...patch }))
  }
  const updateTableText = (name, value) => dispatchTable((transaction, current) => {
    const attrs = { ...current.attrs, ...tableCaptionParts(current.attrs) }
    if ((attrs[name] || '') !== value) transaction.setNodeMarkup(tablePos, null, { ...attrs, [name]: value })
  })
  const setColumnAlign = (column, align) => dispatchTable((transaction, current) => {
    const map = TableMap.get(current)
    const seen = new Set()
    for (let row = 0; row < map.height; row += 1) {
      const offset = map.map[row * map.width + column]
      if (seen.has(offset) || map.colCount(offset) !== column) continue
      seen.add(offset)
      const cell = current.nodeAt(offset)
      if (cell && cell.attrs.colspan === 1 && cell.attrs.align !== align) transaction.setNodeMarkup(tablePos + 1 + offset, null, { ...cell.attrs, align })
    }
  })
  const choosePreset = item => {
    setPresetId(item.id)
    setDraftStyle(normalizeTableStyle(item.style))
    setSize({ rows: item.rows, cols: item.header.length })
  }
  const insertTable = () => {
    if (!editor) return
    const inserted = editor.chain().focus().insertContent(draftTable).run()
    if (inserted) onClose()
    else setMessage('Không chèn được bảng ở vị trí con trỏ hiện tại. Hãy đặt con trỏ vào một đoạn văn rồi thử lại.')
  }
  const copyLatex = async () => {
    try {
      await navigator.clipboard.writeText(latex)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1500)
    } catch {
      setMessage('Không sao chép được vào bộ nhớ tạm.')
    }
  }
  const clampSize = (value, max) => Math.max(1, Math.min(max, Math.floor(Number(value) || 1)))

  const label = editMode ? table.attrs.label || '' : ''
  return <Dialog title="Thư viện bảng" width={880} onClose={onClose}
    tabs={editing ? [['edit', 'Bảng đang chọn'], ['insert', 'Bảng mới']] : null} tab={mode} onTab={setMode}
    foot={editMode
      ? <><span className="studio-dialog-note foot-start">{formatShortcut('Thay đổi được áp dụng ngay; Ctrl+Z để hoàn tác.')}</span><button type="button" className="sheet-primary" onClick={onClose}>Xong</button></>
      : <><button type="button" className="sheet-outline" onClick={onClose}>Hủy</button><button type="button" className="sheet-primary" onClick={insertTable}>Chèn bảng</button></>}>
    {message && <p role="alert" className="dialog-error">{message}</p>}

    {!editMode && <section className="table-library-section" aria-labelledby="table-library-presets">
      <h3 id="table-library-presets">Mẫu</h3>
      <div className="table-library-tiles">
        {TABLE_PRESETS.map(item => <button type="button" key={item.id} aria-pressed={presetId === item.id} onClick={() => choosePreset(item)}>
          {item.label}
          <span>{item.header.filter(Boolean).join(' · ') || 'Bảng bố cục không tiêu đề'}</span>
        </button>)}
      </div>
      <div className="table-library-fields">
        <label>Số hàng nội dung<input className="field" type="number" min={1} max={100} value={size.rows} onChange={event => setSize(value => ({ ...value, rows: clampSize(event.target.value, 100) }))} /></label>
        <label>Số cột<input className="field" type="number" min={1} max={20} value={size.cols} onChange={event => setSize(value => ({ ...value, cols: clampSize(event.target.value, 20) }))} /></label>
        <label>Số bảng<input className="field" maxLength={50} placeholder="Ví dụ: 1" value={tableNumber} onChange={event => setTableNumber(event.target.value)} /></label>
        <label className="is-full">Tên bảng<input className="field" maxLength={500} value={caption} onChange={event => setCaption(event.target.value)} /></label>
      </div>
    </section>}

    <section className="table-library-section" aria-labelledby="table-library-styles">
      <h3 id="table-library-styles">Đường kẻ</h3>
      <div className="table-library-tiles">
        {TABLE_STYLES.map(item => <button type="button" key={item.id} aria-pressed={style.tableStyle === item.id} title={item.description} onClick={() => updateStyle({ tableStyle: item.id })}>
          <StyleThumb style={item.id} />
          {item.label}
        </button>)}
      </div>
    </section>

    <section className="table-library-section" aria-labelledby="table-library-tune">
      <h3 id="table-library-tune">Chi tiết</h3>
      <div className="table-library-fields">
        <label>Cỡ chữ<select className="field" value={style.fontSize} onChange={event => updateStyle({ fontSize: event.target.value })}>{TABLE_FONT_SIZES.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
        <label>Giãn dòng<select className="field" value={style.rowSpacing} onChange={event => updateStyle({ rowSpacing: event.target.value })}>{TABLE_ROW_SPACINGS.map(item => <option key={item.id} value={item.id}>{item.label} ({item.id})</option>)}</select></label>
        <label className="is-wide">Độ rộng<select className="field" value={style.tableWidth} onChange={event => updateStyle({ tableWidth: event.target.value })} title={TABLE_WIDTHS.find(item => item.id === style.tableWidth)?.description}>{TABLE_WIDTHS.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
        {editMode && <>
          <label>Số bảng<input className="field" maxLength={50} placeholder="Ví dụ: 1" defaultValue={captionParts.tableNumber} key={`number-${tablePos}`} onBlur={event => updateTableText('tableNumber', event.currentTarget.value.trim())} /></label>
          <label className="is-wide">Tên bảng<input className="field" maxLength={500} defaultValue={captionParts.caption} key={`caption-${tablePos}`} onBlur={event => updateTableText('caption', event.currentTarget.value.trim())} /></label>
          <label>Nhãn LaTeX<input className="field" maxLength={100} placeholder="tab:ket-qua" defaultValue={label} key={`label-${tablePos}`} onBlur={event => updateTableText('label', event.currentTarget.value.trim().replace(/[^A-Za-z0-9:._-]/g, '').slice(0, 100))} /></label>
          <label className="is-full">Ghi chú dưới bảng<input className="field" maxLength={2000} placeholder="Ví dụ: RMSE và MAE tính theo điểm phần trăm" defaultValue={table.attrs.note || ''} key={`note-${tablePos}`} onBlur={event => updateTableText('note', event.currentTarget.value.trim())} /></label>
        </>}
      </div>
      <div>
        <div className="dialog-row"><span>Vị trí tên bảng</span><ToggleChoice label="Vị trí chú thích bảng" value={style.captionPosition} options={TABLE_CAPTION_POSITIONS.map(item => [item.id, item.label])} onChange={captionPosition => updateStyle({ captionPosition })} /></div>
        <label className="studio-checkbox"><input type="checkbox" checked={style.headerBold} onChange={event => updateStyle({ headerBold: event.target.checked })} />Tiêu đề in đậm</label>
      </div>
    </section>

    {editMode && <section className="table-library-section" aria-labelledby="table-library-columns">
      <h3 id="table-library-columns">Căn lề từng cột</h3>
      <p className="studio-dialog-note">Tự động: cột chỉ chứa số căn phải, còn lại căn trái.</p>
      <div className="table-library-columns">
        {columns.map((column, index) => <div className="table-library-column" key={index} role="group" aria-label={`Căn lề ${column.label}`}>
          <span title={column.label}>{column.label}</span>
          {column.align === 'mixed' && <em>Nhiều kiểu</em>}
          <div className="sheet-segment">
            <button type="button" aria-pressed={column.align === null} onClick={() => setColumnAlign(index, null)}>Tự động</button>
            {ALIGN_OPTIONS.map(([value, name, Icon]) => <button type="button" key={value} aria-pressed={column.align === value} title={`Căn ${name.toLowerCase()}`} aria-label={`Căn ${name.toLowerCase()}`} onClick={() => setColumnAlign(index, value)}><Icon size={15} /></button>)}
          </div>
        </div>)}
      </div>
    </section>}

    <section className="table-library-section" aria-labelledby="table-library-latex">
      <div className="table-library-latex-head">
        <h3 id="table-library-latex">Mã LaTeX</h3>
        <button type="button" className="sheet-action" onClick={copyLatex} disabled={!latex}>{copied ? 'Đã sao chép' : 'Sao chép'}</button>
      </div>
      <pre className="table-library-code" tabIndex={0} aria-label="Mã LaTeX của bảng">{latex}</pre>
    </section>
  </Dialog>
}
