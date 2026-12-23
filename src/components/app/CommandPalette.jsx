import { useEffect, useMemo, useRef, useState } from 'react'
import { Search, X } from 'lucide-react'
import ProjectTools from '../review/ProjectTools.jsx'
import { paletteGroups } from '../../services/editing/MenuCommands.js'
import { featureForName } from '../../services/usage/UsageCatalog.js'
import { recordUsage } from '../../services/usage/UsageMeter.js'

function CommandSearch({ commands, onClose }) {
  const [query, setQuery] = useState('')
  const [chosen, setChosen] = useState(0)
  const listRef = useRef(null)
  const groups = useMemo(() => paletteGroups(commands, query), [commands, query])
  const rows = groups.flatMap(group => group.items)
  const enabled = rows.filter(command => !command.disabled)
  const active = enabled[Math.min(chosen, enabled.length - 1)]
  const optionId = command => `command-${rows.indexOf(command)}`
  useEffect(() => { listRef.current.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }) }, [active])
  const run = command => { recordUsage(featureForName(command.name)); onClose(); command.run() }
  const keyboard = event => {
    if (event.nativeEvent.isComposing) return
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key]
    if (step && enabled.length) { event.preventDefault(); setChosen((Math.min(chosen, enabled.length - 1) + step + enabled.length) % enabled.length) }
    // Prevented, or the close button of the dialog the command opens receives the key.
    if (event.key === 'Enter') { event.preventDefault(); if (active) run(active) }
  }
  return <>
    <h2 id="command-title" className="sr-only">Bảng lệnh</h2>
    <div className="mono-command-search">
      <Search size={18} aria-hidden="true" />
      <input autoFocus role="combobox" aria-label="Tìm lệnh" aria-expanded="true" aria-controls="command-list" aria-activedescendant={active && optionId(active)} aria-autocomplete="list" autoComplete="off" spellCheck={false}
        value={query} onChange={event => { setQuery(event.target.value); setChosen(0) }} onKeyDown={keyboard} placeholder="Tìm lệnh hoặc tài liệu" />
      <button type="button" className="btn btn--icon btn--ghost" onClick={onClose} aria-label="Đóng bảng lệnh"><X size={16} /></button>
    </div>
    <div ref={listRef} id="command-list" className="mono-command-results" role="listbox" aria-label="Lệnh và tài liệu">
      {groups.map(group => <div key={group.label} role="group" aria-label={group.label}>
        <small aria-hidden="true">{group.label}</small>
        {group.items.map(command => <button type="button" role="option" tabIndex={-1} key={command.id} id={optionId(command)} aria-selected={command === active} disabled={command.disabled}
          onPointerMove={() => { if (command !== active) setChosen(enabled.indexOf(command)) }} onClick={() => run(command)}>
          <command.Icon size={16} aria-hidden="true" /><span>{command.label}</span>{command.detail && <em>{command.detail}</em>}{command.hint && command.hint !== '✓' && <kbd>{command.hint}</kbd>}{command.hint === '✓' && <b>Đang bật</b>}
        </button>)}
      </div>)}
      {!rows.length && <p>Không có lệnh hoặc tài liệu khớp “{query.trim()}”.</p>}
    </div>
  </>
}

/** Ctrl+K: finds a command or a document. The two project tools share its window. */
export default function CommandPalette({ commands, onClose, projectTools, tool }) {
  const ref = useRef(null)
  useEffect(() => { const dialog = ref.current; const previous = document.activeElement; dialog.showModal(); return () => { dialog.close(); if (previous?.isConnected) previous.focus() } }, [])
  // Escape is consumed here (onCancel stays as a fallback) so the editor's document-level Escape does not also collapse its toolbar.
  return <dialog ref={ref} className="mono-command" data-tool={tool || undefined} aria-labelledby="command-title" onCancel={event => { event.preventDefault(); onClose() }} onKeyDown={event => { if (event.key === 'Escape' && !event.nativeEvent.isComposing) { event.preventDefault(); onClose() } }} onClick={event => { if (event.target === ref.current) { const bounds = ref.current.getBoundingClientRect(); if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) onClose() } }}>
    {tool ? <ProjectTools {...projectTools} tool={tool} close={onClose} /> : <CommandSearch commands={commands} onClose={onClose} />}
  </dialog>
}
