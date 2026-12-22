import { locateInDocument } from '../services/pdf/PdfTextSync.js'

export function createPdfNavigation({
  editor, editorApiRef, pdfApiRef, sourceShown, spellingSourceView, layout, changeLayout, changeKind, setWorkspaceNotice,
  taskId, effectiveLatex, jumpToResult,
}) {
  const caretSnippet = () => {
    if (sourceShown && spellingSourceView) {
      const state = spellingSourceView.state
      const line = state.doc.lineAt(state.selection.main.head)
      return line.text.replace(/\\[A-Za-z@]+\*?(\[[^\]]*\])?/g, ' ').replace(/[{}$%&~^_\\]/g, ' ')
    }
    if (!editor) return ''
    const { $from } = editor.state.selection
    const block = $from.parent.textContent
    if (block.trim().split(/\s+/).length >= 4) return block.slice(Math.max(0, $from.parentOffset - 160), $from.parentOffset + 160)
    const after = editor.state.doc.textBetween($from.pos, Math.min(editor.state.doc.content.size, $from.pos + 400), ' ', ' ')
    return `${block} ${after}`
  }
  const jumpToPdf = () => {
    const snippet = caretSnippet()
    const page = editorApiRef.current?.page ?? 0
    if (layout !== 'split') changeLayout('split')
    requestAnimationFrame(() => {
      const api = pdfApiRef.current
      if (!api) return
      void Promise.resolve(snippet.trim() && api.findText ? api.findText(snippet) : false).then(found => {
        if (found === false && !sourceShown) api.goToPage(page + 1)
      })
    })
  }
  const jumpFromPdf = snippet => {
    if (!editor || !snippet) return
    if (sourceShown) changeKind(false)
    else if (layout === 'preview') changeLayout('split')
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const range = locateInDocument(editor.state.doc, snippet)
      if (range) editor.chain().focus().setTextSelection({ from: range.from, to: range.to }).scrollIntoView().run()
      else setWorkspaceNotice('Không tìm thấy đoạn này trong bản thảo (có thể nằm trong mẫu hoặc mã LaTeX riêng).')
    }))
  }
  const jumpToDraft = () => {
    const page = (pdfApiRef.current?.page ?? 1) - 1
    if (sourceShown) changeKind(false)
    requestAnimationFrame(() => requestAnimationFrame(() => editorApiRef.current?.goToPage(page)))
  }
  // XeLaTeX reports lines of the compiled source, so open that source.
  const jumpToSourceLine = line => {
    const match = effectiveLatex.split('\n')[line - 1]
    if (match === undefined) return
    if (layout === 'preview') changeLayout('split')
    changeKind(true)
    jumpToResult({ id: taskId, sourceLine: line, index: 0, match })
  }
  return { jumpToPdf, jumpFromPdf, jumpToDraft, jumpToSourceLine }
}
