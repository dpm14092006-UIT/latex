import { useEffect, useRef } from 'react'
import { updateWorkspaceTask } from '../../services/workspace/WorkspaceData.js'
import { sameCompileInput } from '../../services/pdf/PdfCompileScheduler.js'
import { workspaceRecords, sameRecord, rebaseSyncWorkspace } from '../../services/sync/LanSyncData.js'

const receivedPdfs = status => [status, ...(status?.projectSync || [])].map(item => item?.pdfRevision || 0).join()

export function useWorkspaceSync({
  latestWorkspaceRef, workspaceRef, summaryModeRef, editor, editorTaskIdRef, sharedPdfCaptureRef,
  publishPdfRef, latestCompileCaptureRef, pdfSchedulerRef, persistWorkspaceRef, activateWorkspace,
  setWorkspaceNotice, setSyncStatus, setDocumentTemplates, setCustomTemplates, setSharedPdfRevision, canApply,
}) {
  const syncBusyRef = useRef(null)
  const syncCanApplyRef = useRef(true)
  const syncActionRef = useRef(null)
  const receivedPdfsRef = useRef('')
  const captureForSync = () => {
    const latest = latestWorkspaceRef.current, current = workspaceRef.current
    const next = !summaryModeRef.current ? updateWorkspaceTask(current, latest.activeProjectId, latest.activeTaskId, {
      title: latest.title, document: editor && editorTaskIdRef.current === latest.activeTaskId ? editor.getJSON() : latest.document,
      sourceDraft: latest.sourceDraft, sourceEdited: latest.sourceEdited, sourceDraftBackup: latest.sourceDraftBackup,
      activeDocumentTemplateId: latest.activeDocumentTemplateId, settings: latest.settings, assets: latest.assets, sourceTrusted: latest.sourceTrusted,
    }) : current
    return { ...latest, projects: next.projects, activeProjectId: next.activeProjectId, version: 1 }
  }
  sharedPdfCaptureRef.current = captureForSync
  publishPdfRef.current = async (blob, input) => {
    if (!window.desktopAPI?.publishSyncPdf || !sameCompileInput(input, latestCompileCaptureRef.current())) return
    try {
      const bytes = new Uint8Array(await blob.arrayBuffer())
      if (!sameCompileInput(input, latestCompileCaptureRef.current())) return
      const published = await window.desktopAPI.publishSyncPdf(captureForSync(), input, bytes)
      const result = pdfSchedulerRef.current?.result
      if (result?.blob === blob) result.sha256 = published.sha256
      void syncActionRef.current?.('auto')
    } catch (error) { setWorkspaceNotice(`Bản PDF đã biên dịch; chưa đưa vào đồng bộ: ${error.message}`) }
  }
  syncCanApplyRef.current = canApply
  syncActionRef.current = async (action, value) => {
    if (action === 'auto' && !syncCanApplyRef.current) return
    if (syncBusyRef.current) {
      if (action === 'auto') return
      await syncBusyRef.current
      return syncActionRef.current?.(action, value)
    }
    if (!window.desktopAPI?.exchangeSync) return
    let finishSync
    syncBusyRef.current = new Promise(resolve => { finishSync = resolve })
    try {
      let status = await window.desktopAPI.syncStatus()
      setSyncStatus(status)
      if (action === 'auto' && status.mode === 'off' && !status.projectSync?.length && !status.pendingJoin) return
      if (action === 'keep-awake') { setSyncStatus(await window.desktopAPI.setSyncKeepAwake(value)); return }
      if (!await persistWorkspaceRef.current?.(action !== 'auto')) throw new Error('Chưa lưu được dữ liệu; lượt đồng bộ đã dừng để bảo vệ bản thảo.')
      const submitted = captureForSync()
      if (action === 'project-invite') return await window.desktopAPI.projectSyncInvitation(value)
      if (action === 'project-enable') { setSyncStatus(await window.desktopAPI.enableProjectSync(value.id, submitted, value.url)); return }
      if (action === 'project-join') { setSyncStatus(await window.desktopAPI.joinProjectSync(value, submitted)); return }
      if (action === 'project-disconnect') { setSyncStatus(await window.desktopAPI.disconnectProjectSync(value, submitted)); return }
      if (action === 'project-cancel-join') { setSyncStatus(await window.desktopAPI.cancelProjectJoin()); return }
      if (action === 'project-approve') { setSyncStatus(await window.desktopAPI.approveProjectPeer(value.id, value.device, value.allowed)); return }
      if (action === 'project-revoke') { setSyncStatus(await window.desktopAPI.revokeProjectPeer(value.id, value.device)); return }
      if (action === 'project-keep-awake') { setSyncStatus(await window.desktopAPI.keepProjectAwake(value.id, value.enabled)); return }
      if (action === 'project-resolve') await window.desktopAPI.resolveProjectSync(value.projectId, value.id, value.choice, value.currentRev)
      if (action === 'invite') return await window.desktopAPI.syncInvitation(value)
      if (action === 'host' || action === 'join' || action === 'off') {
        status = await window.desktopAPI.configureSync(action === 'host' ? 'host' : action === 'join' ? 'client' : 'off', submitted, value)
        setSyncStatus(status)
        if (action === 'off') return
      }
      if (action === 'revoke') { setSyncStatus(await window.desktopAPI.revokeSyncPeer(value)); return }
      if (action === 'resolve') await window.desktopAPI.resolveSync(value.id, value.choice, value.currentRev)
      const result = await window.desktopAPI.exchangeSync(submitted)
      if (!result.workspace) {
        setSyncStatus(result.status)
        // Nothing changed in the documents, but a PDF of one may have arrived.
        const received = receivedPdfs(result.status)
        if (received !== receivedPdfsRef.current) { receivedPdfsRef.current = received; setSharedPdfRevision(value => value + 1) }
        return result.status
      }
      // Citation/formula dialogs may have captured positions in the current document.
      // Keep the received revision pending until those dialogs close.
      if (!syncCanApplyRef.current) { setSyncStatus(result.status); return }
      const live = captureForSync()
      const rebased = rebaseSyncWorkspace(submitted, live, result.workspace)
      const changed = !sameRecord(workspaceRecords(live), workspaceRecords(rebased.workspace))
      // Save the remote merge before acknowledging. A crash cannot acknowledge unseen data.
      // Native persistence is queued with autosave; the live editor is captured again on the next tick.
      if (changed) await window.desktopAPI.backupWorkspace()
      const latest = captureForSync()
      const final = rebaseSyncWorkspace(live, latest, rebased.workspace)
      const accepted = { ...final.workspace, savedAt: new Date().toISOString() }
      const apply = !sameRecord(workspaceRecords(latest), workspaceRecords(accepted))
      if (apply) {
        // Applying state is synchronous here; autosave will capture typing during the native write.
        setDocumentTemplates(accepted.documentTemplates || [])
        setCustomTemplates(accepted.customTemplates || [])
        activateWorkspace(accepted, true)
      }
      if (apply && !(await window.desktopAPI.saveWorkspace(accepted))?.saved) throw new Error('Không lưu được dữ liệu vừa đồng bộ.')
      const completedStatus = await window.desktopAPI.acknowledgeSync(result.receipt)
      setSyncStatus(completedStatus)
      setSharedPdfRevision(value => value + 1)
      if (rebased.recovered + final.recovered) setWorkspaceNotice('Đã giữ bản sửa trong lúc đồng bộ thành bản sao. Kiểm tra các tab có tên “bản sửa trong lúc đồng bộ”.')
      else setWorkspaceNotice(current => /^Có \d+ xung đột\./.test(current) ? '' : current)
      return completedStatus
    } catch (error) {
      setSyncStatus(current => ({ ...current, error: error.message }))
      if (action !== 'auto') throw error
    } finally { syncBusyRef.current = null; finishSync() }
  }
  useEffect(() => {
    if (!window.desktopAPI?.syncStatus) return
    void window.desktopAPI.syncStatus().then(setSyncStatus).catch(error => setSyncStatus({ mode: 'off', error: error.message }))
    const tick = () => { void syncActionRef.current?.('auto') }
    const unsubscribeTick = window.desktopAPI.onSyncTick?.(tick)
    const timer = unsubscribeTick ? null : window.setInterval(tick, 5000)
    window.addEventListener('online', tick)
    return () => { unsubscribeTick?.(); window.clearInterval(timer); window.removeEventListener('online', tick) }
  }, [setSyncStatus])
  return { captureForSync, syncActionRef }
}
