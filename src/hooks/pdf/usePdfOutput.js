import { useEffect, useState } from 'react'
import { sameCompileInput } from '../../services/pdf/PdfCompileScheduler.js'

export function usePdfOutput({
  sourceTrusted, compileAssetError, pdfCached, pdfStale, pdfSchedulerRef, taskId,
  title, latestCompileCaptureRef, pdfUrl, showTransientNotice, setWorkspaceNotice,
}) {
  const [pdfWindowOpen, setPdfWindowOpen] = useState(false)
  const [exporting, setExporting] = useState(false)
  const exportPdf = async () => {
    if (exporting || ((!sourceTrusted || compileAssetError) && !(pdfCached && !pdfStale))) return
    const scheduler = pdfSchedulerRef.current
    const documentId = taskId
    setExporting(true)
    try {
      const filename = `${title.replace(/[\\/:*?"<>|]/g, '').trim() || 'tai-lieu'}.pdf`
      let blob
      // If editing continued during compilation, export only after the latest revision is ready.
      let current = false
      do {
        const input = latestCompileCaptureRef.current()
        if (input.id !== documentId) throw new DOMException('Đã chuyển tài liệu.', 'AbortError')
        blob = await scheduler.request(input)
        const latest = latestCompileCaptureRef.current()
        if (latest.id !== documentId) throw new DOMException('Đã chuyển tài liệu.', 'AbortError')
        if (latest.blocked && !scheduler.result?.cached) throw new Error(latest.blocked)
        current = sameCompileInput(scheduler.result?.input, latest)
      } while (!current)
      if (window.desktopAPI?.savePdf) {
        const bytes = new Uint8Array(await blob.arrayBuffer())
        const result = await window.desktopAPI.savePdf(bytes, filename)
        if (result?.saved) showTransientNotice(`Đã lưu ${result.name || filename}.`)
      } else {
        const url = URL.createObjectURL(blob)
        const anchor = window.document.createElement('a'); anchor.href = url; anchor.download = filename; anchor.click()
        window.setTimeout(() => URL.revokeObjectURL(url), 1000)
      }
    } catch (error) {
      if (error.name !== 'AbortError') {
        console.error(error)
        // A banner instead of alert(): it does not freeze the window and stays readable.
        const detail = String(error.message || 'Hãy thử lại.').replace(/^Error invoking remote method '[^']+': (?:\w*Error: )?/, '')
        setWorkspaceNotice(`Chưa thể lưu PDF. ${detail}`)
      }
    } finally {
      setExporting(false)
    }
  }
  // Second-screen PDF window (desktop): follow every new PDF while it is open.
  useEffect(() => {
    const pdfWindow = window.desktopAPI?.pdfWindow
    if (!pdfWindow) return undefined
    return pdfWindow.onClosed(() => setPdfWindowOpen(false))
  }, [])
  useEffect(() => {
    const pdfWindow = window.desktopAPI?.pdfWindow
    if (!pdfWindowOpen || !pdfWindow || !pdfUrl) return undefined
    let cancelled = false
    void fetch(pdfUrl).then(response => response.arrayBuffer()).then(bytes => { if (!cancelled) return pdfWindow.show(bytes, title) }).catch(error => { if (!cancelled) { setPdfWindowOpen(false); setWorkspaceNotice(error.message || 'Không mở được cửa sổ PDF.') } })
    return () => { cancelled = true }
  // The title follows the next PDF; re-sending on every keystroke of the title would reload the window.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pdfWindowOpen, pdfUrl])
  const togglePdfWindow = () => {
    const pdfWindow = window.desktopAPI?.pdfWindow
    if (!pdfWindow) { if (pdfUrl) window.open(pdfUrl, '_blank', 'noopener'); else setWorkspaceNotice('Chưa có PDF. Bấm Cập nhật PDF trước.'); return }
    if (pdfWindowOpen) { setPdfWindowOpen(false); void pdfWindow.close().catch(error => console.error('Không đóng được cửa sổ PDF:', error)); return }
    if (!pdfUrl) { setWorkspaceNotice('Chưa có PDF. Bấm Cập nhật PDF trước.'); return }
    setPdfWindowOpen(true)
  }
  return { exporting, exportPdf, pdfWindowOpen, togglePdfWindow }
}
