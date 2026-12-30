import { useCallback, useEffect, useRef } from 'react'
import { createWorkspaceChanges } from '../../services/workspace/WorkspaceChanges.js'
import { updateWorkspaceTask, writeWorkspaceData } from '../../services/workspace/WorkspaceData.js'

// ProseMirror replaces the root node on every document edit. Selection and
// decoration updates reuse it. Hold only the latest JSON per live editor,
// never a JSON tree for every node retained in the undo history. Blocks that did
// not change keep their JSON object, which is how a save finds the changed ones.
const snapshots = new WeakMap()
export function editorSnapshot(editor) {
  const doc = editor.state.doc
  const cached = snapshots.get(editor)
  if (cached?.doc === doc) return cached.json
  const json = (cached && documentJson(doc, cached)) || editor.getJSON()
  snapshots.set(editor, { doc, json })
  return json
}

/** `doc.toJSON()` with the blocks of an earlier state it still has, or null without any. */
export function documentJson(doc, earlier) {
  const old = earlier.doc.content.content, blocks = doc.content.content, known = earlier.json.content
  if (!old?.length || !blocks?.length || known?.length !== old.length) return null
  const shorter = Math.min(old.length, blocks.length)
  let start = 0, end = 0
  while (start < shorter && old[start] === blocks[start]) start += 1
  while (end < shorter - start && old[old.length - 1 - end] === blocks[blocks.length - 1 - end]) end += 1
  return { ...doc.copy().toJSON(), content: [
    ...known.slice(0, start),
    ...blocks.slice(start, blocks.length - end).map(block => block.toJSON()),
    ...known.slice(known.length - end),
  ] }
}

const SAVE_FAILED = 'Không thể lưu tiến trình trên máy. Hãy kiểm tra dung lượng ổ đĩa rồi thử lại.'

// Catch up once if typing continued during the write. If still dirty, leave
// the window open so that the last edit cannot be silently discarded.
export async function flushBeforeClose(persistRef, dirtyRef) {
  if (!await persistRef.current(true)) return false
  if (dirtyRef.current && !await persistRef.current(false)) return false
  return !dirtyRef.current
}

// Serialize native writes and always read the live task when each queued save begins.
export function useWorkspacePersistence({
  store, workspace, workspaceRef, editor, editorTaskIdRef, activeTaskId, contentStamp,
  title, docData, sourceDraft, sourceEdited, sourceDraftBackup, theme, customTemplates, documentTemplates,
  activeDocumentTemplateId, mode, activeTab, settings, assets, sourceTrusted, setSaved, setLastSavedAt, setImageError,
}) {
  const latestWorkspaceRef = useRef(null)
  latestWorkspaceRef.current = {
    version: 1,
    activeProjectId: workspace.activeProjectId,
    activeTaskId,
    title,
    document: docData,
    sourceDraft,
    sourceEdited,
    sourceDraftBackup,
    theme,
    customTemplates,
    documentTemplates,
    activeDocumentTemplateId,
    mode,
    activeTab,
    settings, assets, sourceTrusted,
  }
  const workspaceRevisionRef = useRef(0)
  const workspaceDirtyRef = useRef(false)
  // Editor updates can keep deferring docData. Invalidate a pending write
  // immediately and let the next scheduled save read the live editor.
  const markEditorChanged = useCallback(() => {
    workspaceRevisionRef.current += 1
    workspaceDirtyRef.current = true
  }, [])
  const workspaceWriteQueueRef = useRef(Promise.resolve())
  const preferences = useRef({})
  const changesRef = useRef(null)
  changesRef.current ??= createWorkspaceChanges()
  const persistWorkspaceRef = useRef(null)
  persistWorkspaceRef.current = force => {
    const save = async () => {
      if (!force && !workspaceDirtyRef.current) return true
      const revision = workspaceRevisionRef.current
      const latest = latestWorkspaceRef.current
      const current = workspaceRef.current
      const project = current.projects.find(item => item.id === latest.activeProjectId)
      const task = project?.tasks.find(item => item.id === latest.activeTaskId)
      const snapshot = project && task ? updateWorkspaceTask(current, project.id, task.id, {
        title: latest.title,
        document: editor && !editor.isDestroyed && editorTaskIdRef.current === task.id ? editorSnapshot(editor) : latest.document,
        sourceDraft: latest.sourceDraft,
        sourceEdited: latest.sourceEdited,
        sourceDraftBackup: latest.sourceDraftBackup,
        activeDocumentTemplateId: latest.activeDocumentTemplateId,
        settings: latest.settings, assets: latest.assets, sourceTrusted: latest.sourceTrusted,
        ...contentStamp(),
      }) : current
      workspaceRef.current = snapshot
      // Documents, assets, source and bibliography already belong to tasks.
      // Never serialize a second copy of the active manuscript at the root.
      const workspace = {
        version: 1, activeTaskId: latest.activeTaskId, mode: latest.mode, activeTab: latest.activeTab,
        theme: latest.theme, customTemplates: latest.customTemplates, documentTemplates: latest.documentTemplates,
        projects: snapshot.projects,
        activeProjectId: snapshot.activeProjectId,
        savedAt: new Date().toISOString(),
      }
      let nativeSaved = false
      if (window.desktopAPI?.saveWorkspace) {
        try { nativeSaved = (await changesRef.current.save(workspace, window.desktopAPI.saveWorkspace))?.saved === true }
        catch (error) { console.error('Không thể ghi bản sao tiến trình cục bộ:', error) }
      }
      const preference = (key, value, json = true) => {
        if (preferences.current[key] === value) return true
        const saved = json ? store.writeJson(key, value) : store.writeText(key, value)
        if (saved) preferences.current[key] = value
        return saved
      }
      const localSaved = [
        nativeSaved || writeWorkspaceData(store, { projects: workspace.projects, activeProjectId: workspace.activeProjectId, savedAt: workspace.savedAt }),
        preference('latex-theme', workspace.theme, false),
        preference('latex-custom-templates', workspace.customTemplates),
        preference('latex-document-templates', workspace.documentTemplates),
      ].every(Boolean)
      const persisted = window.desktopAPI?.saveWorkspace ? nativeSaved : localSaved
      if (revision === workspaceRevisionRef.current) {
        workspaceDirtyRef.current = !persisted
        setSaved(persisted)
        if (persisted) setLastSavedAt(new Date())
        // A later save that works takes its own warning down, never another one.
        setImageError(current => persisted ? (current === SAVE_FAILED ? '' : current) : SAVE_FAILED)
      }
      return persisted
    }
    const pending = workspaceWriteQueueRef.current.catch(() => false).then(save)
    workspaceWriteQueueRef.current = pending
    return pending
  }
  useEffect(() => {
    markEditorChanged()
    setSaved(false)
    const timer = window.setTimeout(() => { void persistWorkspaceRef.current?.(false) }, 300)
    return () => window.clearTimeout(timer)
  }, [title, docData, sourceDraft, sourceEdited, sourceDraftBackup, theme, customTemplates, documentTemplates, activeDocumentTemplateId, mode, activeTab, workspace, settings, assets, sourceTrusted, setSaved, markEditorChanged])
  useEffect(() => {
    const interval = window.setInterval(() => {
      if (workspaceDirtyRef.current) void persistWorkspaceRef.current?.(false)
    }, 1500)
    const flush = () => { void persistWorkspaceRef.current?.(true) }
    const visibility = () => { if (document.visibilityState === 'hidden') flush() }
    window.addEventListener('pagehide', flush)
    document.addEventListener('visibilitychange', visibility)
    const unregisterClose = window.desktopAPI?.onFlushBeforeClose(async () => {
      try {
        const saved = await flushBeforeClose(persistWorkspaceRef, workspaceDirtyRef)
        window.desktopAPI.completeClose(saved)
      } catch (error) {
        console.error('Không thể hoàn tất lần lưu trước khi đóng:', error)
        window.desktopAPI.completeClose(false)
      }
    })
    return () => {
      window.clearInterval(interval)
      window.removeEventListener('pagehide', flush)
      document.removeEventListener('visibilitychange', visibility)
      unregisterClose?.()
    }
  }, [])
  return { latestWorkspaceRef, persistWorkspaceRef, markEditorChanged }
}
