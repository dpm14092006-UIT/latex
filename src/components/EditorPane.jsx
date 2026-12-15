import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { EditorContent, useEditorState } from '@tiptap/react'
import { AlignCenter, AlignJustify, AlignLeft, AlignRight, Bold, ChevronDown, ImagePlus, IndentDecrease, IndentIncrease, Italic, List, ListOrdered, Omega, Redo2, TextQuote, RemoveFormatting, Sigma, Subscript, Superscript, Table2, Underline, Undo2, X } from 'lucide-react'
import { FONT_SIZES, MATH_SYMBOLS, TEXT_SYMBOLS, normalizeLinkInput } from '../services/RichTextFormats.js'
import ZoomControls, { ZOOM_LEVELS } from './ZoomControls.jsx'
import { formatShortcut, matchesShortcut, shortcutKeys } from '../services/KeyboardShortcuts.js'
import { useEditorPages } from '../hooks/useEditorPages.js'
import { PAGE_STEP, PAGE_GAP, PAGE_HEIGHT } from '../editor/PageLayout.js'
import { editorFormat } from '../editor/EditorFormat.js'
import { findTextMatches } from '../services/TextSearch.js'
import { isSlashCommandAvailable } from '../services/SlashCommands.js'
import SlashMenu, { useSlashMenu } from './SlashMenu.jsx'

// Marks the format painter copies; links and code are content, not formatting.
const PAINTABLE_MARKS = new Set(['bold', 'italic', 'underline', 'strike', 'superscript', 'subscript', 'textStyle', 'highlight'])

function ToolButton({ title, active, onClick, children, prominent = false, ariaExpanded, shortcutId }) {
  return (
    <button
      type="button"
      className={'studio-ribbon-tool' + (active ? ' is-active' : '') + (prominent ? ' is-prominent' : '')}
      title={formatShortcut(shortcutId ? `${title} (${shortcutKeys(shortcutId).join(' / ')})` : title)}
      aria-label={formatShortcut(title)}
      aria-pressed={active === undefined ? undefined : active}
      aria-expanded={ariaExpanded}
      onClick={onClick}
    >
      {children}
    </button>
  )
}

function ToolDivider() {
  return <span className="studio-ribbon-divider" aria-hidden="true" />
}

function RibbonGroup({ label, children }) {
  return <div className="studio-ribbon-group" role="group" aria-label={label}>{children}</div>
}

export default function EditorPane({
  editor,
  readOnly = false,
  documentId,
  title, settings = {}, onEditAbstract,
  onFormat,
  onPageCountChange,
  uploadInputRef,
  imageError,
  onImageChange,
  onRequestImage,
  onOpenFormula,
  focusMode = false,
  onOpenReferences, onOpenTableLibrary,
  apiRef, statusSlot = null, toolbarSlot = null, sourceEdited, sourceSyncStatus, onResetSource, sourceDraftBackupAvailable, onRestoreSourceDraft,
}) {
  const { stageRef, paperRef, navigation, setNavigation, pageCount, activePage, setActivePage, pageBridges, goToPage, zoom, setZoom } = useEditorPages({ editor, documentId, title, settings, onPageCountChange })
  const format = useEditorState({ editor, selector: editorFormat }) || {}
  const findInputRef = useRef(null)
  const replacementInputRef = useRef(null)
  const linkInputRef = useRef(null)
  const [showFind, setShowFind] = useState(false), [findText, setFindText] = useState(''), [replacement, setReplacement] = useState(''), [findMessage, setFindMessage] = useState('')
  const [findReplaceMode, setFindReplaceMode] = useState(false)
  useLayoutEffect(() => { if (showFind) (findReplaceMode ? replacementInputRef : findInputRef).current?.focus() }, [showFind, findReplaceMode])
  const [showLink, setShowLink] = useState(false), [linkUrl, setLinkUrl] = useState('')
  useLayoutEffect(() => { if (showLink) linkInputRef.current?.focus() }, [showLink])
  const [openMenu, setOpenMenu] = useState(null)
  const [tableSize, setTableSize] = useState([0, 0])
  const [painterMarks, setPainterMarks] = useState(null)
  const chain = () => editor?.chain().focus()
  const [menuPosition, setMenuPosition] = useState({ left: 0, top: 0 })
  const menuAnchorRef = useRef(null)
  useLayoutEffect(() => {
    if (!openMenu) return undefined
    const place = () => {
      const anchor = menuAnchorRef.current
      const menu = anchor?.closest('.studio-menu-anchor')?.querySelector('.studio-menu')
      if (!menu || !anchor?.isConnected) return
      const rect = anchor.getBoundingClientRect()
      const width = menu.getBoundingClientRect().width
      const above = Math.max(0, rect.top - 14)
      const below = Math.max(0, window.innerHeight - rect.bottom - 14)
      const opensAbove = (below < menu.scrollHeight && above > below)
      setMenuPosition({
        left: Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)),
        top: opensAbove ? 'auto' : rect.bottom + 6,
        bottom: opensAbove ? window.innerHeight - rect.top + 6 : 'auto',
        maxHeight: Math.max(0, opensAbove ? above : below),
      })
    }
    place()
    window.addEventListener('resize', place)
    return () => window.removeEventListener('resize', place)
  }, [openMenu])
  // Menus are position: fixed because the ribbon scrolls horizontally and would clip them.
  const toggleMenu = (name, event) => {
    menuAnchorRef.current = event.currentTarget
    const rect = event.currentTarget.getBoundingClientRect()
    setMenuPosition({ left: `min(${Math.round(rect.left)}px, calc(100vw - 316px))`, top: Math.round(rect.bottom + 4) })
    setOpenMenu(value => value === name ? null : name)
  }
  const clearFormatting = () => chain()?.unsetAllMarks().unsetTextAlign().run()
  const openFind = (replace = false) => {
    setFindReplaceMode(replace)
    setShowFind(true)
    if (showFind) (replace ? replacementInputRef : findInputRef).current?.focus()
  }
  // First click copies the selection's formatting; the next click applies it.
  const formatPainter = () => {
    if (!editor) return
    if (!painterMarks) {
      setPainterMarks(editor.state.selection.$from.marks().filter(mark => PAINTABLE_MARKS.has(mark.type.name)))
      return
    }
    let next = chain().unsetAllMarks()
    for (const mark of painterMarks) next = next.setMark(mark.type.name, mark.attrs)
    next.run()
    setPainterMarks(null)
  }
  const insertSymbol = value => { chain()?.insertContent(value).run(); setOpenMenu(null) }
  const insertMathSymbol = latex => {
    if (!editor) return
    const { from, to } = editor.state.selection
    editor.chain().focus().insertContentAt({ from, to }, { type: 'inlineMath', attrs: { latex } }).run()
    setOpenMenu(null)
  }
  const insertDate = () => chain()?.insertContent(new Date().toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' })).run()
  const insertTable = (rows, cols) => { chain()?.insertTable({ rows, cols, withHeaderRow: true }).run(); setOpenMenu(null); setTableSize([0, 0]) }
  // "/" quick-insert menu: the "/query" is already deleted when a command runs.
  const slashCapabilities = { formula: Boolean(onOpenFormula), tableLibrary: Boolean(onOpenTableLibrary), image: Boolean(onRequestImage), references: Boolean(onOpenReferences), symbols: !focusMode }
  const runSlashCommand = command => {
    if (!editor) return
    const headingLevel = { 'heading-1': 1, 'heading-2': 2, 'heading-3': 3 }[command.id]
    if (headingLevel) { chain().setHeading({ level: headingLevel }).run(); return }
    const actions = {
      paragraph: () => chain().setParagraph().run(),
      'bullet-list': () => chain().toggleBulletList().run(),
      'ordered-list': () => chain().toggleOrderedList().run(),
      blockquote: () => chain().toggleBlockquote().run(),
      'code-block': () => chain().toggleCodeBlock().run(),
      formula: () => onOpenFormula?.(),
      table: () => insertTable(3, 3),
      'table-library': () => onOpenTableLibrary?.(),
      image: () => onRequestImage?.(),
      citation: () => onOpenReferences?.('cite'),
      footnote: () => { if (editor.schema.nodes.footnote) chain().insertContent({ type: 'footnote', attrs: { text: '' } }).run() },
      'page-break': () => chain().setPageBreak().run(),
      'horizontal-rule': () => chain().setHorizontalRule().run(),
      date: () => insertDate(),
      symbols: () => document.querySelector('#editor-format-toolbar button[aria-label="Chèn ký tự đặc biệt"]')?.click(),
    }
    actions[command.id]?.()
  }
  const slash = useSlashMenu({
    editor,
    enabled: !readOnly,
    isAvailable: command => isSlashCommandAvailable(command, { nodes: editor?.schema.nodes || {}, capabilities: slashCapabilities }),
    onApply: runSlashCommand,
  })
  const changeZoom = direction => setZoom(value => {
    const index = ZOOM_LEVELS.indexOf(value)
    return ZOOM_LEVELS[Math.max(0, Math.min(ZOOM_LEVELS.length - 1, index + direction))]
  })

  useEffect(() => {
    if (!openMenu) return undefined
    const close = event => { if (!event.target.closest?.('.studio-menu-anchor')) setOpenMenu(null) }
    const escape = event => { if (event.key === 'Escape') { event.preventDefault(); setOpenMenu(null); menuAnchorRef.current?.focus() } }
    document.addEventListener('pointerdown', close)
    document.addEventListener('keydown', escape)
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', escape) }
  }, [openMenu])
  const paragraphStyle = format.paragraphStyle || 'paragraph'
  const applyParagraphStyle = value => {
    if (!editor) return
    if (value === 'paragraph') editor.chain().focus().setParagraph().run()
    else editor.chain().focus().setHeading({ level: Number(value.slice(-1)) }).run()
  }
  const search = (replaceAll = false) => {
    if (!editor || !findText) return
    const matches = findTextMatches(editor.state.doc, findText)
    setFindMessage(`${matches.length} kết quả`)
    if (replaceAll) { const tr = editor.state.tr; for (const match of matches.reverse()) tr.insertText(replacement, match.from, match.to); editor.view.dispatch(tr); return }
    const match = matches.find(item => item.from >= editor.state.selection.to) || matches[0]
    if (match) editor.chain().setTextSelection(match).scrollIntoView().run()
  }
  const linkHref = normalizeLinkInput(linkUrl)
  const applyLink = () => {
    if (!editor || !linkHref) return
    const { empty } = editor.state.selection
    // With only a caret, insert the address as typed as the linked text.
    if (empty && !editor.isActive('link')) editor.chain().focus().insertContent({ type: 'text', text: linkUrl.trim(), marks: [{ type: 'link', attrs: { href: linkHref } }] }).run()
    else editor.chain().focus().extendMarkRange('link').setLink({ href: linkHref }).run()
    setShowLink(false)
  }


  // Menus in the title bar and the split-view jump buttons drive the pane through this handle.
  useLayoutEffect(() => {
    if (!apiRef) return undefined
    apiRef.current = {
      openFind, insertDate, formatPainter, insertTable,
      openLink: () => { setLinkUrl(editor?.getAttributes('link').href || ''); setShowLink(true) },
      navigation, setNavigation: value => { setNavigation(value); if (value === 'page') goToPage(activePage) },
      page: activePage, pageCount, goToPage, painterActive: Boolean(painterMarks),
    }
    return () => { apiRef.current = null }
  })

  const toolbar = (
      <div className="studio-ribbon doc-toolbar-wrap" hidden={readOnly || focusMode}>
        <div id="editor-format-toolbar" onScroll={() => setOpenMenu(null)} className="studio-ribbon-panel doc-toolbar" role="toolbar" aria-label="Công cụ soạn thảo">
          <RibbonGroup label="Hoàn tác">
            <ToolButton title="Hoàn tác (Ctrl+Z)" onClick={() => editor?.chain().focus().undo().run()}><Undo2 size={16} /></ToolButton>
            <ToolButton title="Làm lại (Ctrl+Shift+Z)" onClick={() => editor?.chain().focus().redo().run()}><Redo2 size={16} /></ToolButton>
          </RibbonGroup>
          <ToolDivider />
          <RibbonGroup label="Kiểu đoạn và cỡ chữ">
            <label className="sr-only" htmlFor="editor-paragraph-style">Kiểu đoạn văn</label>
            <select id="editor-paragraph-style" className="studio-ribbon-select" value={paragraphStyle} onChange={event => applyParagraphStyle(event.target.value)} aria-label="Kiểu đoạn văn">
              <option value="paragraph">Đoạn văn</option>
              <option value="heading-1">Tiêu đề 1</option>
              <option value="heading-2">Tiêu đề 2</option>
              <option value="heading-3">Tiêu đề 3</option>
            </select>
            <label className="sr-only" htmlFor="editor-font-size">Cỡ chữ</label>
            <select id="editor-font-size" className="studio-ribbon-select studio-ribbon-select-narrow" value={format.fontSize || ''} onChange={event => event.target.value ? chain()?.setFontSize(event.target.value).run() : chain()?.unsetFontSize().run()} title="Cỡ chữ" aria-label="Cỡ chữ">
              <option value="">Cỡ mặc định</option>
              {FONT_SIZES.map(size => <option key={size} value={size}>{size.replace('pt', '')}</option>)}
            </select>
          </RibbonGroup>
          <ToolDivider />
          <RibbonGroup label="Định dạng chữ">
            <ToolButton title="In đậm (Ctrl+B)" active={format.bold} onClick={() => onFormat('toggleBold')}><Bold size={16} /></ToolButton>
            <ToolButton title="In nghiêng (Ctrl+I)" active={format.italic} onClick={() => onFormat('toggleItalic')}><Italic size={16} /></ToolButton>
            <ToolButton title="Gạch chân (Ctrl+U)" active={format.underline} onClick={() => onFormat('toggleUnderline')}><Underline size={16} /></ToolButton>
            <ToolButton title="Chỉ số dưới (Ctrl+,)" active={format.subscript} onClick={() => onFormat('toggleSubscript')}><Subscript size={16} /></ToolButton>
            <ToolButton title="Chỉ số trên (Ctrl+.)" active={format.superscript} onClick={() => onFormat('toggleSuperscript')}><Superscript size={16} /></ToolButton>
            <ToolButton title="Xóa định dạng" shortcutId="clear-format" onClick={clearFormatting}><RemoveFormatting size={16} /></ToolButton>
          </RibbonGroup>
          <ToolDivider />
          <RibbonGroup label="Đoạn văn">
            <ToolButton title="Danh sách" shortcutId="bullet-list" active={format.bulletList} onClick={() => onFormat('toggleBulletList')}><List size={17} /></ToolButton>
            <ToolButton title="Danh sách đánh số" shortcutId="ordered-list" active={format.orderedList} onClick={() => onFormat('toggleOrderedList')}><ListOrdered size={16} /></ToolButton>
            <ToolButton title="Giảm mức thụt lề (Shift+Tab)" onClick={() => chain()?.liftListItem('listItem').run()}><IndentDecrease size={16} /></ToolButton>
            <ToolButton title="Tăng mức thụt lề (Tab)" onClick={() => chain()?.sinkListItem('listItem').run()}><IndentIncrease size={16} /></ToolButton>
            <ToolButton title="Căn trái (Ctrl+Shift+L)" active={format.align === 'left'} onClick={() => chain()?.setTextAlign('left').run()}><AlignLeft size={16} /></ToolButton>
            <ToolButton title="Căn giữa (Ctrl+Shift+E)" active={format.align === 'center'} onClick={() => chain()?.setTextAlign('center').run()}><AlignCenter size={16} /></ToolButton>
            <ToolButton title="Căn đều hai bên (Ctrl+Shift+J)" active={format.align === 'justify'} onClick={() => chain()?.setTextAlign('justify').run()}><AlignJustify size={16} /></ToolButton>
          </RibbonGroup>
          <ToolDivider />
          <RibbonGroup label="Chèn">
            <ToolButton title="Chèn công thức toán học" shortcutId="formula" prominent onClick={onOpenFormula}><Sigma size={17} /><span>Công thức</span></ToolButton>
            <div className="studio-menu-anchor">
              <ToolButton title="Chèn bảng" active={openMenu === 'table'} ariaExpanded={openMenu === 'table'} onClick={event => toggleMenu('table', event)}><Table2 size={16} /><span>Bảng</span><ChevronDown size={12} /></ToolButton>
              {openMenu === 'table' && <div style={menuPosition} className="studio-menu" role="dialog" aria-label="Chọn kích thước bảng">
                <div className="studio-table-grid" onPointerLeave={() => setTableSize([0, 0])}>
                  {Array.from({ length: 8 * 10 }, (_, index) => {
                    const row = Math.floor(index / 10) + 1, col = (index % 10) + 1
                    return <button type="button" key={index} className={row <= tableSize[0] && col <= tableSize[1] ? 'is-active' : ''} aria-label={`Bảng ${row} × ${col}`} onPointerEnter={() => setTableSize([row, col])} onFocus={() => setTableSize([row, col])} onClick={() => insertTable(row, col)} />
                  })}
                </div>
                <p className="studio-menu-caption">{tableSize[0] ? `${tableSize[0]} hàng × ${tableSize[1]} cột` : 'Rê chuột để chọn kích thước'}</p>
                <button type="button" className="studio-menu-item" onClick={() => { setOpenMenu(null); onOpenTableLibrary() }}>Bảng từ thư viện mẫu…</button>
              </div>}
            </div>
            <ToolButton title="Chèn hình ảnh" onClick={onRequestImage}><ImagePlus size={16} /><span>Hình</span></ToolButton>
            <ToolButton title="Chèn trích dẫn (Ctrl+Shift+C)" onClick={() => onOpenReferences?.('cite')}><TextQuote size={16} /><span>Trích dẫn</span></ToolButton>
            <div className="studio-menu-anchor">
              <ToolButton title="Chèn ký tự đặc biệt" active={openMenu === 'symbols'} ariaExpanded={openMenu === 'symbols'} onClick={event => toggleMenu('symbols', event)}><Omega size={16} /></ToolButton>
              {openMenu === 'symbols' && <div style={menuPosition} className="studio-menu studio-menu-wide" role="menu" aria-label="Ký tự đặc biệt">
                <p className="studio-menu-caption">Ký tự văn bản</p>
                <div className="studio-symbol-grid">{TEXT_SYMBOLS.map(symbol => <button type="button" role="menuitem" key={symbol} onClick={() => insertSymbol(symbol)} aria-label={`Chèn ${symbol}`}>{symbol}</button>)}</div>
                <p className="studio-menu-caption">Ký hiệu toán (chèn dạng công thức)</p>
                <div className="studio-symbol-grid">{MATH_SYMBOLS.map(([symbol, latex]) => <button type="button" role="menuitem" key={latex} onClick={() => insertMathSymbol(latex)} title={latex} aria-label={`Chèn ${symbol}`}>{symbol}</button>)}</div>
              </div>}
            </div>
          </RibbonGroup>
        </div>
      </div>
  )

  const statusContent = <>
    <span className="studio-page-indicator" aria-live="polite">Trang {activePage + 1} / {pageCount}</span>
    <ZoomControls value={zoom} onChange={setZoom} label="Thu phóng bản thảo" subject="bản thảo" />
  </>

  return (
    <section className={`flex h-full min-h-0 w-full flex-col overflow-hidden ${focusMode ? 'studio-editor-focus' : ''}`} aria-label="Soạn thảo tài liệu" onKeyDown={event => {
      // Inputs, captions, IME composition and dialogs own their keyboard events.
      if (event.defaultPrevented || event.nativeEvent.isComposing || event.keyCode === 229 || event.target.closest?.('input, textarea, select, math-field') || !event.target.closest?.('.tiptap') || document.querySelector('.modal-backdrop [role="dialog"], dialog[open]')) return
      if (!readOnly && matchesShortcut(event, 'formula')) { event.preventDefault(); onOpenFormula(); return }
      if (!readOnly && matchesShortcut(event, 'clear-format')) { event.preventDefault(); clearFormatting(); return }
      if (!readOnly && matchesShortcut(event, 'find')) { event.preventDefault(); openFind(); return }
      if (!readOnly && matchesShortcut(event, 'replace')) { event.preventDefault(); openFind(true); return }
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return
      const key = event.key.toLowerCase()
      const zoomShortcuts = { '=': () => changeZoom(1), '+': () => changeZoom(1), '-': () => changeZoom(-1), 0: () => setZoom(1) }
      // Zoom stays available in read-only summary mode, like the zoom buttons.
      const shortcuts = readOnly ? zoomShortcuts : {
        k: () => { setLinkUrl(editor?.getAttributes('link').href || ''); setShowLink(true) },
        ...zoomShortcuts,
      }
      if (!shortcuts[key] || (event.shiftKey && !['+', 'k'].includes(key))) return
      event.preventDefault()
      shortcuts[key]()
    }}>
      {sourceEdited
        ? <div className="studio-source-warning"><span>PDF đang dùng source riêng. Sửa LaTeX sẽ cập nhật bản thảo; sửa bản thảo sẽ chuyển PDF sang source tự tạo. Source riêng vẫn được giữ để khôi phục.{' '}
          <strong role={sourceSyncStatus?.kind === 'error' ? 'alert' : 'status'} aria-live="polite">
            {sourceSyncStatus?.text || 'Đang khởi tạo đồng bộ từ LaTeX…'}
          </strong>
        </span><button type="button" onClick={onResetSource}>Dùng lại bản thảo</button></div>
        : sourceDraftBackupAvailable && <div className="studio-source-warning"><span>PDF đang đồng bộ với bản thảo. Source riêng trước đó vẫn được giữ lại.</span><button type="button" onClick={onRestoreSourceDraft}>Khôi phục source riêng</button></div>}
      {toolbarSlot ? createPortal(toolbar, toolbarSlot) : toolbar}
      {!readOnly && showFind && <div className="studio-inline-tools" onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setShowFind(false); editor?.view.focus() } }}><input ref={findInputRef} aria-label="Tìm trong bản thảo" placeholder="Tìm nội dung…" value={findText} onChange={event => setFindText(event.target.value)} onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); search() } }} /><input ref={replacementInputRef} aria-label="Thay bằng" placeholder="Thay bằng…" value={replacement} onChange={event => setReplacement(event.target.value)} /><button type="button" onClick={() => search()}>Tìm tiếp</button><button type="button" onClick={() => { if (editor && findText && findTextMatches(editor.state.doc, findText).some(match => match.from === editor.state.selection.from && match.to === editor.state.selection.to)) editor.chain().focus().insertContent(replacement).run(); search() }}>Thay</button><button type="button" onClick={() => search(true)}>Thay tất cả</button><span role="status">{findMessage}</span><button type="button" className="noir-inline-close" aria-label="Đóng tìm kiếm" title="Đóng tìm kiếm · Esc" onClick={() => { setShowFind(false); editor?.view.focus() }}><X size={14} /></button></div>}
      {!readOnly && showLink && <div className="studio-inline-tools" onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setShowLink(false); editor?.view.focus() } }}><input ref={linkInputRef} aria-label="Địa chỉ liên kết" placeholder="example.com hoặc email…" value={linkUrl} onChange={event => setLinkUrl(event.target.value)} onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing && linkHref) { event.preventDefault(); applyLink() } }} /><button type="button" disabled={!linkHref} title={linkUrl.trim() && !linkHref ? 'Nhập địa chỉ web (ví dụ example.com) hoặc email' : undefined} onClick={() => { applyLink() }}>Áp dụng</button><button type="button" onClick={() => { editor?.chain().focus().unsetLink().run(); setShowLink(false) }}>Gỡ liên kết</button><button type="button" className="noir-inline-close" aria-label="Đóng công cụ liên kết" title="Đóng công cụ liên kết · Esc" onClick={() => { setShowLink(false); editor?.view.focus() }}><X size={14} /></button></div>}
      {!readOnly && format.inTable && <div className="studio-inline-tools" role="toolbar" aria-label="Công cụ bảng">
        <button type="button" onClick={onOpenTableLibrary} title="Chọn kiểu bảng, căn cột, cỡ chữ, giãn dòng và xem mã LaTeX"><Table2 size={14} /> Kiểu bảng</button>
        <label className="studio-table-meta-field studio-table-meta-field-label"><span>Số</span><input aria-label="Table No." maxLength={50} defaultValue={format.tableNumber} key={`table-number-${format.tableNumber}`} onBlur={event => {
          const tableNumber = event.currentTarget.value.trim()
          if (tableNumber !== format.tableNumber) editor?.chain().updateAttributes('table', { tableNumber, caption: format.tableCaption }).run()
        }} /></label>
        <label className="studio-table-meta-field"><span>Chú thích</span><input aria-label="Chú thích bảng" placeholder="Tên bảng…" title="Chỉ nhập tiêu đề. Số bảng nhập riêng ở ô Số." maxLength={500} defaultValue={format.tableCaption} key={`table-caption-${format.tableCaption}`} onBlur={event => {
          const caption = event.currentTarget.value.trim()
          if (caption !== format.tableCaption) editor?.chain().updateAttributes('table', { tableNumber: format.tableNumber, caption }).run()
        }} /></label>
        <label className="studio-table-meta-field studio-table-meta-field-label"><span>Nhãn</span><input aria-label="Nhãn bảng LaTeX" maxLength={100} placeholder="tab:budget" defaultValue={format.tableLabel} key={`table-label-${format.tableLabel}`} onBlur={event => {
          const label = event.currentTarget.value.trim().replace(/[^A-Za-z0-9:._-]/g, '').slice(0, 100)
          if (label !== format.tableLabel) editor?.chain().updateAttributes('table', { label }).run()
        }} /></label>
        {[['left', 'Căn trái ô', AlignLeft], ['center', 'Căn giữa ô', AlignCenter], ['right', 'Căn phải ô', AlignRight]].map(([value, label, Icon]) => <button type="button" key={value} title={label} aria-label={label} onClick={() => editor.chain().focus().setCellAttribute('align', value).run()}><Icon size={14} /></button>)}
        {[['toggleHeaderRow', 'Hàng tiêu đề'], ['addRowBefore', 'Hàng trước'], ['addRowAfter', 'Hàng sau'], ['addColumnBefore', 'Cột trước'], ['addColumnAfter', 'Cột sau'], ['mergeCells', 'Gộp ô'], ['splitCell', 'Tách ô'], ['deleteRow', 'Xóa hàng'], ['deleteColumn', 'Xóa cột'], ['deleteTable', 'Xóa bảng']].map(([command, label]) => <button type="button" key={command} onClick={() => editor.chain().focus()[command]().run()}>{label}</button>)}
      </div>}

      <input ref={uploadInputRef} type="file" accept="image/*" hidden onChange={onImageChange} />
      {imageError && <div className="studio-alert" role="status">{imageError}</div>}
      <div ref={stageRef} className="studio-paper-stage min-h-0 flex-1 overflow-auto px-3 py-6 sm:px-5 sm:py-7 lg:px-6" data-navigation={navigation} onScroll={() => {
        const stage = stageRef.current
        if (!stage) return
        const page = Math.floor((stage.scrollTop / zoom + Math.min(stage.clientHeight * 0.38 / zoom, PAGE_STEP - 1)) / PAGE_STEP)
        setActivePage(Math.max(0, Math.min(pageCount - 1, page)))
      }}>
        <div ref={paperRef} style={zoom === 1 ? undefined : { zoom }} className="studio-paper mx-auto min-h-[1240px] w-full px-7 pb-24 pt-[58px] sm:px-12 lg:px-14">
          {pageBridges.map(gapIndex => <div key={gapIndex} className="studio-page-bridge" aria-hidden="true" style={{ top: gapIndex * PAGE_STEP + PAGE_HEIGHT - 1, height: PAGE_GAP + 2 }} />)}
          {settings.abstractEnabled && <div className="studio-frontmatter" aria-label="Khung đầu tài liệu">
            <div className="studio-frontmatter-title">{title}</div>
            {settings.author && <p className="studio-frontmatter-meta">{settings.author}</p>}
            {settings.date && <p className="studio-frontmatter-meta">{settings.date}</p>}
            <section className="studio-abstract-preview" aria-label={settings.abstractTitle || 'Abstract'}>
              <div className="studio-abstract-heading">{settings.abstractTitle || 'Abstract'}</div>
              {settings.abstract?.trim() ? settings.abstract.trim().split(/\n\s*\n/).map((paragraph, index) => <p key={index}>{paragraph}</p>) : <p className="studio-abstract-placeholder">Nhập nội dung Abstract trong Thiết lập tài liệu.</p>}
              <button type="button" className="studio-abstract-edit" disabled={readOnly} onClick={onEditAbstract}>Sửa Abstract</button>
            </section>
          </div>}
          <EditorContent editor={editor} />
        </div>
      </div>
      <SlashMenu editor={editor} menu={slash.menu} onApply={slash.apply} onHover={slash.setActive} />
      {statusSlot ? createPortal(statusContent, statusSlot) : !focusMode && <footer className="studio-panel-foot mono-editor-foot">{statusContent}</footer>}
    </section>
  )
}
