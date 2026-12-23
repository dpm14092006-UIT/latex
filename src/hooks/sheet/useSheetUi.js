import { useRef, useState } from 'react'
import { useMedia } from '../app/useMedia.js'
import { createMarginStore } from '../../editor/MarginStore.js'

// Room for the side column: beside one page, and beside two.
const columnQuery = '(min-width: 1240px)', splitColumnQuery = '(min-width: 1680px)'

// View state of the "Một trang, ba lớp" interface.
export function useSheetUi(store) {
  const [sideHidden, setSideHidden] = useState(() => store.readText('latex-side-hidden', '') === '1')
  const [lens, setLens] = useState(null)
  const [timelineOpen, setTimelineOpen] = useState(false)
  const [exportOpen, setExportOpen] = useState(false)
  const wide = useMedia(columnQuery), roomy = useMedia(splitColumnQuery)
  const marginRef = useRef(null)
  if (!marginRef.current) marginRef.current = createMarginStore()
  const toggleSide = () => { store.writeText('latex-side-hidden', sideHidden ? '' : '1'); setSideHidden(!sideHidden) }
  return { sideHidden, toggleSide, lens, setLens, wide, roomy, margin: marginRef.current, timelineOpen, setTimelineOpen, exportOpen, setExportOpen }
}
