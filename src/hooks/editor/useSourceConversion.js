import { useEffect, useState } from 'react'
import { readLatexSource } from '../../services/exchange/WordDocument.js'
import { isValidDocument } from '../../services/document/DocumentData.js'
import { matchingConversion } from '../../services/document/ConversionGuard.js'
import { normalizeDocumentContent } from '../../services/document/RichTextFormats.js'
import { reconcileEditorImagesIntoLatexSource } from '../../services/latex/DocumentSerializer.js'

// Most source edits contain no managed images. Avoid a full regex scan of
// the entire source in both preview and conversion on each such keystroke.
export function reconcileSource(source, images, anchors) {
  if (!images.length && !source.includes('%<vietlatex:editor-image')) return { source, unplacedImages: [] }
  return reconcileEditorImagesIntoLatexSource(source, images, anchors)
}

// A task switch or a manual edit invalidates any in-flight conversion.
export function useSourceConversion({
  taskId, editor, sourceEdited, sourceDraft, assets, images, imageAnchors,
  sourceSyncRequestRef, sourceEditedRef, lastSourceSyncRef, docSnapshotVersionRef, docSnapshotTimerRef,
  setSourceSyncStatus, setSourceDraft, setDocData, setTitle, setSettings,
}) {
  const [imageSourceWarning, setImageSourceWarning] = useState('')
  useEffect(() => {
    const requestId = ++sourceSyncRequestRef.current
    if (!sourceEdited || !sourceDraft.trim() || !editor || editor.isDestroyed) {
      lastSourceSyncRef.current = null
      setSourceSyncStatus({ kind: 'idle', text: '' })
      return undefined
    }
    const previous = matchingConversion(lastSourceSyncRef.current, taskId, sourceDraft, editor.state.doc, assets)
    if (previous) {
      setSourceSyncStatus(previous)
      return undefined
    }
    if (lastSourceSyncRef.current?.doc !== editor.state.doc) lastSourceSyncRef.current = null

    setSourceSyncStatus({ kind: 'pending', text: 'Đang cập nhật bản thảo…' })
    const timer = window.setTimeout(async () => {
      try {
        const result = await readLatexSource(sourceDraft, images, assets)
        if (requestId !== sourceSyncRequestRef.current || !sourceEditedRef.current || editor.isDestroyed) return
        if (!isValidDocument(result.document)) throw new Error('Nội dung LaTeX chưa thể chuyển thành bản thảo.')
        docSnapshotVersionRef.current += 1
        window.clearTimeout(docSnapshotTimerRef.current)
        docSnapshotTimerRef.current = 0
        const document = normalizeDocumentContent(result.document)
        const applied = editor.chain().setMeta('addToHistory', false).setContent(document, { emitUpdate: false, errorOnInvalidContent: true }).run()
        if (!applied) throw new Error('Không thể áp dụng nội dung đã chuyển đổi.')
        setDocData(document)
        if (result.title) setTitle(result.title)
        setSettings(current => {
          const metadata = result.metadata
          const next = {
            ...current,
            author: metadata.author,
            date: metadata.date,
            abstractEnabled: metadata.abstractEnabled,
            abstract: metadata.abstract,
            ...(metadata.abstractTitle ? { abstractTitle: metadata.abstractTitle } : {}),
          }
          return Object.keys(next).every(key => next[key] === current[key]) ? current : next
        })
        const details = result.warnings.slice(0, 3).join('; ')
        const syncStatus = {
          kind: result.warnings.length ? 'warning' : 'ready',
          text: result.warnings.length ? `Đã cập nhật bản thảo; một số phần được giản lược: ${details}` : 'Bản thảo đã được cập nhật từ LaTeX.',
        }
        lastSourceSyncRef.current = { taskId, sourceDraft, status: syncStatus, doc: editor.state.doc, assets }
        setSourceSyncStatus(syncStatus)
      } catch (error) {
        if (requestId !== sourceSyncRequestRef.current || !sourceEditedRef.current || editor.isDestroyed) return
        const detail = String(error?.message || 'Không thể đọc source LaTeX.').replace(/\s+/gu, ' ').slice(0, 180)
        setSourceSyncStatus({ kind: 'error', text: `Chưa cập nhật bản thảo: ${detail}` })
      }
    }, 700)
    return () => window.clearTimeout(timer)
  }, [taskId, editor, sourceEdited, sourceDraft, images, assets, sourceSyncRequestRef, sourceEditedRef, lastSourceSyncRef,
    docSnapshotVersionRef, docSnapshotTimerRef, setSourceSyncStatus, setDocData, setTitle, setSettings])
  useEffect(() => {
    if (!sourceEdited) {
      setImageSourceWarning('')
      return
    }
    const result = reconcileSource(sourceDraft, images, imageAnchors)
    setImageSourceWarning(result.unplacedImages.length
      ? `Không thể xác định vị trí của ${result.unplacedImages.join(', ')} trong Source riêng vì không tìm thấy đoạn văn bản quanh ảnh. Ảnh vẫn ở bản thảo nhưng chưa được đưa vào PDF. Hãy khôi phục source tự sinh hoặc thêm \\includegraphics tại vị trí mong muốn.`
      : '')
    if (result.source !== sourceDraft) setSourceDraft(result.source)
  }, [sourceEdited, sourceDraft, images, imageAnchors, setSourceDraft])
  return imageSourceWarning
}
