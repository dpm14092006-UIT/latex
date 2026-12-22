import { useEffect } from 'react'
import { matchesShortcut } from '../../services/editing/KeyboardShortcuts.js'

export function useAppKeyboardActions({ closeNavigation, persistWorkspaceRef, setCommandOpen, setShortcutsOpen }) {
  useEffect(() => {
    const keyboard = event => {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return
      const dialog = document.querySelector('.modal-backdrop [role="dialog"], dialog[open]')
      let action
      if (matchesShortcut(event, 'help') && (!dialog || dialog.classList.contains('studio-shortcuts'))) action = () => setShortcutsOpen(value => !value)
      else if (matchesShortcut(event, 'commands') && (!dialog || dialog.classList.contains('mono-command') && !dialog.classList.contains('studio-shortcuts'))) action = () => { closeNavigation(); setCommandOpen(value => !value) }
      else if (matchesShortcut(event, 'save') && !dialog) action = () => { void persistWorkspaceRef.current?.(true) }
      if (!action) return
      event.preventDefault()
      event.stopPropagation()
      if (!event.repeat) action()
    }
    window.addEventListener('keydown', keyboard, true)
    return () => window.removeEventListener('keydown', keyboard, true)
  }, [closeNavigation, persistWorkspaceRef, setCommandOpen, setShortcutsOpen])
}
