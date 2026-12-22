import { normalizeFormulaInput } from '../../services/math/MathInput.js'
import { UNTRUSTED_LATEX_INSERT_META, UNTRUSTED_LATEX_TEMPLATE_META } from '../../services/latex/UntrustedLatex.js'
import { updateMathNode } from '../../services/math/MathNodeTransforms.js'
import { activeTableNote } from '../../services/tables/TableNoteEditor.js'

export function useFormulaActions({
  editor, activeTaskId, summaryModeRef, formula, formulaType, setFormula, setFormulaType, setFormulaInputMode,
  formulaPastedUntrustedRef, katexRenderer, noteFormulaTargetRef, pendingInsertionSelectionRef,
  editingFormulaPosition, setEditingFormulaPosition, setFormulaInsertError, setFormulaOpen, blurMathField,
  rememberEditorSelection, setLibraryOpen,
}) {
  const insertMath = (value, type, untrusted = false, untrustedMeta = UNTRUSTED_LATEX_TEMPLATE_META) => {
    if (!editor || !value.trim()) return
    const latexValue = normalizeFormulaInput(value)
    const noteTarget = noteFormulaTargetRef.current
    if (noteTarget) return noteTarget.note.insertFormula(noteTarget, latexValue, untrusted)
    const saved = pendingInsertionSelectionRef.current
    const useSaved = saved?.taskId === activeTaskId && saved.doc === editor.state.doc
    const selection = useSaved ? saved : editor.state.selection
    const { from, to } = selection
    const chain = editor.chain()
    if (type === 'block') {
      const mathNode = editor.schema.nodes.blockMath.create({ latex: latexValue })
      chain.command(({ tr }) => {
        tr.replaceRangeWith(from, to, mathNode)
        return true
      })
    } else {
      chain.insertContentAt({ from, to }, { type: 'inlineMath', attrs: { latex: latexValue } })
    }
    if (untrusted) chain.setMeta(untrustedMeta, true)
    chain.run()
    pendingInsertionSelectionRef.current = null
    editor.commands.focus()
  }

  const closeFormula = () => {
    noteFormulaTargetRef.current = null
    pendingInsertionSelectionRef.current = null
    blurMathField()
    setFormulaOpen(false)
  }

  const insertFormula = () => {
    if (!editor || !formula.trim()) return
    // Broken syntax (unbalanced braces, a dangling ^) breaks XeLaTeX for the
    // whole document. Commands KaTeX does not know may still exist in LaTeX.
    if (katexRenderer) {
      try {
        katexRenderer.renderToString(normalizeFormulaInput(formula), { throwOnError: true, displayMode: formulaType === 'block' })
      } catch (error) {
        if (!/Undefined control sequence|No such environment|Unknown (?:column|environment)/i.test(String(error?.message))) {
          setFormulaInsertError(`Công thức chưa đúng cú pháp: ${String(error?.message || error).replace(/^KaTeX parse error:\s*/, '')}`)
          return
        }
      }
    }
    const noteTarget = noteFormulaTargetRef.current
    if (noteTarget) {
      if (!noteTarget.note.insertFormula(noteTarget, normalizeFormulaInput(formula), formulaPastedUntrustedRef.current)) {
        setFormulaInsertError('Không thể chèn công thức: ghi chú tối đa 2.000 ký tự hoặc vị trí đang sửa đã thay đổi.')
        return
      }
      formulaPastedUntrustedRef.current = false
      closeFormula()
      return
    }
    if (editingFormulaPosition !== null) {
      const transaction = updateMathNode(editor.state, editingFormulaPosition, normalizeFormulaInput(formula), formulaType)
      if (transaction) {
        if (formulaPastedUntrustedRef.current) transaction.setMeta(UNTRUSTED_LATEX_INSERT_META, true)
        editor.view.dispatch(transaction.scrollIntoView())
      }
      formulaPastedUntrustedRef.current = false
      setEditingFormulaPosition(null)
      closeFormula()
      return
    }
    insertMath(formula, formulaType, formulaPastedUntrustedRef.current, UNTRUSTED_LATEX_INSERT_META)
    formulaPastedUntrustedRef.current = false
    closeFormula()
  }

  const openFormula = () => {
    if (summaryModeRef.current) return
    const note = editor && activeTableNote(editor.view)
    if (note && !note.editor.isDestroyed) { note.requestFormula(); return }
    noteFormulaTargetRef.current = null
    setFormulaInsertError('')
    rememberEditorSelection()
    formulaPastedUntrustedRef.current = false
    setEditingFormulaPosition(null)
    setFormulaType('inline')
    setFormulaInputMode('visual')
    setFormula('')
    setFormulaOpen(true)
  }

  const openFormulaLibrary = () => {
    if (summaryModeRef.current) return
    noteFormulaTargetRef.current = activeTableNote(editor.view)?.insertionTarget() || null
    rememberEditorSelection()
    setLibraryOpen(true)
  }

  const closeFormulaLibrary = () => {
    noteFormulaTargetRef.current = null
    pendingInsertionSelectionRef.current = null
    setLibraryOpen(false)
  }

  return { insertMath, insertFormula, openFormula, closeFormula, openFormulaLibrary, closeFormulaLibrary }
}
