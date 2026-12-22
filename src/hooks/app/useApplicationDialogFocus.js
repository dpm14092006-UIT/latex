import { useEffect } from 'react'

export function useApplicationDialogFocus({ dialogs, onEscape, focusEditorAfterDialogRef }) {
  const {
    formulaOpen,
    mathScanOpen,
    libraryOpen,
    tableLibraryOpen,
    documentTemplatesOpen,
    workspaceDialogType,
    managerOpen,
    referencesDialog, exportOpen = false,
  } = dialogs

  useEffect(() => {
    if (!formulaOpen && !mathScanOpen && !libraryOpen && !tableLibraryOpen && !documentTemplatesOpen && !workspaceDialogType && !managerOpen && !referencesDialog && !exportOpen) return
    const previouslyFocused = document.activeElement
    let observer = null
    let detach = null
    const attach = () => {
      const dialog = document.querySelector('.modal-backdrop [role="dialog"]')
      if (!dialog) return false
      const focusable = () => [...dialog.querySelectorAll('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), math-field, [tabindex]:not([tabindex="-1"])')].filter(node => node.getClientRects().length && !node.closest('[hidden], [inert]'))
      // MathLive can be present before its custom-element internals are ready;
      // the dedicated effect below focuses it after the field mounts.
      const initialItems = focusable()
      const initialTarget = initialItems.find(node => node.matches('input, select, textarea')) || initialItems[0]
      initialTarget?.focus()
      const onKeyDown = event => {
        if (event.key === 'Escape') {
          // Escape cancels an IME (Telex/VNI) composition first; a busy dialog keeps its pending result, as its close button does.
          if (event.isComposing || dialog.matches('[aria-busy="true"]') || dialog.querySelector('[aria-busy="true"]')) return
          if (window.mathVirtualKeyboard?.visible) {
            event.preventDefault()
            event.stopImmediatePropagation()
            window.mathVirtualKeyboard.hide()
            return
          }
          // Captured and consumed so the editor's document-level Escape does not also collapse its toolbar.
          event.preventDefault()
          onEscape()
          return
        }
        if (event.key !== 'Tab') return
        const items = focusable()
        if (!items.length) return
        const first = items[0], last = items[items.length - 1]
        if (event.shiftKey && (document.activeElement === first || !dialog.contains(document.activeElement))) { event.preventDefault(); last.focus() }
        else if (!event.shiftKey && (document.activeElement === last || !dialog.contains(document.activeElement))) { event.preventDefault(); first.focus() }
      }
      window.addEventListener('keydown', onKeyDown, true)
      detach = () => window.removeEventListener('keydown', onKeyDown, true)
      return true
    }
    // Lazily loaded dialogs mount a moment after they are opened.
    if (!attach()) {
      observer = new MutationObserver(() => { if (attach()) observer.disconnect() })
      observer.observe(document.body, { childList: true, subtree: true })
    }
    return () => {
      observer?.disconnect()
      if (!detach) return
      detach()
      // A new document is typed into right away; when the opener is gone
      // (it lived in a closed menu), the editor takes focus instead of <body>.
      const editorElement = document.querySelector('.studio-paper .ProseMirror')
      if (focusEditorAfterDialogRef.current || !previouslyFocused?.isConnected || previouslyFocused === document.body) editorElement?.focus()
      else previouslyFocused.focus?.()
      focusEditorAfterDialogRef.current = false
    }
  }, [formulaOpen, mathScanOpen, libraryOpen, tableLibraryOpen, documentTemplatesOpen, workspaceDialogType, managerOpen, referencesDialog, exportOpen, onEscape, focusEditorAfterDialogRef])
}
