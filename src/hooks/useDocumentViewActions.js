export function useDocumentViewActions({
  isCompact,
  activeTab,
  mode,
  setActiveTab,
  setMode,
  layoutMemory,
  summaryMode,
  taskId,
  readLayoutMap,
  store,
  editorApiRef,
}) {
  const currentView = isCompact ? activeTab : mode
  const sourceShown = currentView === 'source' || currentView === 'source-split'
  const layout = currentView === 'preview' ? 'preview' : currentView === 'split' || currentView === 'source-split' ? 'split' : 'write'

  const changeView = view => {
    if (isCompact) {
      setActiveTab(view === 'split' ? 'write' : view === 'source-split' ? 'source' : view)
      return
    }
    setMode(view)
    if (layoutMemory && !summaryMode) {
      const map = readLayoutMap()
      map[taskId] = view
      const keys = Object.keys(map)
      for (const key of keys.slice(0, Math.max(0, keys.length - 500))) delete map[key]
      store.writeText('latex-layout-map', JSON.stringify(map))
    }
  }

  const changeLayout = next => changeView(next === 'preview' ? 'preview' : next === 'split' ? (sourceShown ? 'source-split' : 'split') : (sourceShown ? 'source' : 'write'))
  const changeKind = latex => changeView(layout === 'split' ? (latex ? 'source-split' : 'split') : (latex ? 'source' : 'write'))

  // Menu commands that act on the draft first bring the draft pane into view.
  const withEditorPane = action => {
    if (sourceShown || layout === 'preview') changeView(layout === 'split' ? 'split' : 'write')
    requestAnimationFrame(() => requestAnimationFrame(() => { if (editorApiRef.current) action(editorApiRef.current) }))
  }

  return { currentView, sourceShown, layout, changeView, changeLayout, changeKind, withEditorPane }
}
