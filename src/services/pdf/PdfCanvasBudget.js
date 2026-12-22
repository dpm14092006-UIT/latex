// Three mounted pages, each with a visible canvas and a replacement buffer.
// Budget RGBA backing stores, not CSS dimensions or the exported PDF.
export const PDF_CANVAS_BYTES = 96 * 1024 * 1024
const PIXELS_PER_BITMAP = PDF_CANVAS_BYTES / (3 * 2 * 4)
const MAX_EDGE = 8192

export function pageScale(width, baseWidth, zoom) {
  return Math.max(.1, Math.min((width - 40) / baseWidth, 1.5)) * zoom
}

export function pdfBitmapSize({ width, height }, deviceScale) {
  if (![width, height].every(value => Number.isFinite(value) && value > 0)) {
    throw new Error('Kích thước trang PDF không hợp lệ.')
  }
  const ratio = Math.min(deviceScale || 1, 2, MAX_EDGE / Math.max(width, height), Math.sqrt(PIXELS_PER_BITMAP / width / height))
  const pixelsWide = Math.max(1, Math.ceil(width * ratio))
  const pixelsHigh = Math.max(1, Math.min(Math.ceil(height * ratio), Math.floor(PIXELS_PER_BITMAP / pixelsWide)))
  return { width: pixelsWide, height: pixelsHigh, ratio: Math.min(ratio, pixelsHigh / height) }
}

// Mixed-size documents need exact placeholder heights, including off screen.
// Limit background pdf.js requests, while visible pages always load directly.
const queues = new WeakMap()
export function measurePdfPlaceholder(pdf, number, onSize, onError) {
  let queue = queues.get(pdf)
  if (!queue) {
    queue = { active: 0, pending: new Set() }
    queues.set(pdf, queue)
  }
  let disposed = false
  async function measure() {
    queue.active++
    try {
      const page = await pdf.getPage(number)
      if (!disposed) onSize(page.getViewport({ scale: 1 }))
    } catch (cause) {
      if (!disposed) onError(cause, pdf)
    } finally {
      queue.active--
      pump(queue)
    }
  }
  queue.pending.add(measure)
  pump(queue)
  return () => { disposed = true; queue.pending.delete(measure) }
}

function pump(queue) {
  while (queue.active < 4 && queue.pending.size) {
    const measure = queue.pending.values().next().value
    queue.pending.delete(measure)
    void measure()
  }
}
