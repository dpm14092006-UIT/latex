import { useEffect, useState } from 'react'
import { locateProse } from '../../services/review/ProseSearch.js'

export function useSearchJump(editor, taskId, editorTaskIdRef, notify, sourceView) {
  const [target, setTarget] = useState(null)
  useEffect(() => {
    if (!target || !editor || (target.sourceLine && !sourceView)) return
    const frame = requestAnimationFrame(() => {
      setTarget(null)
      if (editor.isDestroyed || taskId !== target.id || editorTaskIdRef.current !== taskId) return
      const stale = () => notify('Nội dung đã thay đổi. Hãy tìm lại để xác định vị trí.')
      if (target.sourceLine) {
        if (sourceView.destroyed || sourceView.state.doc.lines < target.sourceLine) return stale()
        const line = sourceView.state.doc.line(target.sourceLine)
        if (!line.text.startsWith(target.match,target.index)) return stale()
        sourceView.selectSpelling(line.from + target.index,target.match.length)
        sourceView.focus()
        return
      }
      if (target.mathPath) {
        let node = editor.state.doc, pos = -1
        for (const index of target.mathPath) {
          if (index >= node.childCount) return stale()
          pos++
          for (let i=0; i<index; i++) pos += node.child(i).nodeSize
          node = node.child(index)
        }
        if (node.attrs.latex !== target.latex) return stale()
        editor.chain().focus().setNodeSelection(pos).scrollIntoView().run()
        return
      }
      const range = locateProse(editor.state.doc,target)
      if (!range) return stale()
      const chain = editor.chain().focus()
      if (target.kind === 'citation') chain.setNodeSelection(range.from)
      else chain.setTextSelection(range)
      chain.scrollIntoView().run()
    })
    return () => cancelAnimationFrame(frame)
  }, [target,editor,taskId,editorTaskIdRef,notify,sourceView])
  return setTarget
}
