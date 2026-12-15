import { useState } from 'react'

export function useToolDrawerActions({ aiBusy }) {
  const [toolDrawer, setToolDrawer] = useState(null)
  const [frameOpen, setFrameOpen] = useState(false)

  const openTool = tool => {
    if (aiBusy) return
    setFrameOpen(false)
    setToolDrawer(current => current === tool ? null : tool)
  }

  const toggleFrame = () => {
    if (aiBusy) return
    setToolDrawer(null)
    setFrameOpen(value => !value)
  }

  return { toolDrawer, setToolDrawer, frameOpen, setFrameOpen, openTool, toggleFrame }
}
