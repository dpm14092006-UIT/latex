import { useEffect, useState } from 'react'

export function useToolDrawerActions({ aiBusy }) {
  const [toolDrawer, setToolDrawer] = useState(null)
  const [frameOpen, setFrameOpen] = useState(false)

  // Escape typed in the draft, a field or a dialog keeps its own meaning there.
  useEffect(() => {
    if (!toolDrawer || aiBusy) return undefined
    const close = event => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return
      if (!event.target.closest('.tool-drawer') && event.target.closest('.ProseMirror,.cm-editor,input,textarea,select,dialog,[role="dialog"],.popover-menu')) return
      setToolDrawer(null)
    }
    document.addEventListener('keydown', close)
    return () => document.removeEventListener('keydown', close)
  }, [toolDrawer, aiBusy])

  const openTool = tool => {
    if (aiBusy) return
    setFrameOpen(false)
    setToolDrawer(current => current === tool ? null : tool)
  }

  // Links that lead to a drawer keep it open when it already is.
  const showTool = tool => { if (toolDrawer !== tool) openTool(tool) }

  const toggleFrame = () => {
    if (aiBusy) return
    setToolDrawer(null)
    setFrameOpen(value => !value)
  }

  return { toolDrawer, setToolDrawer, frameOpen, setFrameOpen, openTool, showTool, toggleFrame }
}
