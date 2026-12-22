import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { filterSlashCommands, findSlashQuery, slashQueryKeepsMenu } from '../../services/editing/SlashCommands.js'
import { featureForName } from '../../services/usage/UsageCatalog.js'
import { recordUsage } from '../../services/usage/UsageMeter.js'
import '../../styles/slash-menu.css'

const slashMenuKey = new PluginKey('slashMenu')
const OBJECT = '￼'
const MARGIN = 8
const GAP = 6

// Tracks the "/query" before the caret and owns the menu's keys while it is open.
// It opens only when "/" has just been typed (an edit that leaves the caret right
// after a trigger "/"); afterwards it follows that same "/" until the caret leaves
// it, the "/" is deleted, Escape is pressed or a space follows a query with no match.
export function useSlashMenu({ editor, enabled, isAvailable, onApply }) {
  const [menu, setMenu] = useState(null)
  const menuRef = useRef(null)
  const optionsRef = useRef({ isAvailable, onApply })
  optionsRef.current = { isAvailable, onApply }

  const update = next => {
    menuRef.current = next
    setMenu(next)
  }
  const close = () => { if (menuRef.current) update(null) }
  const apply = (command, current = menuRef.current) => {
    if (!current || !command || !editor || editor.isDestroyed) return
    update(null)
    const range = { from: current.from, to: editor.state.selection.from }
    editor.chain().focus().deleteRange(range).run()
    recordUsage('slash')
    recordUsage(featureForName(command.label))
    optionsRef.current.onApply?.(command)
  }

  useEffect(() => {
    if (!editor || editor.isDestroyed || !enabled) return undefined
    const compute = (view, prevState) => {
      const { selection, doc } = view.state
      if (!selection.empty) return null
      const { $from } = selection
      const parent = $from.parent
      if (!parent.isTextblock || parent.type.spec.code) return null
      const found = findSlashQuery(parent.textBetween(0, $from.parentOffset, undefined, OBJECT))
      if (!found) return null
      const from = $from.start() + found.offset
      const current = menuRef.current
      const following = current && current.from === from
      const justTyped = !following && found.query === '' && prevState && !prevState.doc.eq(doc)
      if (!following && !justTyped) return null
      const matches = filterSlashCommands(found.query, { isAvailable: command => optionsRef.current.isAvailable?.(command) ?? true })
      if (!slashQueryKeepsMenu(found.query, matches)) return null
      const previousId = following ? current.matches[current.active]?.id : null
      const kept = previousId && current.query === found.query ? matches.findIndex(command => command.id === previousId) : -1
      return { from, query: found.query, matches, active: Math.max(0, kept) }
    }
    const plugin = new Plugin({
      key: slashMenuKey,
      view: () => ({
        update(view, prevState) {
          if (view.state.doc.eq(prevState.doc) && view.state.selection.eq(prevState.selection)) return
          const next = compute(view, prevState)
          if (!next) close()
          else update(next)
        },
        destroy() { close() },
      }),
      props: {
        handleKeyDown(view, event) {
          const current = menuRef.current
          if (!current || view.composing || event.isComposing || event.keyCode === 229) return false
          if (event.ctrlKey || event.metaKey || event.altKey) return false
          const count = current.matches.length
          const handled = () => { event.preventDefault(); event.stopPropagation(); return true }
          if (event.key === 'Escape') { close(); return handled() }
          if (!count) return false
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            const step = event.key === 'ArrowDown' ? 1 : -1
            update({ ...current, active: (current.active + step + count) % count })
            return handled()
          }
          if ((event.key === 'Enter' && !event.shiftKey) || (event.key === 'Tab' && !event.shiftKey)) {
            apply(current.matches[current.active], current)
            return handled()
          }
          return false
        },
        handleDOMEvents: {
          blur: () => { close(); return false },
        },
      },
    })
    // Ahead of the extension keymaps, so Enter/Tab/arrows reach the menu first.
    editor.registerPlugin(plugin, (added, plugins) => [added, ...plugins])
    return () => {
      close()
      if (!editor.isDestroyed) editor.unregisterPlugin(slashMenuKey)
    }
  // close/update/apply only touch refs and stable setters.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor, enabled])

  return {
    menu: enabled ? menu : null,
    close,
    apply: command => apply(command),
    setActive: index => { if (menuRef.current && menuRef.current.active !== index) update({ ...menuRef.current, active: index }) },
  }
}

export default function SlashMenu({ editor, menu, onApply, onHover }) {
  const listRef = useRef(null)
  const [style, setStyle] = useState({ left: -9999, top: -9999 })

  useLayoutEffect(() => {
    if (!menu || !editor || editor.isDestroyed) return undefined
    const place = () => {
      const list = listRef.current
      if (!list) return
      let caret
      try { caret = editor.view.coordsAtPos(Math.min(menu.from, editor.state.doc.content.size)) } catch { return }
      const width = list.offsetWidth
      const height = list.offsetHeight
      const below = window.innerHeight - caret.bottom - GAP - MARGIN
      const above = caret.top - GAP - MARGIN
      const flip = below < height && above > below
      const room = Math.max(120, flip ? above : below)
      setStyle({
        left: Math.round(Math.max(MARGIN, Math.min(caret.left, window.innerWidth - width - MARGIN))),
        top: flip ? 'auto' : Math.round(caret.bottom + GAP),
        bottom: flip ? Math.round(window.innerHeight - caret.top + GAP) : 'auto',
        maxHeight: Math.round(Math.min(room, 340)),
      })
    }
    place()
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => { window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true) }
  }, [editor, menu])

  useLayoutEffect(() => {
    if (!menu) return
    listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [menu])

  if (!menu) return null
  const optionId = index => `slash-menu-option-${index}`
  return createPortal(
    <div
      ref={listRef}
      className="slash-menu"
      style={style}
      role="listbox"
      aria-label="Chèn nhanh"
      id="slash-menu"
      aria-activedescendant={menu.matches.length ? optionId(menu.active) : undefined}
      // Keep focus (and the caret) in the editor while clicking.
      onMouseDown={event => event.preventDefault()}
    >
      {menu.matches.length
        ? menu.matches.map((command, index) => (
          <div
            key={command.id}
            id={optionId(index)}
            role="option"
            aria-selected={index === menu.active}
            className={'slash-menu-item' + (index === menu.active ? ' is-active' : '')}
            onPointerMove={() => onHover(index)}
            onClick={() => onApply(command)}
          >
            <span className="slash-menu-label">{command.label}</span>
            {command.hint && <span className="slash-menu-hint">{command.hint}</span>}
          </div>
        ))
        : <div className="slash-menu-empty" role="option" aria-disabled="true" aria-selected="false">Không có lệnh phù hợp</div>}
    </div>,
    document.body,
  )
}
