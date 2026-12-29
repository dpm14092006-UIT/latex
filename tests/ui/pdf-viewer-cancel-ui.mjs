/* global window, document */
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import { PDF_CANVAS_BYTES } from '../../src/services/pdf/PdfCanvasBudget.js'

const mockPdf = '\0mock-pdfjs-module'
const mockWorker = '\0mock-pdf-worker-module'
const pdfjsMock = {
  name: 'pdf-viewer-cancel-mock',
  enforce: 'pre',
  resolveId(source) {
    if (source === 'pdfjs-dist/legacy/build/pdf.mjs') return mockPdf
    if (source === 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url') return mockWorker
  },
  load(id) {
    if (id === mockWorker) return `export default 'mock-worker.js'`
    if (id !== mockPdf) return
    return `
      export const GlobalWorkerOptions = {}
      export const OPS = {}
      function mockPage(pageNumber) {
        globalThis.__pdfPageRequests.push(pageNumber)
        return {
          getViewport: ({ scale }) => ({ width: 595.28 * scale, height: 841.89 * scale }),
          cleanup: () => {},
          render({ canvasContext }) {
            let resolveRender, rejectRender, settled = false
            const promise = new Promise((resolve, reject) => { resolveRender = resolve; rejectRender = reject })
            const bitmap = canvasContext.canvas
            const entry = { pageNumber, cancelled: false, bitmap, pixels: bitmap.width * bitmap.height }
            globalThis.__pdfRenderTasks.push(entry)
            const task = {
              promise,
              cancel() {
                if (settled) return
                settled = true
                entry.cancelled = true
                const error = new Error('render cancelled')
                error.name = 'RenderingCancelledException'
                rejectRender(error)
              },
            }
            if (pageNumber > 2) setTimeout(() => {
              if (settled) return
              settled = true
              resolveRender()
            }, 20)
            return task
          },
        }
      }
      export function getDocument() {
        globalThis.__pdfPageRequests = []
        const document = {
          numPages: 12,
          loadingTask: { destroy: async () => {} },
          getPage: async pageNumber => mockPage(pageNumber),
        }
        return { promise: Promise.resolve(document), destroy: document.loadingTask.destroy }
      }
    `
  },
}

const server = await createServer({
  plugins: [pdfjsMock],
  server: { host: '127.0.0.1', port: 0, watch: null },
})
await server.listen()
let browser
try {
  browser = await chromium.launch()
  const page = await browser.newPage({ viewport: { width: 1000, height: 900 }, deviceScaleFactor: 2 })
  page.setDefaultTimeout(20000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto(server.resolvedUrls.local[0] + 'tests/fixtures/pdf-viewer-cancel.html')
  await page.waitForFunction(() => window.__pdfApiRef?.current && document.querySelectorAll('[data-pdf-page]').length === 12)
  await page.waitForFunction(() => window.__pdfRenderTasks.filter(task => task.pageNumber <= 2).length >= 2)
  await page.waitForFunction(() => new Set(window.__pdfPageRequests).size === 12)
  const initialRequests = await page.evaluate(() => window.__pdfPageRequests.length)
  await page.locator('select[aria-label="Thu phóng PDF"]').selectOption('2')
  await page.waitForFunction(() => window.__pdfRenderTasks.length >= 4)
  const zoom = await page.evaluate(start => ({
    requests: window.__pdfPageRequests.slice(start),
    pixels: window.__pdfRenderTasks.slice(-2).map(task => task.pixels),
  }), initialRequests)
  assert.deepEqual(zoom.requests.sort(), [1, 2], 'zoom only reloads visible pages')
  assert.ok(zoom.pixels.every(pixels => pixels > 0 && pixels * 6 * 4 <= PDF_CANVAS_BYTES))

  await page.evaluate(() => window.__pdfApiRef.current.goToPage(8))
  await page.waitForFunction(() => window.__pdfRenderTasks.filter(task => task.cancelled).length >= 4)
  await page.waitForFunction(() => document.querySelector('.studio-pdf-page[data-pdf-page="8"] canvas'))

  const result = await page.evaluate(() => ({
    cancelledPages: window.__pdfRenderTasks.filter(task => task.cancelled).map(task => task.pageNumber).sort(),
    releasedBuffers: window.__pdfRenderTasks.filter(task => task.cancelled && !task.bitmap.width && !task.bitmap.height).length,
    renderedPages: [...document.querySelectorAll('.studio-pdf-page canvas')].map(canvas => Number(canvas.closest('[data-pdf-page]').dataset.pdfPage)),
    placeholders: document.querySelectorAll('.studio-pdf-page-placeholder').length,
  }))
  assert.deepEqual(result.cancelledPages, [1, 1, 2, 2])
  assert.equal(result.releasedBuffers, 4, 'cancelled render buffers should be zero-sized')
  assert.deepEqual(result.renderedPages, [7, 8, 9])
  assert.equal(result.placeholders, 9)
  assert.deepEqual(errors, [])

  console.log('PDF viewer passed: high-DPI zoom, visible-only page requests, cancellation and canvas budget.')
} finally {
  await browser?.close()
  await server.close()
}
