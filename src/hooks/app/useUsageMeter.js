import { useEffect } from 'react'
import { KEYBOARD_SHORTCUTS, matchesShortcut } from '../../services/editing/KeyboardShortcuts.js'
import { USAGE_FEATURES, featureForName, featureForShortcut } from '../../services/usage/UsageCatalog.js'
import { recordUsage } from '../../services/usage/UsageMeter.js'

const selectors = USAGE_FEATURES.filter(feature => feature.selector)
const shortcuts = KEYBOARD_SHORTCUTS.filter(shortcut => featureForShortcut(shortcut.id))
// Lists of the user's own titles and headings, the second click of a two-step action,
// and the palette, which counts its commands itself (Enter runs one without a click).
const IGNORED = '.mono-command-results, .popover-menu-confirm, .popover-menu-back, .studio-dialog-foot, [data-testid="export-confirm"], .mono-tree-label, .mono-doc-item, .mono-outline, .side-outline, .home-shelf, .cv-open, .document-frame-map, .project-tabs [role="tab"], .side-folder, [role="menu"][aria-label="Mở thư mục"], [role="menu"][aria-label="Chuyển đến thư mục"], [role="menu"][aria-label^="Tài liệu trong thư mục"], [aria-labelledby="table-library-columns"]'

function clickedFeature(control) {
  const matched = selectors.find(feature => control.matches(feature.selector))
  if (matched) return matched.id
  if (control.closest(IGNORED)) return null
  const label = control.matches('[role="menuitem"]') && control.querySelector('span:not(.popover-menu-icon)')
  for (const name of [control.getAttribute('aria-label'), (label || control).textContent, control.title]) {
    const id = name && featureForName(name)
    if (id) return id
  }
  return null
}

/** Counts feature use from the controls and shortcuts themselves, in every screen and dialog. */
export function useUsageMeter() {
  useEffect(() => {
    const count = id => { if (id) recordUsage(id) }
    const click = event => {
      const control = event.isTrusted && event.target.closest?.('button, summary')
      if (!control || control.disabled) return
      if (control.localName === 'summary' && control.parentElement.open) return
      count(clickedFeature(control))
    }
    const change = event => {
      if (event.isTrusted && event.target.localName === 'select') count(selectors.find(feature => event.target.matches(feature.selector))?.id)
    }
    const keydown = event => {
      if (!event.isTrusted || event.repeat || !(event.ctrlKey || event.metaKey || event.key === 'F1')) return
      const shortcut = shortcuts.find(item => matchesShortcut(event, item.id))
      if (shortcut && (shortcut.group === 'Ứng dụng' || event.target.closest?.('.tiptap'))) count(featureForShortcut(shortcut.id))
    }
    // Capture on window: menus and dialogs stop these events from bubbling.
    window.addEventListener('click', click, true)
    window.addEventListener('change', change, true)
    window.addEventListener('keydown', keydown, true)
    return () => {
      window.removeEventListener('click', click, true)
      window.removeEventListener('change', change, true)
      window.removeEventListener('keydown', keydown, true)
    }
  }, [])
}
