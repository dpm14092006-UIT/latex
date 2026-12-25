import { useMemo, useState } from 'react'
import { closeHistory } from '@tiptap/pm/history'
import { documentSections, planParagraphRestore, planSectionRestore, restoreNodeText } from '../../services/workspace/PartialRestore.js'
import { documentPlainText } from '../../services/workspace/VersionDiff.js'

function excerpt(nodes) {
  const text = documentPlainText({ type: 'doc', content: nodes }).trim()
  if (!text) return 'Không có nội dung.'
  return text.length > 1_000 ? `${text.slice(0, 1_000)}…` : text
}

function paragraphLabel(node, index) {
  const text = restoreNodeText(node).replace(/\s+/gu, ' ').trim()
  return `Đoạn ${index + 1} · ${text ? text.length > 60 ? `${text.slice(0, 60)}…` : text : '(trống)'}`
}

// `block` is where the wanted section starts in the saved document, -1 for the part before the first heading.
export default function PartialRestore({ historicalTask, currentTask, editor, safeMatch, onChanged, name = '', block }) {
  const historicalDocument = historicalTask?.document
  const sections = useMemo(() => documentSections(historicalDocument), [historicalDocument])
  const [sectionKey, setSectionKey] = useState(() => (block === undefined ? null : block < 0 ? sections[0] : sections.find(item => item.level > 0 && item.start === block))?.key || '')
  const [kind, setKind] = useState('section')
  const [paragraphIndex, setParagraphIndex] = useState(0)
  const section = sections.find(item => item.key === sectionKey) || sections.find(item => item.level > 0) || sections[0]
  const paragraphIndexes = section?.paragraphIndexes || []
  const canRestore = Boolean(
    safeMatch && editor && !editor.isDestroyed && editor.isEditable && currentTask?.id === historicalTask?.id
      && !currentTask?.sourceEdited && !historicalTask?.sourceEdited && section,
  )
  // Asked for one section: its preview is the first thing to see.
  const [{ preview, notice }, setResult] = useState(() => canRestore && block !== undefined ? planPreview() : { preview: null, notice: '' })
  const [undoState, setUndoState] = useState(null)

  function planPreview() {
    try {
      const beforeState = editor.state.doc
      const current = editor.getJSON()
      const result = kind === 'section'
        ? planSectionRestore(current, historicalDocument, section.key)
        : planParagraphRestore(current, historicalDocument, section.key, paragraphIndex)
      return { preview: { ...result, beforeState }, notice: result.changed ? '' : 'Phần đã chọn giống bản hiện tại; không có gì để khôi phục.' }
    } catch (error) { return { preview: null, notice: error.message || 'Không thể tạo bản xem trước.' } }
  }
  const setNotice = text => setResult(previous => ({ ...previous, notice: text }))
  const clearResult = () => setResult({ preview: null, notice: '' })
  const makePreview = () => {
    const result = planPreview()
    setResult(result)
    if (result.preview) setUndoState(null)
  }

  function applyRestore() {
    if (!canRestore || !preview?.changed) return
    if (editor.state.doc !== preview.beforeState) {
      setResult({ preview: null, notice: 'Bản thảo đã thay đổi sau khi xem trước. Hãy tạo bản xem trước mới.' })
      return
    }
    try {
      editor.view.dispatch(closeHistory(editor.state.tr))
      editor.commands.setContent(preview.document, { emitUpdate: true })
      editor.view.dispatch(closeHistory(editor.state.tr))
      setUndoState(editor.state.doc)
      setResult({ preview: null, notice: 'Đã khôi phục phần đã chọn. Có thể hoàn tác ngay bên dưới.' })
      onChanged()
    } catch (error) { setNotice(error.message || 'Không thể khôi phục phần đã chọn.') }
  }

  function undoRestore() {
    if (!canRestore || !undoState || editor.state.doc !== undoState) return
    if (!editor.commands.undo()) {
      setNotice('Không còn thao tác hoàn tác phù hợp trong lịch sử soạn thảo.')
      return
    }
    setUndoState(null)
    setNotice('Đã hoàn tác khôi phục.')
    onChanged()
  }

  return <section className="version-partial-restore" aria-labelledby="partial-restore-title">
    <h3 id="partial-restore-title">Khôi phục một phần{name && ` từ ${name}`}</h3>
    {!canRestore ? <p>Chỉ khôi phục được khi bản lưu này chứa đúng tài liệu đang mở, bản thảo dùng trình soạn thảo và chưa chuyển sang mã LaTeX riêng.</p> : <>
      <label>Chương hoặc mục
        <select aria-label="Chương hoặc mục cần khôi phục" value={section?.key || ''} onChange={event => { setSectionKey(event.target.value); setParagraphIndex(0); clearResult() }}>
          {sections.map(item => <option key={item.key} value={item.key}>{item.level ? `${'· '.repeat(item.level - 1)}${item.title}` : item.title}</option>)}
        </select>
      </label>
      <label>Phạm vi khôi phục
        <select aria-label="Phạm vi khôi phục" value={kind} onChange={event => { setKind(event.target.value); clearResult() }}>
          <option value="section">Cả chương hoặc mục</option>
          <option value="paragraph">Một đoạn</option>
        </select>
      </label>
      {kind === 'paragraph' && <label>Đoạn trong phần đã chọn
        <select aria-label="Đoạn cần khôi phục" value={paragraphIndex} onChange={event => { setParagraphIndex(Number(event.target.value)); clearResult() }}>
          {paragraphIndexes.map((blockIndex, index) => <option key={index} value={index}>{paragraphLabel(historicalDocument.content[blockIndex], index)}</option>)}
        </select>
      </label>}
      <button className="btn" type="button" disabled={!section || (kind === 'paragraph' && !paragraphIndexes.length)} onClick={makePreview}>Xem trước phần khôi phục</button>
      {preview && <section className="version-partial-preview" aria-label="Bản xem trước phần khôi phục">
        <p>{preview.inserted ? 'Phần cũ sẽ được chèn vào bản hiện tại.' : 'Nội dung hiện tại trong phần đã chọn sẽ được thay bằng nội dung của bản lưu.'}</p>
        <div className="version-partial-columns">
          <div><strong>Bản lưu</strong><pre>{excerpt(preview.sourceNodes)}</pre></div>
          <div><strong>Bản hiện tại</strong><pre>{excerpt(preview.currentNodes)}</pre></div>
        </div>
        <button className="btn" type="button" disabled={!preview.changed} onClick={applyRestore}>Khôi phục phần này</button>
      </section>}
      {undoState && <button className="btn" type="button" disabled={editor.state.doc !== undoState} onClick={undoRestore}>Hoàn tác khôi phục phần</button>}
      {notice && <p role="status">{notice}</p>}
    </>}
  </section>
}
