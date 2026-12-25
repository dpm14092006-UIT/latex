import { useCallback } from 'react'
import { checkNotesSnapshot } from '../../services/document/DraftNotes.js'
import { exportWorkspace } from '../../services/workspace/ArchiveService.js'
import { updateWorkspaceTask } from '../../services/workspace/WorkspaceData.js'

export function useWorkspaceSnapshotActions({
  workspaceRef,
  latestWorkspaceRef,
  persistWorkspaceRef,
  saveCurrentTaskSnapshot,
  writeWorkspace,
  activeTaskId,
  editor,
  editorTaskIdRef,
  summaryModeRef,
}) {
  const saveTaskNotes = useCallback((previous, notes) => {
    const current = workspaceRef.current
    const task = current.projects.find(item => item.id === current.activeProjectId)?.tasks.find(item => item.id === activeTaskId)
    checkNotesSnapshot(task, previous)
    writeWorkspace(updateWorkspaceTask(current, current.activeProjectId, task.id, { notes, updatedAt: Date.now() }))
    return persistWorkspaceRef.current(true)
  }, [workspaceRef, activeTaskId, writeWorkspace, persistWorkspaceRef])

  const captureWorkspace = useCallback(() => {
    saveCurrentTaskSnapshot()
    return { ...latestWorkspaceRef.current, projects: workspaceRef.current.projects, activeProjectId: workspaceRef.current.activeProjectId, version: 1, savedAt: new Date().toISOString() }
  }, [saveCurrentTaskSnapshot, latestWorkspaceRef, workspaceRef])

  // The workspace including what is on screen now, without saving it. Safe to
  // call while rendering. Its identity is stable: a project review starts over
  // whenever this function changes.
  const readWorkspace = useCallback(() => {
    const latest = latestWorkspaceRef.current, current = workspaceRef.current
    const next = summaryModeRef.current ? current : updateWorkspaceTask(current, latest.activeProjectId, latest.activeTaskId, {
      title: latest.title, document: editor && editorTaskIdRef.current === latest.activeTaskId ? editor.getJSON() : latest.document,
      sourceDraft: latest.sourceDraft, sourceEdited: latest.sourceEdited, sourceDraftBackup: latest.sourceDraftBackup,
      activeDocumentTemplateId: latest.activeDocumentTemplateId, settings: latest.settings, assets: latest.assets, sourceTrusted: latest.sourceTrusted,
    })
    return { ...latest, projects: next.projects, activeProjectId: next.activeProjectId, version: 1 }
  }, [latestWorkspaceRef, workspaceRef, summaryModeRef, editor, editorTaskIdRef])

  const snapshotWorkspace = useCallback(async () => {
    if (!await persistWorkspaceRef.current?.(true)) throw new Error('Không lưu được không gian làm việc; thao tác đã dừng để bảo vệ dữ liệu.')
    if (window.desktopAPI?.backupWorkspace) await window.desktopAPI.backupWorkspace()
    else await exportWorkspace(captureWorkspace())
  }, [persistWorkspaceRef, captureWorkspace])

  return { saveTaskNotes, captureWorkspace, readWorkspace, snapshotWorkspace }
}
