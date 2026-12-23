// The PDF side of the editor: compile scheduling, the shown PDF and its status,
// and the last PDF of each document kept on disk.
// Opening a document never compiles; see PdfCompileScheduler for the modes.
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { PDF_MODES, PdfCompileScheduler, compileInputKey, sameCompileInput } from '../../services/pdf/PdfCompileScheduler.js'

// Keeps the last compiled PDF of each document on this computer (desktop only).
async function rememberPdf(blob, input) {
  const cache = window.desktopAPI?.pdfCache
  if (!cache || !input?.id || typeof input.source !== 'string') return
  try { await cache.put(input.id, await compileInputKey(input), new Uint8Array(await blob.arrayBuffer())) } catch (error) { console.error('Không lưu được PDF gần nhất:', error) }
}

export function usePdfPipeline({ compiler, store, captureCompileInput, effectiveLatex, sourceEdited, activeTaskId, summaryMode }) {
  const [compileLog, setCompileLog] = useState('')
  const [compileErrorLine, setCompileErrorLine] = useState(null)
  const [pdfUrl, setPdfUrl] = useState('')
  const pdfBlobRef = useRef(null)
  const [pdfBlob, setPdfBlob] = useState(null)
  const [pdfCached, setPdfCached] = useState(false)
  const pdfSchedulerRef = useRef(null)
  const [pdfStale, setPdfStale] = useState(false)
  const [pdfMode, setPdfMode] = useState(() => {
    const value = store.readText('latex-pdf-batch-mode', 'idle')
    // 0.7.0: compiling while typing made machines sluggish; everyone moves to 'idle' once,
    // except people who had already chosen manual updates.
    if (store.readText('latex-pdf-idle-default-v1', '0') !== '1') return value === 'manual' ? 'manual' : 'idle'
    return PDF_MODES.includes(value) ? value : 'idle'
  })
  const [compileState, setCompileState] = useState('waiting')
  const [compileError, setCompileError] = useState('')
  const latestCompileCaptureRef = useRef(captureCompileInput)
  useLayoutEffect(() => { latestCompileCaptureRef.current = captureCompileInput }, [captureCompileInput])
  useEffect(() => {
    const scheduler = new PdfCompileScheduler({
      compile: (...args) => compiler.compile(...args),
      onState: state => {
        setPdfCached(state.cached)
        setCompileState(state.status)
        setCompileError(state.error)
        setCompileLog(state.log || (state.status === 'ready' ? state.blob?.layoutReport : '') || '')
        setCompileErrorLine(state.line)
        setPdfStale(state.stale)
        if (pdfBlobRef.current !== state.blob) {
          pdfBlobRef.current = state.blob
          setPdfBlob(state.blob || null)
          setPdfUrl(state.blob ? URL.createObjectURL(state.blob) : '')
          if (state.status === 'ready' && state.blob && !state.cached && state.input) void rememberPdf(state.blob, state.input)
        }
      },
    })
    pdfSchedulerRef.current = scheduler
    return () => { scheduler.dispose(); pdfSchedulerRef.current = null }
  }, [compiler])
  useEffect(() => {
    pdfSchedulerRef.current?.setMode(pdfMode)
    store.writeText('latex-pdf-batch-mode', pdfMode)
    store.writeText('latex-pdf-idle-default-v1', '1')
  }, [pdfMode, store])
  useEffect(() => {
    pdfSchedulerRef.current?.update(captureCompileInput())
  }, [captureCompileInput, effectiveLatex, sourceEdited])
  // Opening the app or a document no longer compiles; show its last PDF right away.
  useEffect(() => {
    const cache = window.desktopAPI?.pdfCache
    if (!cache || summaryMode) return undefined
    let disposed = false
    const taskId = activeTaskId
    const timer = window.setTimeout(async () => {
      try {
        const entry = await cache.get(taskId)
        const scheduler = pdfSchedulerRef.current
        if (disposed || !entry || !scheduler || scheduler.result) return
        const input = latestCompileCaptureRef.current()
        if (input.id !== taskId) return
        const matches = !input.blocked && entry.key === await compileInputKey(input)
        // A tab change or a completed live compile can race the async digest.
        // Never install an older restore over the newer result or another task.
        if (disposed || scheduler !== pdfSchedulerRef.current || scheduler.result || scheduler.active || scheduler.input?.id !== taskId) return
        const blob = new Blob([entry.bytes], { type: 'application/pdf' })
        if (matches && sameCompileInput(input, latestCompileCaptureRef.current())) scheduler.receiveCached(input, blob)
        else scheduler.receiveStale(blob)
      } catch (error) { console.error('Không mở được PDF gần nhất:', error) }
    }, 120)
    return () => { disposed = true; window.clearTimeout(timer) }
  }, [activeTaskId, summaryMode])
  useEffect(() => () => { if (pdfUrl) URL.revokeObjectURL(pdfUrl) }, [pdfUrl])
  return { pdfUrl, pdfBlob, pdfCached, pdfStale, pdfMode, setPdfMode, compileState, compileError, compileLog, compileErrorLine, pdfSchedulerRef, latestCompileCaptureRef }
}
