import { useCallback, useDeferredValue, useEffect, useMemo } from 'react'
import { editorSnapshot } from '../workspace/useWorkspacePersistence.js'
import { assetBudgetError, bytesToBase64 } from '../../services/workspace/ProjectAssets.js'
import { bibtexForCompile, parseBibtex, resolveCitationStyle } from '../../services/citations/Bibliography.js'
import { CITATION_REFRESH } from '../../services/document/AcademicNodes.js'
import { toLatex } from '../../services/latex/DocumentSerializer.js'
import { reconcileSource } from '../editor/useSourceConversion.js'
import { estimateSourcePages } from '../../services/pdf/PdfCompileScheduler.js'

// One result shared by preview and immediate export. A task/settings/template
// change replaces the cache. Never retain all previous documents or titles.
export function createSerializer(templateSource, settings) {
  let previous
  return (doc, title) => {
    if (previous && previous.doc === doc && previous.title === title) return previous.value
    const value = toLatex(doc, title, templateSource, settings)
    previous = { doc, title, value }
    return value
  }
}

// The deferred snapshot is for display. Explicit export and sync must read
// live editor state, even before the next deferred render.
export function useCompileInput({
  editor, docData, title, templateSource, settings, assets, compilation, taskId, editorPageCount,
  sourceTrusted, sourceEdited, sourceEditedRef, sourceDraftRef, openReferencesDialogRef,
}) {
  const current = useMemo(() => ({ taskId, docData, title }), [taskId, docData, title])
  const deferred = useDeferredValue(current)
  // Never reconcile images from a previous task into a newly opened source.
  const { docData: deferredDocData, title: deferredTitle } = deferred.taskId === taskId ? deferred : current
  const serialize = useMemo(() => createSerializer(templateSource, settings), [templateSource, settings])
  const serialization = useMemo(() => serialize(deferredDocData, deferredTitle), [serialize, deferredDocData, deferredTitle])
  const citationStyle = resolveCitationStyle(settings.citationStyle, templateSource)
  const compileAssets = useMemo(() => settings.bibliography.trim()
    ? [...assets.filter(asset => asset.filename.toLowerCase() !== 'references.bib'), { filename: 'references.bib', data: bytesToBase64(new TextEncoder().encode(bibtexForCompile(settings.bibliography, citationStyle))) }]
    : assets, [assets, settings.bibliography, citationStyle])
  // Citation labels in the editor follow the reference list and style; refresh them when either changes.
  const citationEntries = useMemo(() => parseBibtex(settings.bibliography), [settings.bibliography])
  useEffect(() => {
    const storage = editor?.storage.citation
    if (!storage || editor.isDestroyed) return
    storage.entries = citationEntries
    storage.style = citationStyle
    storage.onOpen = target => openReferencesDialogRef.current?.('cite', target?.keys ? target : null)
    editor.view.dispatch(editor.state.tr.setMeta(CITATION_REFRESH, true).setMeta('addToHistory', false))
  }, [editor, citationEntries, citationStyle, openReferencesDialogRef])
  const compileAssetError = useMemo(() => compilation?.errors.length ? compilation.errors.join(' ') : assetBudgetError(compileAssets), [compileAssets, compilation])
  const captureCompileInput = useCallback(({ trusted = sourceTrusted } = {}) => {
    // Manual update/export reads the editor itself, not its deferred 120 ms snapshot.
    // ProseMirror documents are immutable: while the editor state is unchanged the
    // previous serialization is reused (this runs on every snapshot, deferred
    // render and sync tick, and a long manuscript takes a while to serialize).
    const live = serialize(editor && !editor.isDestroyed ? editorSnapshot(editor) : docData, title)
    const source = sourceEditedRef.current
      ? reconcileSource(sourceDraftRef.current, live.images, live.imageAnchors).source
      : live.latex
    return {
      id: taskId, source, images: live.images, assets: compileAssets,
      pageCount: sourceEdited ? estimateSourcePages(source) : editorPageCount,
      blocked: !trusted ? 'Source nhập từ ngoài đang chờ bạn xác nhận tin cậy.'
        : compileAssetError ? `Không thể biên dịch với cấu hình tài nguyên hiện tại. ${compileAssetError}` : '',
    }
  }, [editor, docData, title, serialize, taskId, compileAssets, sourceTrusted, sourceEdited, compileAssetError, editorPageCount, sourceDraftRef, sourceEditedRef])
  return { deferredDocData, serialization, compileAssets, compileAssetError, captureCompileInput }
}
