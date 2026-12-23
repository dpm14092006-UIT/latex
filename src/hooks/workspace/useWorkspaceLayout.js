import { useRef } from 'react'
import { useDefaultLayout } from 'react-resizable-panels'
import { useMedia } from '../app/useMedia.js'

function createLayoutStorage(storage) {
  return {
    getItem(key) {
      try {
        const value = storage.getItem(key)
        if (!value) return null
        const parsed = JSON.parse(value)
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
        const entries = Object.values(parsed)
        const flatLayout = entries.length > 0 && entries.every(Number.isFinite)
        const groupedLayouts = entries.length > 0 && entries.every(entry =>
          entry && typeof entry === 'object' && Array.isArray(entry.layout) && entry.layout.every(Number.isFinite),
        )
        return flatLayout || groupedLayouts ? value : null
      } catch {
        return null
      }
    },
    setItem(key, value) {
      try { storage.setItem(key, value) } catch {
        // Browser persistence is best-effort; the desktop store remains the durable copy.
      }
    },
  }
}

export function useWorkspaceLayout(storage) {
  const layoutStorageRef = useRef(null)
  if (!layoutStorageRef.current) layoutStorageRef.current = createLayoutStorage(storage)
  const { defaultLayout, onLayoutChanged } = useDefaultLayout({ id: 'editor-preview-layout', storage: layoutStorageRef.current })
  const isCompact = useMedia('(max-width: 900px)')
  return { isCompact, defaultLayout, onLayoutChanged }
}
