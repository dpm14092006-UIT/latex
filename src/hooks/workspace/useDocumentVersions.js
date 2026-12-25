import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { documentVersion } from '../../services/workspace/DocumentHistory.js'
import { findTaskInBackup } from '../../services/workspace/VersionDiff.js'
import { openStored } from '../../services/workspace/StoredFiles.js'
import { readVersionLabels } from '../../services/workspace/VersionLabels.js'

// Each backup is a whole workspace. Read this much per round, then wait for the
// person to ask for older ones.
const ROUND_BYTES = 384 * 1024 * 1024

/** The workspace backups on this computer and what each holds of one document. */
export function useDocumentVersions(taskId, title) {
  const desktop = Boolean(window.desktopAPI?.listBackups && window.desktopAPI?.readBackup)
  const [backups, setBackups] = useState(null)
  const [labels, setLabels] = useState({})
  const [error, setError] = useState('')
  const [found, setFound] = useState({})
  const [allowance, setAllowance] = useState(ROUND_BYTES)
  const alive = useRef(true), known = useRef(new Map()), versions = useRef(new Map()), names = useRef({ taskId, title })
  names.current = { taskId, title }

  const reload = useCallback(async () => {
    if (!desktop) return []
    try {
      const list = await window.desktopAPI.listBackups()
      const sorted = (Array.isArray(list) ? list : []).slice().sort((a, b) => b.createdAt - a.createdAt)
      if (!alive.current) return sorted
      setBackups(sorted); setError('')
      try { setLabels(readVersionLabels(window.localStorage, sorted, window.desktopAPI.labelBackup)) } catch { setLabels({}) }
      return sorted
    } catch (cause) {
      if (alive.current) { setBackups([]); setError(cause?.message || 'Không đọc được danh sách phiên bản.') }
      return []
    }
  }, [desktop])
  useEffect(() => {
    alive.current = true
    void reload()
    return () => { alive.current = false }
  }, [reload])

  const readTask = useCallback(async id => {
    const result = findTaskInBackup(openStored(await window.desktopAPI.readBackup(id)), names.current.taskId, names.current.title)
    return result && { task: result.task, match: result.match }
  }, [])

  // The database answers for all backups at once, each different version once.
  const readAll = useCallback(async list => {
    const history = openStored(await window.desktopAPI.documentHistory?.(names.current.taskId, names.current.title))
    if (!history) return false
    const holding = new Map(history.snapshots)
    for (const { id } of list) {
      const hash = holding.get(id)
      if (hash && !versions.current.has(hash)) versions.current.set(hash, documentVersion(history.versions[hash]))
      known.current.set(id, hash ? { version: versions.current.get(hash), match: history.byId ? 'id' : 'title' } : { version: null, missing: true })
    }
    return true
  }, [])

  // From files: one at a time, newest first, so the list fills from the top and only one
  // whole workspace is in memory.
  useEffect(() => {
    if (!taskId || !backups) return undefined
    let cancelled = false
    void (async () => {
      let bytes = 0
      try {
        if (backups.some(({ id }) => !known.current.has(id)) && await readAll(backups)) {
          if (!cancelled) setFound(Object.fromEntries(known.current))
          return
        }
      } catch (cause) { if (!cancelled) setError(cause?.message || 'Không đọc được lịch sử.'); return }
      for (const { id, size } of backups) {
        bytes += size || 0
        if (known.current.has(id)) continue
        if (bytes > allowance && bytes > (size || 0)) return
        let entry
        try {
          const result = await readTask(id)
          entry = result ? { version: documentVersion(result.task), match: result.match } : { version: null, missing: true }
        } catch (cause) { entry = { version: null, error: cause?.message || 'Không đọc được phiên bản này.' } }
        if (cancelled) return
        known.current.set(id, entry)
        setFound(previous => ({ ...previous, [id]: entry }))
      }
    })()
    return () => { cancelled = true }
  }, [backups, taskId, allowance, readTask, readAll])

  const saved = useMemo(() => {
    const unread = (backups || []).findIndex(({ id }) => !found[id])
    return (backups || []).slice(0, unread < 0 ? undefined : unread).map(backup => ({ ...backup, ...found[backup.id] }))
  }, [backups, found])
  const waiting = (backups?.length || 0) - saved.length
  const spent = (backups || []).slice(0, saved.length + 1).reduce((sum, { size }) => sum + (size || 0), 0)
  const paused = waiting > 0 && saved.length > 0 && spent > allowance
  return {
    desktop, backups: backups || [], loading: desktop && backups === null, error, labels, setLabels, saved, waiting, paused,
    readOlder: () => setAllowance(spent + ROUND_BYTES), reload, readTask,
  }
}
