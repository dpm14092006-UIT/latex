import Dialog from '../shared/Dialog.jsx'
import ToggleChoice from '../shared/ToggleChoice.jsx'
import { closeHistory } from '@tiptap/pm/history'
import { useEditorState } from '@tiptap/react'
import { useState } from 'react'
import { renderFormula } from '../../services/math/FormulaHtml.js'
import { scanMathDocument } from '../../services/math/MathSuggestionScanner.js'

function runScan(editor) {
  if (editor.view.composing) return { doc: null, suggestions: [], truncated: false, scannedBlocks: 0 }
  const doc = editor.state.doc
  return { doc, ...scanMathDocument(doc) }
}

export default function MathSuggestionDialog({ editor, onClose }) {
  const [scan, setScan] = useState(() => runScan(editor))
  const [selected, setSelected] = useState(() => new Set())
  const [modes, setModes] = useState(() => Object.fromEntries(scan.suggestions.map(item => [item.id, item.defaultType])))
  const [message, setMessage] = useState('')
  const currentDoc = useEditorState({ editor, selector: ({ editor: current }) => current?.state.doc })
  const stale = scan.doc !== currentDoc
  const selectedItems = scan.suggestions.filter(item => selected.has(item.id))

  const rescan = () => {
    const result = runScan(editor)
    setScan(result)
    setSelected(new Set())
    setModes(Object.fromEntries(result.suggestions.map(item => [item.id, item.defaultType])))
    setMessage('')
  }

  const chooseAllHighConfidence = () => {
    const ids = scan.suggestions.filter(item => item.level === 'high').map(item => item.id)
    setSelected(new Set(ids))
  }

  const applySelected = () => {
    if (editor.view.composing || stale || editor.state.doc !== scan.doc) {
      setMessage('Bản thảo đã thay đổi sau lần quét. Hãy quét lại để cập nhật vị trí trước khi chuyển.')
      return
    }
    if (!selectedItems.length) return
    try {
      editor.view.dispatch(closeHistory(editor.state.tr))
      const transaction = editor.state.tr
      for (const item of [...selectedItems].sort((a, b) => b.from - a.from)) {
        const mode = modes[item.id] === 'block' && item.blockEligible ? 'block' : 'inline'
        const nodeType = mode === 'block' ? editor.schema.nodes.blockMath : editor.schema.nodes.inlineMath
        if (!nodeType) throw new Error('Không tìm thấy loại công thức này trong trình soạn thảo.')
        const mathNode = nodeType.create({ latex: item.latex })
        if (mode === 'block') {
          const existing = transaction.doc.nodeAt(item.blockFrom)
          if (!existing || existing.nodeSize !== item.blockTo - item.blockFrom || existing.textContent.trim() !== item.source) {
            throw new Error('Một đoạn được chọn không còn khớp bản thảo. Hãy quét lại rồi thử lại.')
          }
          transaction.replaceRangeWith(item.blockFrom, item.blockTo, mathNode)
        } else {
          const currentText = transaction.doc.textBetween(item.from, item.to, '', '\uFFFC')
          if (currentText !== item.source) throw new Error('Một đoạn được chọn không còn khớp bản thảo. Hãy quét lại rồi thử lại.')
          transaction.replaceRangeWith(item.from, item.to, mathNode)
        }
      }
      if (!transaction.docChanged) return
      editor.view.dispatch(transaction.scrollIntoView())
      editor.view.dispatch(closeHistory(editor.state.tr))
      editor.commands.focus()
      onClose()
    } catch (error) {
      setMessage(error.message || 'Không thể chuyển các gợi ý đã chọn. Hãy quét lại và thử lại.')
    }
  }

  const high = scan.suggestions.filter(item => item.level === 'high').length
  return <Dialog title="Quét gợi ý LaTeX" width={720} onClose={onClose} foot={<>
    {scan.suggestions.length > 0 && <span className="studio-dialog-note foot-start">Đã chọn {selectedItems.length} đoạn</span>}
    <button type="button" className="sheet-outline" onClick={onClose}>{scan.suggestions.length ? 'Hủy' : 'Đóng'}</button>
    {scan.suggestions.length > 0 && <button type="button" className="sheet-primary" disabled={!selectedItems.length || stale} onClick={applySelected}>Chuyển {selectedItems.length} gợi ý</button>}
  </>}>
    <p className="studio-dialog-note">Biểu thức toán đang gõ như chữ thường trong bản thảo. Đánh dấu đoạn cần chuyển thành công thức; những đoạn khác giữ nguyên.</p>
    <div className="dialog-actions">
      {high > 0 && <button type="button" className="sheet-outline" onClick={chooseAllHighConfidence}>Chọn {high} gợi ý tin cậy cao</button>}
      <button type="button" className="sheet-action" onClick={rescan}>Quét lại</button>
    </div>
    {stale && <p role="alert" className="dialog-error">Bản thảo đã thay đổi. Hãy quét lại để làm mới vị trí gợi ý.</p>}
    {message && <p role="status">{message}</p>}
    <p className="studio-dialog-note" role="status">Đã quét {scan.scannedBlocks} đoạn · {scan.suggestions.length} gợi ý · {high} tin cậy cao{scan.truncated ? ' · đã đạt giới hạn, hãy quét lại sau khi chuyển' : ''}</p>
    {scan.suggestions.length ? <div role="group" aria-label="Gợi ý chuyển sang LaTeX">
      {scan.suggestions.map(item => {
        const mode = modes[item.id] === 'block' && item.blockEligible ? 'block' : 'inline'
        return <article className="math-suggestion-row" key={item.id}>
          <input type="checkbox" aria-label={`Duyệt ${item.source}`} checked={selected.has(item.id)} disabled={stale} onChange={event => setSelected(previous => {
            const next = new Set(previous)
            if (event.target.checked) next.add(item.id)
            else next.delete(item.id)
            return next
          })} />
          <div className="math-suggestion-head"><code>{item.source}</code><small>{item.level === 'high' ? 'Tin cậy cao' : 'Cần xem lại'} · {Math.round(item.confidence * 100)}%</small></div>
          {item.context.trim() !== item.source && <p className="studio-dialog-note">…{item.context}…</p>}
          <p className="studio-dialog-note">{item.reason}</p>
          <div className="studio-preview-box" dangerouslySetInnerHTML={{ __html: renderFormula(item.latex, mode === 'block') }} />
          {item.blockEligible
            ? <div><ToggleChoice label={`Kiểu chèn ${item.source}`} value={mode} disabled={stale} options={[['inline', 'Trong dòng'], ['block', 'Dòng riêng, căn giữa']]} onChange={value => setModes(previous => ({ ...previous, [item.id]: value }))} /></div>
            : <span className="studio-dialog-note" aria-label={`Kiểu chèn ${item.source}`} data-value="inline">Chèn trong dòng</span>}
        </article>
      })}
    </div> : <p className="cite-empty">Không có đoạn nào đủ dấu hiệu là công thức.</p>}
  </Dialog>
}
