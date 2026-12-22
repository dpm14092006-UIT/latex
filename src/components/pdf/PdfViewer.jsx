import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, LoaderCircle } from 'lucide-react'
import PdfPageCanvas from './PdfPageCanvas.jsx'
import ZoomControls from '../shared/ZoomControls.jsx'
import { useTrackpadZoom } from '../../hooks/app/useTrackpadZoom.js'
import { itemAtOffset, textAroundPoint } from '../../services/pdf/PdfTextSync.js'
import { createPdfTextIndex } from '../../services/pdf/PdfPageText.js'
import { pageScale } from '../../services/pdf/PdfCanvasBudget.js'
import '../../styles/pdf-sync.css'
const FLASH_MS = 1200

async function findLastImagePage(pdf, imageOperators, signal) {
  for (let pageNumber = pdf.numPages; pageNumber >= 1; pageNumber -= 1) {
    if (signal.aborted) return 0
    const page = await pdf.getPage(pageNumber)
    try {
      if (signal.aborted) return 0
      const { fnArray = [] } = await page.getOperatorList()
      if (fnArray.some(operator => imageOperators.has(operator))) return pageNumber
    } finally {
      page.cleanup()
    }
  }
  return 0
}

export default function PdfViewer({ src, imageCount, imageFocusKey, imageSyncWarning, controlsCollapsed = false, apiRef, onPdfPick, mark = null, onDocument, fitted = false }) {
  const containerRef = useRef(null)
  const canvasStageRef = useRef(null)
  const pageStackRef = useRef(null)
  const pendingImagePageRef = useRef(null)
  const focusedImageKeyRef = useRef(imageFocusKey)
  const imageFocusRequestRef = useRef({ imageCount, imageFocusKey })
  imageFocusRequestRef.current = { imageCount, imageFocusKey }
  const [pdf, setPdf] = useState(null)
  const [pageNumber, setPageNumber] = useState(1)
  const [width, setWidth] = useState(0)
  const [chosenZoom, setZoom] = useState(1)
  useTrackpadZoom(canvasStageRef, setZoom)
  const [chosenNavigation, setNavigation] = useState('scroll')
  // Laid over the draft page the PDF keeps that page's width and scroll position.
  const zoom = fitted ? 1 : chosenZoom
  const navigation = fitted ? 'scroll' : chosenNavigation
  const [error, setError] = useState('')
  const [rendering, setRendering] = useState(true)
  const [imageMissing, setImageMissing] = useState(false)
  const onPageRendered = useCallback(() => {
    const stage = canvasStageRef.current
    if (!stage || navigation !== 'scroll') return
    const pages = pageStackRef.current?.children
    if (!pages?.length) return
    const viewportY = stage.getBoundingClientRect().top + stage.clientHeight * .4
    let low = 0
    let high = pages.length - 1
    while (low <= high) {
      const middle = (low + high) >> 1
      const bounds = pages[middle].getBoundingClientRect()
      const center = (bounds.top + bounds.bottom) / 2
      if (center < viewportY) low = middle + 1
      else high = middle - 1
    }
    const candidates = [high, low].filter(index => index >= 0 && index < pages.length)
    let bestPage = null
    let bestDistance = Infinity
    for (const index of candidates) {
      const bounds = pages[index].getBoundingClientRect()
      const distance = viewportY < bounds.top ? bounds.top - viewportY : viewportY > bounds.bottom ? viewportY - bounds.bottom : 0
      if (distance < bestDistance) {
        bestDistance = distance
        bestPage = index + 1
      }
    }
    if (bestPage) setPageNumber(current => current === bestPage ? current : bestPage)
  }, [navigation])
  // A new PDF destroys the previous document while its pages may still be rendering; their
  // "destroyed" rejections arrive after the reload cleared the error and must not be shown.
  const loadedPdfRef = useRef(null)
  const onPageError = useCallback((cause, source) => {
    if (source === loadedPdfRef.current) setError(cause.message || 'Không thể dựng trang PDF.')
  }, [])

  const textIndexRef = useRef(null)
  const searchId = useRef(0)
  const [flash, setFlash] = useState(null)
  useEffect(() => {
    if (!flash) return undefined
    const timer = setTimeout(() => setFlash(null), FLASH_MS + 100)
    return () => clearTimeout(timer)
  }, [flash])
  const latestRef = useRef({})
  latestRef.current = { pageNumber, width, zoom, onPdfPick }

  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)))
    if (containerRef.current) observer.observe(containerRef.current)
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    let disposed = false
    let task
    let handedOff = false
    const controller = new AbortController()
    const { imageCount: imageCountAtLoad, imageFocusKey: imageFocusKeyAtLoad } = imageFocusRequestRef.current
    const shouldFocusImage = imageCountAtLoad > 0 && focusedImageKeyRef.current !== imageFocusKeyAtLoad
    pendingImagePageRef.current = null
    // The previous revision stays on screen (and keeps its scroll position)
    // until this one has loaded; live updates no longer flash an empty pane.
    setError('')
    if (imageCountAtLoad === 0 || shouldFocusImage) setImageMissing(false)
    setRendering(true)
    async function load() {
      try {
        const pdfjs = await import('pdfjs-dist')
        const worker = await import('pdfjs-dist/build/pdf.worker.min.mjs?url')
        if (disposed) return
        pdfjs.GlobalWorkerOptions.workerSrc = worker.default
        const response = await fetch(src, { signal: controller.signal })
        const data = new Uint8Array(await response.arrayBuffer())
        if (disposed) return
        task = pdfjs.getDocument({ data })
        const document = await task.promise
        if (disposed) return

        // From here the document belongs to the displayed-PDF effect below,
        // which destroys it once a newer revision replaces it.
        handedOff = true
        loadedPdfRef.current = document
        textIndexRef.current = createPdfTextIndex(document)
        setPdf(document)
        setPageNumber(number => Math.min(number, document.numPages))
        setRendering(false)
        if (shouldFocusImage) {
          const imageOperators = new Set([
            pdfjs.OPS.paintImageMaskXObject,
            pdfjs.OPS.paintImageMaskXObjectGroup,
            pdfjs.OPS.paintImageXObject,
            pdfjs.OPS.paintInlineImageXObject,
            pdfjs.OPS.paintInlineImageXObjectGroup,
            pdfjs.OPS.paintImageXObjectRepeat,
            pdfjs.OPS.paintImageMaskXObjectRepeat,
          ])
          void findLastImagePage(document, imageOperators, controller.signal).then(imagePage => {
            if (disposed) return
            focusedImageKeyRef.current = imageFocusKeyAtLoad
            if (!imagePage) {
              setImageMissing(true)
              return
            }
            pendingImagePageRef.current = imagePage
            setPageNumber(imagePage)
          }).catch(cause => {
            if (!disposed) setError(cause.message || 'Không thể xác định trang chứa ảnh.')
          })
        }
      } catch (cause) { if (!disposed) { setError(cause.message); setRendering(false) } }
    }
    load()
    return () => { disposed = true; controller.abort(); if (!handedOff) void task?.destroy() }
  }, [src])

  // Destroy each displayed revision after its replacement has been committed
  // (its pages' render tasks are cancelled first), and on unmount.
  useEffect(() => {
    if (!pdf) return undefined
    return () => {
      if (loadedPdfRef.current === pdf) {
        loadedPdfRef.current = null
        textIndexRef.current = null
      }
      // pdf.js destroys a document (and its worker) through its loading task.
      void pdf.loadingTask?.destroy().catch(() => {})
    }
  }, [pdf])

  useEffect(() => {
    const pageNumberToShow = pendingImagePageRef.current
    if (!pdf || navigation !== 'scroll' || pageNumberToShow === null) return undefined
    const frame = requestAnimationFrame(() => {
      const stage = canvasStageRef.current
      const target = stage?.querySelector(`[data-pdf-page="${pageNumberToShow}"]`)
      if (!stage || !target) return
      const paddingTop = Number.parseFloat(getComputedStyle(stage).paddingTop) || 0
      const top = target.getBoundingClientRect().top - stage.getBoundingClientRect().top + stage.scrollTop - paddingTop
      stage.scrollTo({ top: Math.max(0, top), behavior: 'smooth' })
      pendingImagePageRef.current = null
    })
    return () => cancelAnimationFrame(frame)
  }, [pdf, navigation, pageNumber])

  useEffect(() => {
    if (navigation === 'page') canvasStageRef.current?.scrollTo({ top: 0 })
  }, [navigation])

  const navigateToPage = page => {
    searchId.current++
    const nextPage = Math.max(1, Math.min(pdf?.numPages || 1, page))
    setPageNumber(nextPage)
    if (navigation === 'scroll') {
      requestAnimationFrame(() => {
        const stage = canvasStageRef.current
        const target = stage?.querySelector(`[data-pdf-page="${nextPage}"]`)
        if (!stage || !target) return
        const paddingTop = Number.parseFloat(getComputedStyle(stage).paddingTop) || 0
        const top = target.getBoundingClientRect().top - stage.getBoundingClientRect().top + stage.scrollTop - paddingTop
        stage.scrollTo({ top: Math.max(0, top), behavior: 'smooth' })
      })
    }
  }

  const findText = useCallback(async snippet => {
    const document = loadedPdfRef.current
    if (!document || !String(snippet || '').trim()) return false
    const id = ++searchId.current
    const isCurrent = () => id === searchId.current && document === loadedPdfRef.current
    let result
    try {
      result = await textIndexRef.current.find(snippet, latestRef.current.pageNumber, isCurrent)
    } catch {
      return isCurrent() ? false : null
    }
    // A superseded search must not trigger fallback navigation either.
    if (!isCurrent()) return null
    if (!result) return false
    const { page, match } = result
    const first = page.items[itemAtOffset(page.itemStarts, page.map[match.index] ?? 0)]
    const last = page.items[itemAtOffset(page.itemStarts, page.map[match.index + match.length - 1] ?? 0)]
    const top = first ? first.y : 0
    const bottom = last ? Math.max(last.y + last.height, top + (first?.height || 12)) : top + 12
    // A match running over many lines only needs its start marked.
    const height = Math.min(bottom - top, (first?.height || 12) * 3)
    setPageNumber(match.page)
    setFlash({ page: match.page, top, height, key: Date.now() })
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (!isCurrent()) return
      const stage = canvasStageRef.current
      const target = stage?.querySelector(`[data-pdf-page="${match.page}"]`)
      if (!stage || !target) return
      const scale = pageScale(latestRef.current.width, page.width, latestRef.current.zoom)
      const pageTop = target.getBoundingClientRect().top - stage.getBoundingClientRect().top + stage.scrollTop + target.clientTop
      stage.scrollTo({ top: Math.max(0, pageTop + top * scale - stage.clientHeight * .3), behavior: 'smooth' })
    }))
    return true
  }, [])

  const handlePick = useCallback(async (number, event) => {
    const document = loadedPdfRef.current
    const element = event.currentTarget
    if (!document || !element || !latestRef.current.onPdfPick) return
    const bounds = element.getBoundingClientRect()
    const localX = event.clientX - bounds.left - element.clientLeft
    const localY = event.clientY - bounds.top - element.clientTop
    const boxWidth = element.clientWidth
    let page
    try { page = await textIndexRef.current.getPage(number) } catch { return }
    if (document !== loadedPdfRef.current || !boxWidth) return
    const ratio = page.width / boxWidth
    const snippet = textAroundPoint(page.items, localX * ratio, localY * ratio)
    if (snippet) latestRef.current.onPdfPick?.(snippet)
  }, [])

  useEffect(() => { onDocument?.(pdf); return () => onDocument?.(null) }, [pdf, onDocument])

  // Puts a point of the document `offset` pixels below the top of the pane.
  const placeAt = ({ page, top }, offset, behavior = 'instant') => {
    if (navigation === 'page') setPageNumber(page)
    const stage = canvasStageRef.current
    const target = stage?.querySelector(`[data-pdf-page="${page}"]`)
    if (!target) return false
    const pageTop = target.getBoundingClientRect().top - stage.getBoundingClientRect().top + stage.scrollTop + target.clientTop
    stage.scrollTo({ top: pageTop + top * Number(target.dataset.pdfScale) - offset, behavior })
    return true
  }
  const placeUnder = offset => {
    const stage = canvasStageRef.current
    if (!stage) return null
    const y = stage.getBoundingClientRect().top + offset
    for (const target of stage.querySelectorAll('[data-pdf-page]')) {
      const bounds = target.getBoundingClientRect()
      if (bounds.bottom >= y) return { page: Number(target.dataset.pdfPage), top: Math.max(0, y - bounds.top) / Number(target.dataset.pdfScale) }
    }
    return null
  }

  useEffect(() => {
    if (!apiRef) return undefined
    apiRef.current = { page: pageNumber, pageCount: pdf?.numPages || 0, goToPage: navigateToPage, findText, placeAt, placeUnder, scroller: canvasStageRef.current }
    return () => { apiRef.current = null }
  })

  const allPageNumbers = useMemo(() => Array.from({ length: pdf?.numPages || 0 }, (_, index) => index + 1), [pdf?.numPages])
  const visiblePages = navigation === 'scroll' ? allPageNumbers : pdf ? [pageNumber] : []

  return <div className="studio-pdf-viewer" ref={containerRef}>
    <div className="studio-pdf-controls" hidden={controlsCollapsed}>
      <div className="studio-pdf-page-controls"><button type="button" aria-label="Trang trước" disabled={!pdf || pageNumber <= 1} onClick={() => navigateToPage(pageNumber - 1)}><ChevronLeft size={16} /></button><span>Trang <b>{pageNumber}</b> / {pdf?.numPages || '…'}</span><button type="button" aria-label="Trang tiếp" disabled={!pdf || pageNumber >= pdf.numPages} onClick={() => navigateToPage(pageNumber + 1)}><ChevronRight size={16} /></button></div>
      <div className="studio-pdf-view-controls">
        <div className="studio-pdf-modes" role="group" aria-label="Cách xem PDF">
          <button type="button" onClick={() => setNavigation('scroll')} aria-pressed={navigation === 'scroll'}>Cuộn</button>
          <button type="button" onClick={() => setNavigation('page')} aria-pressed={navigation === 'page'}>Từng trang</button>
        </div>
        <ZoomControls
          className="studio-pdf-zoom-controls"
          value={zoom}
          onChange={setZoom}
          label="Thu phóng PDF"
          subject="PDF"
          fitLabel="Vừa chiều rộng"
        />
      </div>
    </div>
    {imageMissing && !imageSyncWarning && <p className="studio-alert" role="status">Bản thảo có ảnh nhưng PDF không có trang chứa ảnh. Hãy kiểm tra LaTeX source và biên dịch lại.</p>}
    <div ref={canvasStageRef} className="studio-pdf-canvas" data-navigation={navigation} aria-label="Các trang PDF" aria-busy={rendering} onScroll={onPageRendered}>
      {rendering && !pdf && <span className="studio-pdf-loading" role="status"><LoaderCircle size={14} className="animate-spin" />Đang hiển thị trang…</span>}
      <div ref={pageStackRef} className="studio-pdf-page-stack">
      {visiblePages.map(number => <PdfPageCanvas key={number} pdf={pdf} pageNumber={number} width={width} zoom={zoom} shouldRender={navigation === 'page' || Math.abs(number - pageNumber) <= 1} onRendered={onPageRendered} onError={onPageError} flash={flash?.page === number ? flash : null} mark={mark?.page === number ? mark : null} onPick={onPdfPick ? handlePick : null} />)}
      </div>
      {error && <p className="studio-alert" role="alert">Không hiển thị được PDF: {error}</p>}
    </div>
  </div>
}

