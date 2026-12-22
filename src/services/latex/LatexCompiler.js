import { layoutReport } from './LayoutReport.js'

function withLayout(blob, raw) {
  const report = layoutReport(raw)
  if (report) blob.layoutReport = report
  return blob
}

export class LatexCompiler {
  constructor({ desktopAPI = window.desktopAPI, fetchImpl = window.fetch.bind(window) } = {}) {
    this.desktopAPI = desktopAPI
    this.fetchImpl = fetchImpl
    this.positionsOf = new WeakMap()
  }

  async compile(source, images, signal, assets = [], fresh = false) {
    signal?.throwIfAborted()
    if (this.desktopAPI?.compileLatex) {
      const id = crypto.randomUUID()
      const abort = () => this.desktopAPI.cancelCompile?.(id)
      signal?.addEventListener('abort', abort, { once: true })
      let result
      try { result = await this.desktopAPI.compileLatex(source, images, id, assets, fresh) }
      finally { signal?.removeEventListener('abort', abort) }
      if (signal?.aborted) throw new DOMException('Compilation cancelled.', 'AbortError')
      if (!result.ok) throw Object.assign(new Error(result.error || 'Không thể biên dịch PDF.'), { status: result.status, log: result.log, line: result.line })
      return withLayout(new Blob([result.pdf], { type: 'application/pdf' }), result.layout)
    }

    const response = await this.fetchImpl('/api/compile', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ latex: source, images, assets, fresh }),
      signal,
    })

    if (!response.ok) {
      const result = await response.json().catch(() => ({}))
      throw Object.assign(new Error(result.error || 'Không thể biên dịch PDF.'), { status: response.status, log: result.log, line: result.line })
    }

    return withLayout(await response.blob(), response.headers?.get?.('X-Vietlatex-Layout'))
  }

  /** Page position of each LaTeX line of a PDF: [[line, page, y], …], or null when the backend no longer has it. */
  positions(pdf) {
    if (!this.positionsOf.has(pdf)) this.positionsOf.set(pdf, this.readPositions(pdf))
    return this.positionsOf.get(pdf)
  }

  async readPositions(pdf) {
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', await pdf.arrayBuffer()))
    const digest = Array.from(hash, byte => byte.toString(16).padStart(2, '0')).join('')
    if (this.desktopAPI) return (await this.desktopAPI.pdfPositions?.(digest))?.lines ?? null
    const response = await this.fetchImpl(`/api/positions/${digest}`)
    return response.ok ? (await response.json()).lines ?? null : null
  }
}
