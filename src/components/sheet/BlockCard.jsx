import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { useEditorState } from '@tiptap/react'
import { AlignCenter, AlignJustify, AlignLeft, AlignRight, Baseline, Highlighter, IndentDecrease, IndentIncrease, Link2, List, ListOrdered, RemoveFormatting, SlidersHorizontal, Strikethrough, Subscript, Superscript, Trash2, Underline, X } from 'lucide-react'
import PopoverMenu from '../shared/PopoverMenu.jsx'
import { FONT_SIZES, HIGHLIGHT_COLORS, TEXT_COLORS } from '../../services/document/RichTextFormats.js'
import { locateQuote } from '../../services/document/DraftNotes.js'
import { TABLE_MENU } from '../../editor/TableCommands.js'
import { createHeadingNumbersPlugin, numbersKey } from '../../editor/HeadingNumbers.js'
import { blockElement, blockPosition, createCurrentBlockPlugin, currentBlock, currentBlockKey, selectBlock } from '../../editor/CurrentBlock.js'

const CARD_WIDTH = 240, GAP = 24, ROOM = 980, PILL_STEP = 34, MAX_PILLS = 200, NOTE_DELAY = 400
const NAMES = {
  paragraph: 'Đoạn văn', heading: 'Tiêu đề', bulletList: 'Danh sách', orderedList: 'Danh sách đánh số', blockMath: 'Công thức', table: 'Bảng',
  imageBlock: 'Hình ảnh', codeBlock: 'Khối mã', blockquote: 'Khối trích dẫn', horizontalRule: 'Đường kẻ ngang', pageBreak: 'Ngắt trang',
}
const ALIGNMENTS = [['left', 'Căn trái', AlignLeft], ['center', 'Căn giữa', AlignCenter], ['right', 'Căn phải', AlignRight], ['justify', 'Căn đều hai bên', AlignJustify]]
const LABEL = /[^A-Za-z0-9:._-]/g

function Tool({ label, Icon, active, onClick }) {
  return <button type="button" className="sheet-icon" aria-label={label} title={label} aria-pressed={active} onClick={onClick}><Icon size={16} /></button>
}

function LabelField({ name, value, placeholder, onSave }) {
  return <label className="card-field"><span>Nhãn</span><input key={value} aria-label={name} maxLength={100} placeholder={placeholder} defaultValue={value} onBlur={event => {
    const label = event.currentTarget.value.trim().replace(LABEL, '').slice(0, 100)
    if (label !== value) onSave(label)
  }} /></label>
}

// Findings of each block, from the spellchecker, the notes and the last compile.
function useFindings({ editor, margin, notes, document, issue }) {
  const { spelling, openSpelling } = useSyncExternalStore(margin.subscribe, margin.get)
  const [placedNotes, setPlacedNotes] = useState([])
  useEffect(() => {
    const open = (notes || []).filter(note => note.anchor && !note.done)
    if (!open.length) { setPlacedNotes([]); return undefined }
    const timer = window.setTimeout(() => {
      if (editor.isDestroyed) return
      const { doc } = editor.state
      setPlacedNotes(open.flatMap(note => {
        const range = locateQuote(doc, note.anchor)
        return range ? [{ note, index: doc.resolve(range.from).index(0) }] : []
      }))
    }, NOTE_DELAY)
    return () => window.clearTimeout(timer)
  }, [editor, notes, document])
  return useMemo(() => {
    const blocks = new Map()
    const at = index => { if (!blocks.has(index)) blocks.set(index, { spelling: [], notes: [], issue: null }); return blocks.get(index) }
    const size = editor.state.doc.content.size
    for (const error of spelling) if (error.position != null && error.position <= size) at(editor.state.doc.resolve(error.position).index(0)).spelling.push(error)
    for (const { note, index } of placedNotes) at(index).notes.push(note)
    if (issue && issue.block != null) at(issue.block).issue = issue
    return { blocks, openSpelling }
  }, [editor, spelling, openSpelling, placedNotes, issue])
}

const pillText = ({ issue, spelling, notes }) => issue ? `Lỗi dòng ${issue.line}`
  : spelling.length ? (spelling.length === 1 ? `Chính tả: ${spelling[0].original}` : `${spelling.length} lỗi chính tả`)
    : notes.length === 1 ? 'Ghi chú' : `${notes.length} ghi chú`

/** Properties, suggestions and errors beside the selected block; short pills beside the others. */
export default function BlockCard({ editor, stageRef, paperRef, format, zoom, hidden, ieee, margin, notes, document, issue, onResolveNote, onOpenNotes, onShowIssue, onAi, onFormat, onOpenTableLibrary, onOpenReferences, onOpenLink, onClearFormat }) {
  const block = useEditorState({ editor, selector: currentBlock })
  const { blocks, openSpelling } = useFindings({ editor, margin, notes, document, issue })
  const [docked, setDocked] = useState(false)
  const [open, setOpen] = useState(false)
  const [place, setPlace] = useState({ left: 0, top: 0, pills: [] })
  const cardRef = useRef(null)
  const index = block?.index ?? 0

  useEffect(() => {
    editor.registerPlugin(createCurrentBlockPlugin())
    return () => { if (!editor.isDestroyed) editor.unregisterPlugin(currentBlockKey) }
  }, [editor])

  useEffect(() => {
    editor.registerPlugin(createHeadingNumbersPlugin(ieee))
    return () => { if (!editor.isDestroyed) editor.unregisterPlugin(numbersKey) }
  }, [editor, ieee])

  const measure = useCallback(() => {
    const stage = stageRef.current, paper = paperRef.current
    if (!stage || !paper || editor.isDestroyed || !stage.clientWidth) return
    const dock = stage.clientWidth < ROOM
    stage.dataset.room = dock ? 'dock' : 'side'
    setDocked(dock)
    if (dock) return
    const origin = stage.getBoundingClientRect()
    const topOf = at => { const element = blockElement(editor, at); return element ? Math.round(element.getBoundingClientRect().top - origin.top + stage.scrollTop) : null }
    const height = cardRef.current?.offsetHeight || 0
    let top = topOf(index) ?? 0
    // A block near the bottom of the window still gets its whole card on screen.
    const floor = stage.scrollTop + stage.clientHeight - 48
    if (top < floor && top + height > floor) top = Math.max(stage.scrollTop + 16, floor - height)
    const bottom = top + height + 8
    const pills = []
    let last = -Infinity
    for (const at of [...blocks.keys()].sort((a, b) => a - b).slice(0, MAX_PILLS)) {
      if (at === index) continue
      const own = topOf(at)
      if (own === null) continue
      const y = Math.max(own, last + PILL_STEP)
      if (y > top - PILL_STEP && y < bottom) continue
      last = y
      pills.push({ index: at, top: y })
    }
    const next = { left: Math.round(paper.getBoundingClientRect().right - origin.left + stage.scrollLeft) + GAP, top, pills }
    setPlace(previous => JSON.stringify(previous) === JSON.stringify(next) ? previous : next)
  }, [editor, stageRef, paperRef, index, blocks])

  useLayoutEffect(() => {
    if (hidden) {
      // Focus mode and read-only views centre the page again.
      if (stageRef.current) delete stageRef.current.dataset.room
      return undefined
    }
    let frame = 0
    const later = () => { if (!frame) frame = requestAnimationFrame(() => { frame = 0; measure() }) }
    measure()
    const observer = new ResizeObserver(later)
    for (const element of [stageRef.current, paperRef.current, editor.view.dom, cardRef.current]) if (element) observer.observe(element)
    editor.on('transaction', later)
    return () => { cancelAnimationFrame(frame); observer.disconnect(); editor.off('transaction', later) }
  }, [hidden, measure, docked, open, editor, stageRef, paperRef, zoom])

  if (hidden || !block) return null
  const chain = () => editor.chain().focus()
  const found = blocks.get(index)
  const text = ['paragraph', 'heading', 'bulletList', 'orderedList', 'blockquote'].includes(block.type)
  const remove = () => {
    const from = blockPosition(editor.state.doc, index)
    chain().deleteRange({ from, to: from + editor.state.doc.child(index).nodeSize }).run()
  }
  const editFormula = () => editor.view.nodeDOM(blockPosition(editor.state.doc, index))?.click()
  const findings = found && <>
    {found.issue && <div className="card-note is-error"><span>{found.issue.text}</span><button type="button" className="sheet-outline" onClick={onShowIssue}>Mở mã tại dòng {found.issue.line}</button></div>}
    {found.spelling.length > 0 && <div className="card-note"><span>Từ nghi sai chính tả</span><div className="card-words">{found.spelling.slice(0, 6).map(error => <button type="button" className="sheet-outline" key={error.id} title="Xem gợi ý sửa" onClick={event => openSpelling?.(error, event.currentTarget)}>{error.original}</button>)}</div></div>}
    {found.notes.map(note => <div className="card-note" key={note.id}><span>{note.text}</span><button type="button" className="sheet-outline" onClick={() => onResolveNote(note)}>{note.todo ? 'Đã làm xong' : 'Đã giải quyết'}</button></div>)}
  </>
  const body = <>
    <div className="card-head"><h2>{NAMES[block.type] || 'Khối'}</h2><Tool label="Xóa khối" Icon={Trash2} onClick={remove} />{docked && <Tool label="Đóng thuộc tính" Icon={X} onClick={() => setOpen(false)} />}</div>
    {findings}
    {block.textSelected && <div className="card-tools" role="group" aria-label="Phần chữ đang chọn">
      <Tool label="Gạch chân" Icon={Underline} active={Boolean(format.underline)} onClick={() => onFormat('toggleUnderline')} />
      <Tool label="Gạch ngang" Icon={Strikethrough} onClick={() => onFormat('toggleStrike')} />
      <Tool label="Chỉ số dưới" Icon={Subscript} active={Boolean(format.subscript)} onClick={() => onFormat('toggleSubscript')} />
      <Tool label="Chỉ số trên" Icon={Superscript} active={Boolean(format.superscript)} onClick={() => onFormat('toggleSuperscript')} />
      <PopoverMenu className="sheet-icon" label="Màu chữ" title="Màu chữ" items={[...TEXT_COLORS.map(([value, name]) => ({ label: name, run: () => onFormat('setColor', value) })), 'separator', { label: 'Màu tự động', run: () => onFormat('unsetColor') }]}><Baseline size={16} /></PopoverMenu>
      <PopoverMenu className="sheet-icon" label="Tô sáng" title="Tô sáng" items={[...HIGHLIGHT_COLORS.map(([value, name]) => ({ label: name, run: () => onFormat('setHighlight', { color: value }) })), 'separator', { label: 'Không tô sáng', run: () => onFormat('unsetHighlight') }]}><Highlighter size={16} /></PopoverMenu>
      <Tool label="Liên kết" Icon={Link2} onClick={onOpenLink} />
      <Tool label="Xóa định dạng" Icon={RemoveFormatting} onClick={onClearFormat} />
      <label className="card-field"><span>Cỡ chữ</span><select aria-label="Cỡ chữ phần đang chọn" value={format.fontSize || ''} onChange={event => event.target.value ? chain().setFontSize(event.target.value).run() : chain().unsetFontSize().run()}><option value="">Mặc định</option>{FONT_SIZES.map(size => <option key={size} value={size}>{size}</option>)}</select></label>
    </div>}
    {text && <>
      <div className="sheet-segment" role="group" aria-label="Kiểu đoạn">
        <button type="button" aria-pressed={format.paragraphStyle === 'paragraph' && !format.bulletList && !format.orderedList} onClick={() => chain().clearNodes().run()}>Đoạn</button>
        {[1, 2, 3].map(level => <button type="button" key={level} aria-label={`Tiêu đề ${level}`} title={`Tiêu đề ${level}`} aria-pressed={format.paragraphStyle === `heading-${level}`} onClick={() => chain().setHeading({ level }).run()}>Mục {level}</button>)}
      </div>
      <div className="card-tools">
        {block.type === 'paragraph' || block.type === 'heading'
          ? ALIGNMENTS.map(([value, label, Icon]) => <Tool key={value} label={label} Icon={Icon} active={format.align === value} onClick={() => chain().setTextAlign(value).run()} />)
          : <><Tool label="Giảm mức thụt lề" Icon={IndentDecrease} onClick={() => chain().liftListItem('listItem').run()} /><Tool label="Tăng mức thụt lề" Icon={IndentIncrease} onClick={() => chain().sinkListItem('listItem').run()} /></>}
        <span className="sheet-rule" />
        <Tool label="Danh sách" Icon={List} active={Boolean(format.bulletList)} onClick={() => onFormat('toggleBulletList')} />
        <Tool label="Danh sách đánh số" Icon={ListOrdered} active={Boolean(format.orderedList)} onClick={() => onFormat('toggleOrderedList')} />
      </div>
    </>}
    {block.type === 'heading' && <LabelField name="Nhãn tiêu đề LaTeX" value={block.label} placeholder="sec:gioi-thieu" onSave={label => editor.commands.updateAttributes('heading', { label })} />}
    {block.type === 'blockMath' && <><button type="button" className="sheet-outline" onClick={editFormula}>Sửa công thức</button><LabelField name="Nhãn công thức LaTeX" value={block.label} placeholder="eq:ket-qua" onSave={label => editor.commands.updateAttributes('blockMath', { label })} /></>}
    {block.type === 'table' && <div role="toolbar" aria-label="Công cụ bảng" className="card-table">
      <button type="button" className="sheet-outline" onClick={onOpenTableLibrary} title="Chọn kiểu bảng, căn cột, cỡ chữ, giãn dòng và xem mã LaTeX">Kiểu bảng</button>
      <LabelField name="Nhãn bảng LaTeX" value={format.tableLabel || ''} placeholder="tab:so-sanh" onSave={label => editor.commands.updateAttributes('table', { label })} />
      <div className="card-tools">{ALIGNMENTS.slice(0, 3).map(([value, label, Icon]) => <Tool key={value} label={`${label} ô`} Icon={Icon} onClick={() => chain().setCellAttribute('align', value).run()} />)}</div>
      <div className="card-commands">{TABLE_MENU.filter(item => item !== 'separator').map(([command, label, danger]) => <button type="button" key={command} title={label} data-danger={danger || undefined} onClick={() => chain()[command]().run()}>{label.replace(' phía ', ' ').replace(' bên ', ' ')}</button>)}</div>
    </div>}
    <div className="card-links">
      {text && <button type="button" onClick={() => onOpenReferences?.('cite')}>Chèn trích dẫn</button>}
      <button type="button" onClick={onOpenNotes}>Ghi chú</button>
      {onAi && text && <button type="button" onClick={onAi}>Nhờ AI</button>}
    </div>
  </>

  if (docked) return stageRef.current && createPortal(open
    ? <section ref={cardRef} className="block-card is-docked" aria-label="Thuộc tính khối đang chọn" onKeyDown={event => { if (event.key === 'Escape' && !event.nativeEvent.isComposing) { event.preventDefault(); setOpen(false); editor.commands.focus() } }}>{body}</section>
    : <button type="button" className="card-open" data-flagged={found ? '' : undefined} onClick={() => setOpen(true)}><SlidersHorizontal size={16} />{found ? pillText(found) : NAMES[block.type] || 'Khối'}</button>, stageRef.current.parentElement)

  return <>
    <section ref={cardRef} className="block-card" aria-label="Thuộc tính khối đang chọn" style={{ left: place.left, top: place.top, width: CARD_WIDTH }}>{body}</section>
    {place.pills.map(pill => blocks.has(pill.index) && <button type="button" key={pill.index} className="block-pill" data-error={blocks.get(pill.index).issue ? '' : undefined} style={{ left: place.left, top: pill.top }} onClick={() => { selectBlock(editor, pill.index); editor.commands.focus(undefined, { scrollIntoView: false }) }}>{pillText(blocks.get(pill.index))}</button>)}
  </>
}
