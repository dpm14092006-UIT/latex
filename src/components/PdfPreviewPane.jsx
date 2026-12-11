import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Sigma, ChevronDown, ChevronLeft, ChevronRight, LoaderCircle, RefreshCw } from 'lucide-react'
import PopoverMenu from './PopoverMenu.jsx'
import { PDF_MODE_OPTIONS } from '../services/PdfCompileScheduler.js'
import ZoomControls from './ZoomControls.jsx'
import { useTrackpadZoom } from '../hooks/useTrackpadZoom.js'
import { buildPageText, findBestMatch, itemAtOffset, textAroundPoint } from '../services/PdfTextSync.js'
import '../pdf-sync.css'

const PICK_TITLE = 'Nhấp đúp (hoặc Ctrl/⌘ + nhấp) để tới đoạn này trong bản thảo'
const FLASH_MS = 1200

function pageScale(width, baseWidth, zoom) {
  return Math.max(.1, Math.min((width - 40) / baseWidth, 1.5)) * zoom
}

// pdf.js Util.transform: the item's text matrix in viewport (CSS px, top-left) space.
function multiplyTransform(m1, m2) {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ]
}

// Text items of one page at scale 1, as boxes with a top-left origin.
async function extractPageText(pdf, pageNumber) {
  const page = await pdf.getPage(pageNumber)
  const viewport = page.getViewport({ scale: 1 })
  const content = await page.getTextContent()
  const items = []
  for (const item of content.items) {
    if (typeof item.str !== 'string') continue
    const tx = multiplyTransform(viewport.transform, item.transform)
    const height = Math.hypot(tx[2], tx[3]) || Math.abs(item.height) || 10
    // pdf.js places the baseline at tx[5]; the glyph box rises about 0.8 em above it.
    items.push({ str: item.str, hasEOL: Boolean(item.hasEOL), x: tx[4], y: tx[5] - height * .8, width: Math.abs(item.width || 0), height })
  }
  return { width: viewport.width, height: viewport.height, items, ...buildPageText(items) }
}

const PdfPageCanvas = memo(function PdfPageCanvas({ pdf, pageNumber, width, zoom, shouldRender, onRendered, onError, flash = null, onPick = null }) {
  const canvasRef = useRef(null)
  const [rendering, setRendering] = useState(true)
  // Whether the visible canvas already shows a page. A live recompile then
  // repaints over it instead of blanking the page and showing a spinner.
  const [painted, setPainted] = useState(false)
  const [pageSize, setPageSize] = useState({ width: 595.28, height: 841.89 })

  useEffect(() => {
    if (!shouldRender) setPainted(false)
  }, [shouldRender])

  useEffect(() => {
    if (!pdf || !width) return undefined
    let disposed = false
    let renderTask
    let buffer
    setRendering(true)
    async function render() {
      let page
      try {
        page = await pdf.getPage(pageNumber)
        if (disposed) return
        const base = page.getViewport({ scale: 1 })
        setPageSize(current => current.width === base.width && current.height === base.height ? current : { width: base.width, height: base.height })
        if (!shouldRender) return
        const scale = Math.max(.1, Math.min((width - 40) / base.width, 1.5)) * zoom
        const viewport = page.getViewport({ scale })
        const ratio = Math.min(window.devicePixelRatio || 1, 2)
        if (!canvasRef.current) return
        // Resizing a canvas clears it, so render off-screen and copy the finished
        // page: the previous revision stays visible until the new one is ready.
        buffer = document.createElement('canvas')
        buffer.width = Math.ceil(viewport.width * ratio)
        buffer.height = Math.ceil(viewport.height * ratio)
        renderTask = page.render({ canvasContext: buffer.getContext('2d', { alpha: false }), viewport, transform: [ratio, 0, 0, ratio, 0, 0], background: '#fff' })
        await renderTask.promise
        const canvas = canvasRef.current
        if (disposed || !canvas) return
        if (canvas.width !== buffer.width) canvas.width = buffer.width
        if (canvas.height !== buffer.height) canvas.height = buffer.height
        canvas.style.width = `${viewport.width}px`
        canvas.style.height = `${viewport.height}px`
        canvas.getContext('2d', { alpha: false }).drawImage(buffer, 0, 0)
        setPainted(true)
        setRendering(false)
        onRendered()
      } catch (cause) {
        if (!disposed) { setRendering(false); onError(cause, pdf) }
      } finally {
        page?.cleanup()
        // Release the bitmap now instead of waiting for garbage collection.
        if (buffer) { buffer.width = 0; buffer.height = 0 }
      }
    }
    render()
    return () => { disposed = true; renderTask?.cancel() }
  }, [pdf, pageNumber, width, zoom, shouldRender, onRendered, onError])

  const scale = pageScale(width, pageSize.width, zoom)
  const size = { width: pageSize.width * scale, height: pageSize.height * scale, boxSizing: 'content-box' }
  const pickProps = onPick ? {
    title: PICK_TITLE,
    'data-pdf-pick': '',
    onDoubleClick: event => onPick(pageNumber, event),
    onClick: event => { if (event.ctrlKey || event.metaKey) onPick(pageNumber, event) },
  } : {}
  const flashBar = flash && <span key={flash.key} className="pdf-sync-flash" style={{ top: flash.top * scale, height: Math.max(flash.height * scale, 12) }} aria-hidden="true" />

  if (!shouldRender) return <div className="studio-pdf-page studio-pdf-page-placeholder" data-pdf-page={pageNumber} style={size} aria-label={`Trang ${pageNumber}`} {...pickProps}>{flashBar}</div>

  return <div className="studio-pdf-page" data-pdf-page={pageNumber} style={size} aria-busy={rendering} {...pickProps}>
    {/* Until the new bitmap arrives, an earlier one is stretched to the new page box. */}
    <canvas ref={canvasRef} style={{ width: size.width, height: size.height }} aria-label={`Trang ${pageNumber} của tài liệu PDF`} />
    {rendering && !painted && <span className="studio-pdf-page-loading"><LoaderCircle size={14} className="animate-spin" />Đang hiển thị trang {pageNumber}…</span>}
    {flashBar}
  </div>
})

async function findLastImagePage(pdf, imageOperators) {
  for (let pageNumber = pdf.numPages; pageNumber >= 1; pageNumber -= 1) {
    const page = await pdf.getPage(pageNumber)
    try {
      const { fnArray = [] } = await page.getOperatorList()
      if (fnArray.some(operator => imageOperators.has(operator))) return pageNumber
    } finally {
      page.cleanup()
    }
  }
  return 0
}

function PdfViewer({ src, imageCount, imageFocusKey, imageSyncWarning, controlsCollapsed = false, apiRef, onPdfPick }) {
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
  const [zoom, setZoom] = useState(1)
  useTrackpadZoom(canvasStageRef, setZoom)
  const [navigation, setNavigation] = useState('scroll')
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

  // Per-document cache of extracted page text (a new PDF object starts empty).
  const textCacheRef = useRef(new WeakMap())
  const getPageText = useCallback((document, number) => {
    let pages = textCacheRef.current.get(document)
    if (!pages) { pages = new Map(); textCacheRef.current.set(document, pages) }
    if (!pages.has(number)) {
      pages.set(number, extractPageText(document, number).catch(cause => { pages.delete(number); throw cause }))
    }
    return pages.get(number)
  }, [])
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
          void findLastImagePage(document, imageOperators).then(imagePage => {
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
      if (loadedPdfRef.current === pdf) loadedPdfRef.current = null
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
    let pages
    try {
      pages = await Promise.all(Array.from({ length: document.numPages }, (_, index) => getPageText(document, index + 1)))
    } catch {
      return false
    }
    if (document !== loadedPdfRef.current) return false
    const match = findBestMatch(pages.map(page => page.text), snippet, { nearPage: latestRef.current.pageNumber })
    if (!match) return false
    const page = pages[match.pageIndex]
    const first = page.items[itemAtOffset(page.itemStarts, page.map[match.index] ?? 0)]
    const last = page.items[itemAtOffset(page.itemStarts, page.map[match.index + match.length - 1] ?? 0)]
    const top = first ? first.y : 0
    const bottom = last ? Math.max(last.y + last.height, top + (first?.height || 12)) : top + 12
    // A match running over many lines only needs its start marked.
    const height = Math.min(bottom - top, (first?.height || 12) * 3)
    setPageNumber(match.page)
    setFlash({ page: match.page, top, height, key: Date.now() })
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const stage = canvasStageRef.current
      const target = stage?.querySelector(`[data-pdf-page="${match.page}"]`)
      if (!stage || !target) return
      const scale = pageScale(latestRef.current.width, page.width, latestRef.current.zoom)
      const pageTop = target.getBoundingClientRect().top - stage.getBoundingClientRect().top + stage.scrollTop + target.clientTop
      stage.scrollTo({ top: Math.max(0, pageTop + top * scale - stage.clientHeight * .3), behavior: 'smooth' })
    }))
    return true
  }, [getPageText])

  const handlePick = useCallback(async (number, event) => {
    const document = loadedPdfRef.current
    const element = event.currentTarget
    if (!document || !element || !latestRef.current.onPdfPick) return
    const bounds = element.getBoundingClientRect()
    const localX = event.clientX - bounds.left - element.clientLeft
    const localY = event.clientY - bounds.top - element.clientTop
    const boxWidth = element.clientWidth
    let page
    try { page = await getPageText(document, number) } catch { return }
    if (document !== loadedPdfRef.current || !boxWidth) return
    const ratio = page.width / boxWidth
    const snippet = textAroundPoint(page.items, localX * ratio, localY * ratio)
    if (snippet) latestRef.current.onPdfPick?.(snippet)
  }, [getPageText])

  useEffect(() => {
    if (!apiRef) return undefined
    apiRef.current = { page: pageNumber, pageCount: pdf?.numPages || 0, goToPage: navigateToPage, findText }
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
      {visiblePages.map(number => <PdfPageCanvas key={number} pdf={pdf} pageNumber={number} width={width} zoom={zoom} shouldRender={navigation === 'page' || Math.abs(number - pageNumber) <= 1} onRendered={onPageRendered} onError={onPageError} flash={flash?.page === number ? flash : null} onPick={onPdfPick ? handlePick : null} />)}
      </div>
      {error && <p className="studio-alert" role="alert">Không hiển thị được PDF: {error}</p>}
    </div>
  </div>
}

export default function PdfPreviewPane({
  compileState,
  pdfStale,
  pdfShared = false,
  pdfMode,
  onPdfModeChange,
  compileBlocked,
  onUpdate,
  compileError,
  pdfUrl,
  images = [],
  imageFocusKey,
  imageSyncWarning = '',
  compileLog = '',
  apiRef,
  onPdfPick,
}) {
  const statusLabel = compileState === 'compiling' ? 'Đang cập nhật…' : compileState === 'error' ? 'Cần kiểm tra' : compileState === 'blocked' ? 'Chờ xác nhận' : pdfStale ? 'Có thay đổi chưa cập nhật' : compileState === 'ready' ? (pdfShared ? 'Đã nhận qua đồng bộ' : 'Đã khớp bản thảo') : 'Chưa tạo'
  const statusTone = compileState === 'ready' && !pdfStale ? 'ready' : compileState === 'error' ? 'error' : compileState === 'compiling' ? 'busy' : 'idle'
  const loadingTitle = compileState === 'error' ? 'Chưa tạo được PDF' : compileState === 'compiling' ? 'Đang tạo PDF' : 'PDF chưa được tạo'
  const loadingDescription = compileState === 'error'
    ? 'Kiểm tra thông báo lỗi rồi chỉnh sửa tài liệu.'
    : 'Tiếp tục soạn thảo; công thức hiển thị ngay trong bản thảo. Bấm Cập nhật khi cần xem bản in.'
  const currentMode = PDF_MODE_OPTIONS.find(([id]) => id === pdfMode) || PDF_MODE_OPTIONS[0]

  return (
    <section className="relative flex h-full min-h-0 w-full flex-col overflow-hidden" aria-label="Bản PDF xem trước">
      <div className="studio-panel-head pdf-head">
        <div className="studio-panel-title">
          <h2>PDF</h2>
          <span className="studio-panel-status" data-tone={statusTone} role="status">{statusLabel}</span>
        </div>
        <div className="studio-panel-actions">
          <PopoverMenu testId="pdf-mode" className="pdf-mode" label="Cách cập nhật PDF" title={currentMode[2]} align="end" items={PDF_MODE_OPTIONS.map(([id, label, hint]) => ({ testId: `pdf-mode-${id}`, label, hint: id === pdfMode ? '✓' : '', current: id === pdfMode, run: () => onPdfModeChange(id), title: hint }))}>{currentMode[1]}<ChevronDown size={12} /></PopoverMenu>
          <button type="button" data-testid="pdf-update" className="btn btn--icon btn--ghost" aria-label="Cập nhật PDF ngay" title={compileState === 'compiling' ? 'Xếp bản mới nhất' : 'Cập nhật PDF ngay'} onClick={onUpdate} disabled={compileBlocked}><RefreshCw size={15} className={compileState === 'compiling' ? 'animate-spin' : undefined} /></button>
        </div>
      </div>
      {compileLog && <details className="studio-compile-log"><summary>Nhật ký biên dịch</summary><pre>{compileLog}</pre></details>}

      {compileError && <div className="studio-alert max-h-28 overflow-auto" role="alert"><code>{compileError}</code></div>}
      {imageSyncWarning && <div className="studio-alert" role="alert">{imageSyncWarning}</div>}
      <div className="min-h-0 flex-1 overflow-hidden">
        {pdfUrl ? (
          <PdfViewer src={pdfUrl} imageCount={images.length} imageFocusKey={imageFocusKey} imageSyncWarning={imageSyncWarning} apiRef={apiRef} onPdfPick={onPdfPick} />
        ) : (
          <div className="studio-empty studio-pdf-canvas">
            <div className="studio-empty-mark"><Sigma size={24} /></div>
            <strong>{loadingTitle}</strong>
            <span>{loadingDescription}</span>
            <button type="button" className="btn btn--solid" onClick={onUpdate} disabled={compileBlocked || compileState === 'compiling'}>{compileState === 'compiling' ? 'Đang tạo bản in…' : 'Tạo bản xem trước'}</button>
          </div>
        )}
      </div>
    </section>
  )
}
