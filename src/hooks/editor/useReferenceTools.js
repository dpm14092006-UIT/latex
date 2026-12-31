import { useCallback, useEffect, useRef, useState } from 'react'
import { closeHistory } from '@tiptap/pm/history'
import { selectBlock } from '../../editor/CurrentBlock.js'
import { insertInlineNode, numberReferences, REFERENCE_REFRESH, referTo } from '../../editor/ReferenceNumbers.js'
import { labelledTargets } from '../../services/document/References.js'

const titleOf = task => task.title.trim() || 'Tài liệu chưa đặt tên'

/** The cross-reference and footnote dialogs, opened from the menu, "/" or a click on one in the draft. */
export function useReferenceTools({ editor, summaryModeRef, chaptered, numberedEquations, automaticHeadings, ieee, twoColumn, tasks, activeTaskId, focusEditorAfterDialogRef }) {
  const [dialog, setDialog] = useState(null)
  const others = useRef([])
  others.current = tasks.filter(task => task.id !== activeTaskId)
  const open = useCallback((type, editing = null) => { if (!summaryModeRef.current) setDialog({ type, editing }) }, [summaryModeRef])
  const close = useCallback(() => setDialog(null), [])

  useEffect(() => {
    if (!editor || editor.isDestroyed) return
    Object.assign(editor.storage.referenceNumbers, {
      numbering: { chaptered, numberedEquations, automaticHeadings, ieee, twoColumn },
      onOpen: open,
      labelElsewhere: label => {
        const task = others.current.find(item => labelledTargets(item.document).some(target => target.label === label))
        return task && titleOf(task)
      },
    })
    editor.view.dispatch(editor.state.tr.setMeta(REFERENCE_REFRESH, true).setMeta('addToHistory', false))
  }, [editor, chaptered, numberedEquations, automaticHeadings, ieee, twoColumn, open])

  if (!dialog) return { dialog, open, close, props: null }
  const { type, editing } = dialog
  const apply = transaction => {
    editor.view.dispatch(transaction)
    focusEditorAfterDialogRef.current = true
    close()
  }
  return {
    dialog, open, close,
    props: {
      type,
      editing: editing?.node.attrs || null,
      findTargets: () => [
        ...numberReferences(editor.state.doc, editor.storage.referenceNumbers.numbering).targets,
        ...others.current.flatMap(task => labelledTargets(task.document).map(target => ({ ...target, from: titleOf(task) }))),
      ],
      onPick: target => apply(referTo(editor.state, target, editing)),
      onShow: target => {
        apply(editor.state.tr)
        selectBlock(editor, editor.state.doc.resolve(target.pos).index(0), { scroll: true })
      },
      onSaveNote: text => apply(editing
        ? closeHistory(editor.state.tr).setNodeAttribute(editing.pos, 'text', text)
        : insertInlineNode(closeHistory(editor.state.tr), editor.schema.nodes.footnote.create({ text }))),
      onRemove: () => apply(closeHistory(editor.state.tr).delete(editing.pos, editing.pos + editing.node.nodeSize)),
      onClose: close,
    },
  }
}
