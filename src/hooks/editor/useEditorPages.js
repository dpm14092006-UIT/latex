import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useTrackpadZoom } from '../app/useTrackpadZoom.js'
import { PAGE_STEP, PAGE_BOTTOM_INSET } from '../../editor/PageLayout.js'
import { PageMeasure } from '../../editor/PageMeasure.js'
import { createPageSpacersPlugin, removePageSpacers } from '../../editor/PageSpacers.js'

// Width of a two-column sheet: 516 pt of text at 1.56 px per point, and its margins.
const COLUMN_SHEET = 861

export function useEditorPages({ editor, documentId, title, settings, twoColumn = false, part = 'body', onPageCountChange }) {
  const stageRef = useRef(null)
  const paperRef = useRef(null)
  const paginationRefreshRef = useRef(null)
  const [pageCount, setPageCount] = useState(1)
  const [activePage, setActivePage] = useState(0)
  const [pageBridges, setPageBridges] = useState([])
  useEffect(() => { onPageCountChange?.(pageCount) }, [onPageCountChange, pageCount])
  const [zoomLevel, setZoom] = useState(1)
  useTrackpadZoom(stageRef, setZoom)
  // Two columns keep their line breaks at any window size: a narrow window shrinks the sheet instead.
  const [stageWidth, setStageWidth] = useState(COLUMN_SHEET)
  useLayoutEffect(() => {
    const stage = stageRef.current
    if (!twoColumn || !stage) return undefined
    const read = () => {
      const { paddingLeft, paddingRight } = getComputedStyle(stage)
      setStageWidth(stage.clientWidth - parseFloat(paddingLeft) - parseFloat(paddingRight))
    }
    const observer = new ResizeObserver(read)
    observer.observe(stage)
    read()
    return () => observer.disconnect()
  }, [twoColumn])
  const zoom = zoomLevel * (twoColumn && stageWidth > 0 ? Math.round(Math.max(0.5, Math.min(1, stageWidth / COLUMN_SHEET)) * 100) / 100 : 1)
  const zoomRef = useRef(1)
  zoomRef.current = zoom
  const twoColumnRef = useRef(twoColumn)
  twoColumnRef.current = twoColumn
  useLayoutEffect(() => {
    if (!editor || editor.isDestroyed) return undefined
    const view = editor.view
    let paginationTimer = 0
    // A pass that renders every paragraph costs several frames on a long
    // manuscript. Short documents keep the 100 ms cadence; long ones space
    // passes by their measured cost so typing does not stall on layout.
    let paginationCost = 0
    let full = true
    const pages = new PageMeasure(view, { getPaper: () => paperRef.current, getStage: () => stageRef.current, getZoom: () => zoomRef.current, isTwoColumn: () => twoColumnRef.current })
    editor.registerPlugin(createPageSpacersPlugin())

    const paginate = () => {
      const paper = paperRef.current
      // Hidden (LaTeX source shown) or detached (PDF-only layout): nothing to measure.
      if (!paper || editor.isDestroyed || !view.dom.isConnected || !paper.getClientRects().length) return
      const stage = stageRef.current
      const zoom = zoomRef.current
      const started = performance.now()
      const layout = pages.run(full)
      full = false
      paginationCost = performance.now() - started

      setPageBridges(previous => previous.length === layout.bridges.length && previous.every((value, index) => value === layout.bridges[index]) ? previous : layout.bridges)
      const nextPageCount = Math.max(1, Math.ceil((layout.contentBottom + PAGE_BOTTOM_INSET) / PAGE_STEP))
      setPageCount(nextPageCount)
      const visiblePage = stage ? Math.floor((stage.scrollTop / zoom + Math.min(stage.clientHeight * 0.38 / zoom, PAGE_STEP - 1)) / PAGE_STEP) : 0
      setActivePage(Math.max(0, Math.min(nextPageCount - 1, visiblePage)))
    }

    // A timer rather than requestAnimationFrame: Electron pauses frames for hidden or occluded windows,
    // which left a document opened in the background unpaginated until the next edit.
    const schedulePagination = (needs = 'full') => {
      if (needs !== 'quick') full = true
      if (needs === 'now') { window.clearTimeout(paginationTimer); paginationTimer = 0; paginate(); return }
      if (paginationTimer) return
      paginationTimer = window.setTimeout(() => {
        paginationTimer = 0
        if (!full && !editor.isDestroyed) full = pages.editNeeds() === 'full'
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
      pages.noteEdit()
      const now = performance.now()
      if (!paginationTimer) typingStarted = now
      window.clearTimeout(paginationTimer)
      const wait = Math.min(800, Math.max(300, Math.round(paginationCost * 4)))
      paginationTimer = window.setTimeout(() => {
        paginationTimer = 0
        if (editor.isDestroyed) return
        const needs = full ? 'full' : pages.editNeeds()
        if (!needs) return
        full = needs === 'full'
        paginate()
      }, Math.max(0, Math.min(wait, typingStarted + 1200 - now)))
    }

    editor.on('update', scheduleAfterEdit)
    const resizeObserver = new ResizeObserver(() => {
      const needs = pages.resizeNeeds()
      if (needs) schedulePagination(needs)
    })
    resizeObserver.observe(paperRef.current)
    resizeObserver.observe(view.dom)
    const onWindowResize = () => schedulePagination()
    window.addEventListener('resize', onWindowResize)
    // KaTeX can load after the initial fonts.ready, changing only a formula's
    // scroll width. ResizeObserver cannot see that change.
    const onFontsLoaded = () => schedulePagination()
    document.fonts?.addEventListener('loadingdone', onFontsLoaded)
    schedulePagination()

    return () => {
      editor.off('update', scheduleAfterEdit)
      resizeObserver.disconnect()
      document.fonts?.removeEventListener('loadingdone', onFontsLoaded)
      window.removeEventListener('resize', onWindowResize)
      window.clearTimeout(paginationTimer)
      paginationTimer = -1
      if (paginationRefreshRef.current === schedulePagination) paginationRefreshRef.current = null
      pages.destroy()
      if (!editor.isDestroyed) removePageSpacers(editor)
    }
  }, [editor])

  // The page ends of the tab just left must not show in the one opened.
  useLayoutEffect(() => { paginationRefreshRef.current?.('now') }, [part])
  useEffect(() => { paginationRefreshRef.current?.() }, [zoom, documentId, title, twoColumn, settings.abstractEnabled, settings.abstract, settings.author, settings.date])

  const goToPage = page => {
    const nextPage = Math.max(0, Math.min(pageCount - 1, page))
    stageRef.current?.scrollTo({ top: nextPage * PAGE_STEP * zoom, behavior: 'smooth' })
    setActivePage(nextPage)
  }
  return { stageRef, paperRef, pageCount, activePage, setActivePage, pageBridges, goToPage, zoom, zoomLevel, setZoom }
}
