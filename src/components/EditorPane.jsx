import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { EditorContent, useEditorState } from '@tiptap/react'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import { AlignCenter, AlignJustify, AlignLeft, AlignRight, Bold, ChevronDown, ImagePlus, IndentDecrease, IndentIncrease, Italic, List, ListOrdered, Omega, Redo2, TextQuote, RemoveFormatting, Sigma, Subscript, Superscript, Table2, Underline, Undo2, X } from 'lucide-react'
import { FONT_SIZES, MATH_SYMBOLS, TEXT_SYMBOLS, normalizeLinkInput } from '../services/RichTextFormats.js'
import { useTrackpadZoom } from '../hooks/useTrackpadZoom.js'
import ZoomControls, { ZOOM_LEVELS } from './ZoomControls.jsx'
import { formatShortcut, matchesShortcut, shortcutKeys } from '../services/KeyboardShortcuts.js'
import { tableCaptionParts } from '../services/TableCaptions.js'
import { findTextMatches } from '../services/TextSearch.js'
import { isSlashCommandAvailable } from '../services/SlashCommands.js'
import SlashMenu, { useSlashMenu } from './SlashMenu.jsx'

// Marks the format painter copies; links and code are content, not formatting.
const PAINTABLE_MARKS = new Set(['bold', 'italic', 'underline', 'strike', 'superscript', 'subscript', 'textStyle', 'highlight'])

const PAGE_HEIGHT = 1240
const PAGE_GAP = 36
const PAGE_STEP = PAGE_HEIGHT + PAGE_GAP
const PAGE_TOP_INSET = 58
const PAGE_BOTTOM_INSET = 96
const pagePaginationKey = new PluginKey('pagePagination')

const USABLE_PAGE_HEIGHT = PAGE_HEIGHT - PAGE_TOP_INSET - PAGE_BOTTOM_INSET
const pageOf = top => Math.max(0, Math.floor(Math.max(0, top - PAGE_TOP_INSET) / PAGE_STEP))
const pageTextStart = page => page * PAGE_STEP + PAGE_TOP_INSET
const pageTextEnd = page => page * PAGE_STEP + PAGE_HEIGHT - PAGE_BOTTOM_INSET
const roundSpace = value => Math.round(value * 10) / 10

function spacerDecoration(spacer) {
  if (spacer.kind === 'block') {
    return Decoration.node(spacer.from, spacer.to, { 'data-page-break-before': 'true', style: `--page-break-space: ${spacer.space}px` })
  }
  return Decoration.widget(spacer.from, () => {
    const element = document.createElement('span')
    element.className = 'studio-page-spacer'
    element.style.height = `${spacer.space}px`
    element.setAttribute('aria-hidden', 'true')
    element.contentEditable = 'false'
    return element
  }, { side: -1, ignoreSelection: true, key: `page-line-${spacer.from}-${spacer.space}` })
}

// Line boxes of a paragraph in paper units; KaTeX fragments overlap their line and merge into it.
function measureLines(dom, paperTop, zoom) {
  const range = document.createRange()
  range.selectNodeContents(dom)
  const rects = Array.from(range.getClientRects())
    .filter(rect => rect.height > 3)
    .map(rect => ({ top: (rect.top - paperTop) / zoom, bottom: (rect.bottom - paperTop) / zoom }))
    .sort((a, b) => a.top - b.top)
  const lines = []
  for (const rect of rects) {
    const line = lines.at(-1)
    if (line && rect.top < line.bottom - 2) line.bottom = Math.max(line.bottom, rect.bottom)
    else lines.push({ ...rect })
  }
  return lines
}

// Document position of the first character (or inline formula) laid out at or below `lineTop`.
function lineStartPosition(view, dom, lineTop, paperTop, zoom) {
  const walker = document.createTreeWalker(dom, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {
    acceptNode: node => {
      if (node.nodeType === Node.ELEMENT_NODE) {
        if (node.classList.contains('studio-page-spacer')) return NodeFilter.FILTER_REJECT
        return node.dataset.type === 'inline-math' ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP
      }
      return node.parentElement?.closest('[data-type="inline-math"]') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT
    },
  })
  const range = document.createRange()
  const topOf = (node, offset) => {
    range.setStart(node, offset)
    range.setEnd(node, offset + 1)
    const rect = Array.from(range.getClientRects()).find(item => item.height > 3)
    return rect ? (rect.top - paperTop) / zoom : -Infinity
  }
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.nodeType === Node.ELEMENT_NODE) {
      const rect = node.getBoundingClientRect()
      if ((rect.bottom - paperTop) / zoom > lineTop + 2) return view.posAtDOM(node, 0)
      continue
    }
    const length = node.textContent.length
    if (!length || topOf(node, length - 1) < lineTop - 2) continue
    let low = 0
    let high = length - 1
    while (low < high) {
      const middle = (low + high) >> 1
      if (topOf(node, middle) >= lineTop - 2) high = middle
      else low = middle + 1
    }
    // A wrapped line starts after the space that ended the previous one.
    return view.posAtDOM(node, low)
  }
  return null
}

// Word-style flow over the unspaced layout: paragraphs split between lines, other blocks move whole,
// a heading at the bottom of a page moves with the block that follows it, and blocks that cannot move
// (taller than a page) get paper painted across the gaps they cross.
function layoutPages(view, paper, zoom) {
  const paperTop = paper.getBoundingClientRect().top
  const blocks = []
  view.state.doc.forEach((node, from) => {
    const dom = view.nodeDOM(from)
    if (dom instanceof HTMLElement) blocks.push({ node, from, to: from + node.nodeSize, dom })
  })
  const spacers = []
  const bridges = new Set()
  let inserted = 0
  let contentBottom = PAGE_TOP_INSET
  const frontmatter = paper.querySelector('.studio-frontmatter')
  if (frontmatter) {
    contentBottom = (frontmatter.getBoundingClientRect().bottom - paperTop) / zoom
    for (let page = 0; page < pageOf(contentBottom); page++) bridges.add(page)
  }
  let forceBreak = false
  let heading = null
  for (let index = 0; index < blocks.length; index++) {
    const { node, from, to, dom } = blocks[index]
    const rect = dom.getBoundingClientRect()
    const naturalTop = (rect.top - paperTop) / zoom
    const height = rect.height / zoom
    const insertedBefore = inserted
    const spacerCount = spacers.length
    let top = naturalTop + inserted
    const page = pageOf(top)
    const afterPageBreak = forceBreak
    forceBreak = dom.hasAttribute('data-page-break')
    let split = false
    let movedToNextPage = false

    const crossesBottom = top + height > pageTextEnd(page) + 1
    if (top > pageTextStart(page) + 1 && (afterPageBreak || top > pageTextEnd(page) || crossesBottom)) {
      const lines = !afterPageBreak && top <= pageTextEnd(page) && node.type.name === 'paragraph' ? measureLines(dom, paperTop, zoom) : []
      if (lines.length > 1 && lines[0].bottom + inserted <= pageTextEnd(page) + 1) {
        split = true
        for (const line of lines.slice(1)) {
          const lineTop = line.top + inserted
          const linePage = pageOf(lineTop)
          if (line.bottom + inserted <= pageTextEnd(linePage) + 1) continue
          const position = lineStartPosition(view, dom, line.top, paperTop, zoom)
          if (position === null || position <= from || position >= to - 1) break
          const space = roundSpace(pageTextStart(linePage + 1) - lineTop)
          if (space <= 1) continue
          spacers.push({ kind: 'line', from: position, space })
          inserted += space
        }
      } else if (afterPageBreak || top > pageTextEnd(page) || height <= USABLE_PAGE_HEIGHT) {
        const space = roundSpace(pageTextStart(page + 1) - top)
        if (space > 1) {
          spacers.push({ kind: 'block', from, to, space })
          inserted += space
          top += space
          movedToNextPage = true
        }
      }
    }

    // Keep a heading with the block after it instead of leaving it alone at the bottom of a page.
    if (movedToNextPage && !afterPageBreak && heading && heading.page === page) {
      spacers.length = heading.spacerCount
      const headingTop = heading.naturalTop + heading.insertedBefore
      const space = roundSpace(pageTextStart(heading.page + 1) - headingTop)
      spacers.push({ kind: 'block', from: heading.from, to: heading.to, space })
      inserted = heading.insertedBefore + space
      forceBreak = false
      heading = null
      index -= 1
      continue
    }

    const bottom = naturalTop + inserted + height
    if (!split) {
      for (let gapIndex = Math.max(0, Math.floor(top / PAGE_STEP) - 1); gapIndex <= Math.floor(bottom / PAGE_STEP); gapIndex++) {
        if (top < (gapIndex + 1) * PAGE_STEP && bottom > gapIndex * PAGE_STEP + PAGE_HEIGHT) bridges.add(gapIndex)
      }
    }
    contentBottom = Math.max(contentBottom, bottom)
    heading = node.type.name === 'heading' && top > pageTextStart(pageOf(top)) + 1
      ? { from, to, naturalTop, insertedBefore, spacerCount, page: pageOf(top) }
      : null
  }
  return { spacers, bridges: Array.from(bridges).sort((a, b) => a - b), contentBottom }
}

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
  const stageRef = useRef(null)
  const paperRef = useRef(null)
  const findInputRef = useRef(null)
  const replacementInputRef = useRef(null)
  const linkInputRef = useRef(null)
  const paginationRefreshRef = useRef(null)
  const [navigation, setNavigation] = useState('scroll')
  const [pageCount, setPageCount] = useState(1)
  const [activePage, setActivePage] = useState(0)
  const [pageBridges, setPageBridges] = useState([])
  useEffect(() => { onPageCountChange?.(pageCount) }, [onPageCountChange, pageCount])
  const [showFind, setShowFind] = useState(false), [findText, setFindText] = useState(''), [replacement, setReplacement] = useState(''), [findMessage, setFindMessage] = useState('')
  const [findReplaceMode, setFindReplaceMode] = useState(false)
  useLayoutEffect(() => { if (showFind) (findReplaceMode ? replacementInputRef : findInputRef).current?.focus() }, [showFind, findReplaceMode])
  const [showLink, setShowLink] = useState(false), [linkUrl, setLinkUrl] = useState('')
  useLayoutEffect(() => { if (showLink) linkInputRef.current?.focus() }, [showLink])
  const [openMenu, setOpenMenu] = useState(null)
  const [tableSize, setTableSize] = useState([0, 0])
  const [painterMarks, setPainterMarks] = useState(null)
  const [zoom, setZoom] = useState(1)
  useTrackpadZoom(stageRef, setZoom)
  const zoomRef = useRef(1)
  zoomRef.current = zoom
  const format = useEditorState({
    editor,
    selector: ({ editor: current }) => current ? {
      fontSize: current.getAttributes('textStyle').fontSize || '',
      color: current.getAttributes('textStyle').color || '',
      highlight: current.getAttributes('highlight').color || (current.isActive('highlight') ? '#fff59d' : ''),
      superscript: current.isActive('superscript'),
      subscript: current.isActive('subscript'),
      align: ['left', 'center', 'right', 'justify'].find(value => current.isActive({ textAlign: value })) || '',
      inList: current.isActive('listItem'),
      inTable: current.isActive('table'),
      ...Object.fromEntries(['bold', 'italic', 'underline', 'strike', 'bulletList', 'orderedList', 'blockquote', 'codeBlock'].map(name => [name, current.isActive(name)])),
      paragraphStyle: [1, 2, 3].map(level => current.isActive('heading', { level }) ? `heading-${level}` : '').find(Boolean) || 'paragraph',
      tableNumber: tableCaptionParts(current.getAttributes('table')).tableNumber,
      tableCaption: tableCaptionParts(current.getAttributes('table')).caption,
      tableLabel: current.getAttributes('table').label || '',
    } : {},
  }) || {}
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


  useLayoutEffect(() => {
    if (!editor || editor.isDestroyed) return undefined
    const view = editor.view
    let paginationTimer = 0
    // Each pass reflows the whole manuscript twice. Short documents keep the
    // 100 ms cadence; long ones space passes by their measured cost so typing
    // does not stall on layout (at most about a fifth of the time is spent here).
    let paginationCost = 0

    // Page spacers are decorations: ProseMirror re-renders a block whose DOM attributes are changed by hand,
    // which silently dropped hand-set spacers and let text run into the gap between pages.
    // A block spacer pushes a whole block to the next page; a line spacer is a block-level widget placed
    // at the first character of the line that no longer fits, so a paragraph continues on the next page.
    const plugin = new Plugin({
      key: pagePaginationKey,
      state: {
        init: () => ({ spacers: [], decorations: DecorationSet.empty }),
        apply(transaction, value, _oldState, newState) {
          const spacers = transaction.getMeta(pagePaginationKey)
          if (spacers) return { spacers, decorations: DecorationSet.create(newState.doc, spacers.map(spacerDecoration)) }
          if (!transaction.docChanged) return value
          // Keep spacers in place until the next pass re-measures the edited layout.
          return { spacers: value.spacers, decorations: value.decorations.map(transaction.mapping, transaction.doc) }
        },
      },
      props: { decorations: state => pagePaginationKey.getState(state)?.decorations },
    })
    editor.registerPlugin(plugin)

    const paginate = () => {
      const paper = paperRef.current
      // Hidden (LaTeX source shown) or detached (PDF-only layout): nothing to measure.
      if (!paper || editor.isDestroyed || !view.dom.isConnected || !paper.getClientRects().length) return
      const stage = stageRef.current
      const zoom = zoomRef.current
      const scrollTop = stage?.scrollTop ?? 0
      // Measure the layout without spacers (CSS on the paper, which ProseMirror does not own), so each pass
      // starts from the natural flow instead of the previous pass's result.
      const started = performance.now()
      paper.classList.add('is-measuring-pages')
      let layout
      try {
        layout = layoutPages(view, paper, zoom)
      } finally {
        paper.classList.remove('is-measuring-pages')
        // The stage scrolls smoothly; restoring a clamped offset must not animate.
        if (stage && stage.scrollTop !== scrollTop) stage.scrollTo({ top: scrollTop, behavior: 'instant' })
        paginationCost = performance.now() - started
      }

      const current = pagePaginationKey.getState(view.state)?.spacers || []
      const unchanged = current.length === layout.spacers.length && current.every((spacer, index) => {
        const next = layout.spacers[index]
        return spacer.kind === next.kind && spacer.from === next.from && Math.abs(spacer.space - next.space) < 1
      })
      if (!unchanged) view.dispatch(view.state.tr.setMeta(pagePaginationKey, layout.spacers).setMeta('addToHistory', false))

      setPageBridges(previous => previous.length === layout.bridges.length && previous.every((value, index) => value === layout.bridges[index]) ? previous : layout.bridges)
      const nextPageCount = Math.max(1, Math.ceil((layout.contentBottom + PAGE_BOTTOM_INSET) / PAGE_STEP))
      setPageCount(nextPageCount)
      const visiblePage = stage ? Math.floor((stage.scrollTop / zoom + Math.min(stage.clientHeight * 0.38 / zoom, PAGE_STEP - 1)) / PAGE_STEP) : 0
      setActivePage(Math.max(0, Math.min(nextPageCount - 1, visiblePage)))
    }

    // A timer rather than requestAnimationFrame: Electron pauses frames for hidden or occluded windows,
    // which left a document opened in the background unpaginated until the next edit.
    const schedulePagination = () => {
      if (paginationTimer) return
      paginationTimer = window.setTimeout(() => {
        paginationTimer = 0
        paginate()
      }, Math.min(800, Math.max(100, Math.round(paginationCost * 4))))
    }
    paginationRefreshRef.current = schedulePagination
    // Measuring pages forces a full layout of the document twice (with and
    // without the page spacers). While the user types, wait for a short pause
    // like a word processor instead of re-measuring every ~100 ms; a long
    // burst still repaginates at least every 1.2 seconds.
    let typingStarted = 0
    const scheduleAfterEdit = () => {
      if (paginationTimer === -1) return
      const now = performance.now()
      if (!paginationTimer) typingStarted = now
      window.clearTimeout(paginationTimer)
      const wait = Math.min(800, Math.max(300, Math.round(paginationCost * 4)))
      paginationTimer = window.setTimeout(() => {
        paginationTimer = 0
        paginate()
      }, Math.max(0, Math.min(wait, typingStarted + 1200 - now)))
    }

    editor.on('update', scheduleAfterEdit)
    const resizeObserver = new ResizeObserver(schedulePagination)
    resizeObserver.observe(paperRef.current)
    resizeObserver.observe(view.dom)
    window.addEventListener('resize', schedulePagination)
    // KaTeX and web fonts change block heights after the first layout.
    document.fonts?.ready.then(schedulePagination)
    schedulePagination()

    return () => {
      editor.off('update', scheduleAfterEdit)
      resizeObserver.disconnect()
      window.removeEventListener('resize', schedulePagination)
      window.clearTimeout(paginationTimer)
      paginationTimer = -1
      if (paginationRefreshRef.current === schedulePagination) paginationRefreshRef.current = null
      if (!editor.isDestroyed) editor.unregisterPlugin(pagePaginationKey)
    }
  // Re-measure when zoom changes; block rects scale with it.
  }, [editor, zoom])

  useEffect(() => { paginationRefreshRef.current?.() }, [documentId, title, settings.abstractEnabled, settings.abstract, settings.abstractTitle, settings.author, settings.date])

  const goToPage = page => {
    const nextPage = Math.max(0, Math.min(pageCount - 1, page))
    stageRef.current?.scrollTo({ top: nextPage * PAGE_STEP * zoom, behavior: 'smooth' })
    setActivePage(nextPage)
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
