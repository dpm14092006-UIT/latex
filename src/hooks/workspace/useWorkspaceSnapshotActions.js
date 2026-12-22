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

  const snapshotWorkspace = useCallback(async () => {
    if (!await persistWorkspaceRef.current?.(true)) throw new Error('Không lưu được workspace; thao tác đã dừng để bảo vệ dữ liệu.')
    if (window.desktopAPI?.backupWorkspace) await window.desktopAPI.backupWorkspace()
    else await exportWorkspace(captureWorkspace())
  }, [persistWorkspaceRef, captureWorkspace])

  return { saveTaskNotes, captureWorkspace, snapshotWorkspace }
}
