import { memo, useCallback, useEffect, useRef, useState } from 'react'
import { LoaderCircle } from 'lucide-react'
import { measurePdfPlaceholder, pageScale, pdfBitmapSize } from '../../services/pdf/PdfCanvasBudget.js'

const PICK_TITLE = 'Nhấp đúp (hoặc Ctrl/⌘ + nhấp) để tới đoạn này trong bản thảo'

const PdfPageCanvas = memo(function PdfPageCanvas({ pdf, pageNumber, width, zoom, shouldRender, onRendered, onError, flash = null, mark = null, onPick = null }) {
  const canvasRef = useRef(null)
  const attachCanvas = useCallback(canvas => {
    const previous = canvasRef.current
    if (previous && previous !== canvas) { previous.width = 0; previous.height = 0 }
    canvasRef.current = canvas
  }, [])
  const [rendering, setRendering] = useState(true)
  // Whether the visible canvas already shows a page. A live recompile then
  // repaints over it instead of blanking the page and showing a spinner.
  const [painted, setPainted] = useState(false)
  const [pageSize, setPageSize] = useState({ width: 595.28, height: 841.89 })
  const measuredRef = useRef(null)
  const recordSize = useCallback(({ width, height }) => {
    measuredRef.current = { pdf, pageNumber }
    setPageSize(current => current.width === width && current.height === height ? current : { width, height })
  }, [pdf, pageNumber])

  useEffect(() => {
    if (shouldRender || !pdf) return undefined
    setPainted(false)
    if (measuredRef.current?.pdf === pdf && measuredRef.current.pageNumber === pageNumber) return undefined
    measuredRef.current = null
    return measurePdfPlaceholder(pdf, pageNumber, recordSize, onError)
  }, [pdf, pageNumber, shouldRender, recordSize, onError])

  useEffect(() => {
    if (!pdf || !width || !shouldRender) return undefined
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
        recordSize(base)
        const scale = pageScale(width, base.width, zoom)
        const viewport = page.getViewport({ scale })
        const bitmap = pdfBitmapSize(viewport, window.devicePixelRatio)
        const { ratio } = bitmap
        if (!canvasRef.current) return
        // Resizing a canvas clears it, so render off-screen and copy the finished
        // page: the previous revision stays visible until the new one is ready.
        buffer = document.createElement('canvas')
        buffer.width = bitmap.width
        buffer.height = bitmap.height
        renderTask = page.render({ canvasContext: buffer.getContext('2d', { alpha: false }), viewport, transform: [ratio, 0, 0, ratio, 0, 0], background: '#fff' })
        await renderTask.promise
        const canvas = canvasRef.current
        if (disposed || !canvas) return
        if (canvas.width !== buffer.width || canvas.height !== buffer.height) {
          // Avoid a transient bitmap combining a landscape width and a portrait height.
          canvas.width = 0
          canvas.height = buffer.height
          canvas.width = buffer.width
        }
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
  }, [pdf, pageNumber, width, zoom, shouldRender, onRendered, onError, recordSize])

  const scale = pageScale(width, pageSize.width, zoom)
  const size = { width: pageSize.width * scale, height: pageSize.height * scale, boxSizing: 'content-box' }
  const pickProps = onPick ? {
    title: PICK_TITLE,
    'data-pdf-pick': '',
    onDoubleClick: event => onPick(pageNumber, event),
    onClick: event => { if (event.ctrlKey || event.metaKey) onPick(pageNumber, event) },
  } : {}
  const markBar = mark && <span className="pdf-block-mark" style={{ top: mark.top * scale, height: mark.height * scale }} aria-hidden="true" />
  const flashBar = flash && <span key={flash.key} className="pdf-sync-flash" style={{ top: flash.top * scale, height: Math.max(flash.height * scale, 12) }} aria-hidden="true" />

  if (!shouldRender) return <div className="studio-pdf-page studio-pdf-page-placeholder" data-pdf-page={pageNumber} data-pdf-scale={scale} style={size} aria-label={`Trang ${pageNumber}`} {...pickProps}>{markBar}{flashBar}</div>

  return <div className="studio-pdf-page" data-pdf-page={pageNumber} data-pdf-scale={scale} style={size} aria-busy={rendering} {...pickProps}>
    {/* Until the new bitmap arrives, an earlier one is stretched to the new page box. */}
    <canvas ref={attachCanvas} style={{ width: size.width, height: size.height }} aria-label={`Trang ${pageNumber} của tài liệu PDF`} />
    {rendering && !painted && <span className="studio-pdf-page-loading"><LoaderCircle size={14} className="animate-spin" />Đang hiển thị trang {pageNumber}…</span>}
    {markBar}
    {flashBar}
  </div>
})

export default PdfPageCanvas
