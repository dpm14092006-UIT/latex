import { useLayoutEffect, useRef, useState } from 'react'
import { createMarginStore } from '../../editor/MarginStore.js'

// Room for the side column: beside one page, and beside two.
const columnQuery = '(min-width: 1240px)', splitColumnQuery = '(min-width: 1680px)'

function useMedia(query) {
  const [matches, setMatches] = useState(() => window.matchMedia(query).matches)
  useLayoutEffect(() => {
    const media = window.matchMedia(query)
    const change = event => setMatches(event.matches)
    media.addEventListener('change', change)
    return () => media.removeEventListener('change', change)
  }, [query])
  return matches
}

// The "Một trang, ba lớp" interface and its own view state. The classic
// interface stays available from Cài đặt → Giao diện.
export function useSheetUi(store) {
  const [ui, setUiState] = useState(() => store.readText('latex-ui', 'sheet') === 'classic' ? 'classic' : 'sheet')
  const [lens, setLens] = useState(null)
  const [libraryOpen, setLibraryOpen] = useState(false)
  const [timelineOpen, setTimelineOpen] = useState(false)
  const [exportOpen, setExportOpen] = useState(false)
  const [commandTool, setCommandTool] = useState(null)
  const wide = useMedia(columnQuery), roomy = useMedia(splitColumnQuery)
  const marginRef = useRef(null)
  if (!marginRef.current) marginRef.current = createMarginStore()
  useLayoutEffect(() => { document.documentElement.dataset.ui = ui }, [ui])
  const setUi = value => { setUiState(value); store.writeText('latex-ui', value) }
  return { ui, setUi, sheet: ui === 'sheet', lens, setLens, wide, roomy, margin: marginRef.current, libraryOpen, setLibraryOpen, timelineOpen, setTimelineOpen, exportOpen, setExportOpen, commandTool, setCommandTool }
}
