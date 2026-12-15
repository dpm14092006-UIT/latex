import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import { useTrackpadZoom } from './useTrackpadZoom.js'
import { layoutPages, PAGE_STEP, PAGE_BOTTOM_INSET } from '../editor/PageLayout.js'

const pagePaginationKey = new PluginKey('pagePagination')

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

export function useEditorPages({ editor, documentId, title, settings, onPageCountChange }) {
  const stageRef = useRef(null)
  const paperRef = useRef(null)
  const paginationRefreshRef = useRef(null)
  const [navigation, setNavigation] = useState('scroll')
  const [pageCount, setPageCount] = useState(1)
  const [activePage, setActivePage] = useState(0)
  const [pageBridges, setPageBridges] = useState([])
  useEffect(() => { onPageCountChange?.(pageCount) }, [onPageCountChange, pageCount])
  const [zoom, setZoom] = useState(1)
  useTrackpadZoom(stageRef, setZoom)
  const zoomRef = useRef(1)
  zoomRef.current = zoom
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
  }, [editor])

  useEffect(() => { paginationRefreshRef.current?.() }, [zoom, documentId, title, settings.abstractEnabled, settings.abstract, settings.abstractTitle, settings.author, settings.date])

  const goToPage = page => {
    const nextPage = Math.max(0, Math.min(pageCount - 1, page))
    stageRef.current?.scrollTo({ top: nextPage * PAGE_STEP * zoom, behavior: 'smooth' })
    setActivePage(nextPage)
  }
  return { stageRef, paperRef, navigation, setNavigation, pageCount, activePage, setActivePage, pageBridges, goToPage, zoom, setZoom }
}
