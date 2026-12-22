import { useCallback, useEffect, useRef, useState } from 'react'
import { useDefaultLayout } from 'react-resizable-panels'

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
  const [isCompact, setIsCompact] = useState(() => window.matchMedia('(max-width: 900px)').matches)
  const [navCollapsed, setNavCollapsed] = useState(false)
  const [mobileNavOpen, setMobileNavOpen] = useState(false)
  const navOpen = isCompact ? mobileNavOpen : !navCollapsed
  const closeNavigation = useCallback(() => setMobileNavOpen(false), [])
  const toggleNavigation = () => isCompact ? setMobileNavOpen(value => !value) : setNavCollapsed(value => !value)
  useEffect(() => { const media = window.matchMedia('(max-width: 900px)'); const onChange = event => setIsCompact(event.matches); media.addEventListener('change', onChange); return () => media.removeEventListener('change', onChange) }, [])
  return { isCompact, navOpen, closeNavigation, toggleNavigation, defaultLayout, onLayoutChanged }
}
