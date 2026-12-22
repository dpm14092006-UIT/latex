import { useRef, useState } from 'react'
import { acceptsSourceEdit } from '../../services/document/DocumentLimits.js'

export function useSourceEditing({ initialTask, store, summaryModeRef, setImageError }) {
  const [sourceDraft, setSourceDraft] = useState(() => initialTask.sourceDraft)
  const [sourceEdited, setSourceEdited] = useState(() => initialTask.sourceEdited)
  const [sourceDraftBackup, setSourceDraftBackup] = useState(() => initialTask.sourceDraftBackup)
  const [sourceSyncStatus, setSourceSyncStatus] = useState({ kind: 'idle', text: '' })
  const sourceEditedRef = useRef(sourceEdited)
  sourceEditedRef.current = sourceEdited
  const sourceDraftRef = useRef(sourceDraft)
  sourceDraftRef.current = sourceDraft
  const sourceSyncRequestRef = useRef(0)
  const lastSourceSyncRef = useRef(null)

  const updateSource = (value, effectiveLatex) => {
    if (summaryModeRef.current) return
    if (!acceptsSourceEdit(effectiveLatex, value)) {
      setImageError('Source LaTeX vượt giới hạn 800 KB. Hãy giảm nội dung trước khi biên dịch.')
      return
    }
    sourceSyncRequestRef.current += 1
    sourceEditedRef.current = true
    sourceDraftRef.current = value
    setSourceSyncStatus({ kind: 'pending', text: 'Đang cập nhật bản thảo…' })
    setSourceDraftBackup(false)
    setSourceDraft(value)
    setSourceEdited(true)
  }

  const resetSource = latex => {
    if (sourceEdited && !window.confirm('Dùng lại bản thảo? Mã LaTeX riêng sẽ được giữ để khôi phục đến khi bạn sửa mã lần tiếp theo.')) return
    sourceSyncRequestRef.current += 1
    sourceEditedRef.current = false
    setSourceSyncStatus({ kind: 'idle', text: '' })
    setSourceDraftBackup(Boolean(sourceDraftRef.current.trim()))
    setSourceEdited(false)
    store.writeText('latex-source', latex)
    store.remove('latex-source-mode')
  }

  return {
    sourceDraft, setSourceDraft, sourceEdited, setSourceEdited, sourceDraftBackup, setSourceDraftBackup,
    sourceSyncStatus, setSourceSyncStatus, sourceEditedRef, sourceDraftRef, sourceSyncRequestRef,
    lastSourceSyncRef, updateSource, resetSource,
  }
}
