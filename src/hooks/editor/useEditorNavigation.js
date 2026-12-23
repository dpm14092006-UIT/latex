import { useEffect, useState } from 'react'
import { Selection } from '@tiptap/pm/state'

export function useEditorNavigation({ editor, currentView, isCompact, mode, setMode, setActiveTab }) {
  const [pendingBlock, setPendingBlock] = useState(null)
  const [pendingHeading, setPendingHeading] = useState(null)
  const jumpToHeading = index => {
    if (isCompact) setActiveTab('write')
    else if (mode === 'preview' || mode === 'source') setMode('write')
    else if (mode === 'source-split') setMode('split')
    setPendingHeading(index)
  }
  useEffect(() => {
    if (pendingHeading === null || currentView === 'preview' || currentView === 'source' || currentView === 'source-split') return
    const frame = requestAnimationFrame(() => {
      // The outline lists top-level headings only; quotes and cells may hold more.
      const positions = []
      editor?.state.doc.forEach((node, position) => { if (node.type.name === 'heading') positions.push(position) })
      const position = positions[pendingHeading]
      if (position !== undefined) editor.commands.setTextSelection(position + 1)
      editor?.commands.focus(undefined, { scrollIntoView: false })
      if (position !== undefined) editor.view.nodeDOM(position)?.scrollIntoView({ behavior: 'smooth', block: 'center' })
      setPendingHeading(null)
    })
    return () => cancelAnimationFrame(frame)
  }, [pendingHeading, currentView, editor])
  useEffect(() => {
    if (pendingBlock === null || currentView === 'preview' || currentView === 'source' || currentView === 'source-split' || !editor) return
    const frame = requestAnimationFrame(() => {
      let index = 0
      editor.state.doc.forEach((node, position) => {
        if (index++ !== pendingBlock) return
        if (node.isAtom) editor.commands.setNodeSelection(position)
        else {
          const selection = Selection.near(editor.state.doc.resolve(position + 1))
          editor.commands.setTextSelection({ from: selection.from, to: selection.to })
        }
        editor.commands.focus(undefined, { scrollIntoView: false })
        const dom = editor.view.nodeDOM(position)
        const element = dom?.nodeType === 1 ? dom : dom?.parentElement
        element?.scrollIntoView({ behavior: 'smooth', block: 'center' })
      })
      setPendingBlock(null)
    })
    return () => cancelAnimationFrame(frame)
  }, [pendingBlock, currentView, editor])
  return { jumpToHeading, setPendingBlock }
}
