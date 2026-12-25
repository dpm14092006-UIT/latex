import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, X } from 'lucide-react'
import { createFindHighlightPlugin, findHighlightKey, showFindMatches } from '../../editor/FindHighlight.js'
import { findTextMatches } from '../../services/editing/TextSearch.js'

// Past this many matches only the chosen one is marked, so the page stays light.
const MARK_LIMIT = 2000
const PICKED_LIMIT = 200

// The words picked in the manuscript are what the reader is about to look for.
function pickedText(editor) {
  const { empty, $from, $to } = editor.state.selection
  if (empty || !$from.sameParent($to) || !$from.parent.isTextblock || $to.pos - $from.pos > PICKED_LIMIT) return ''
  return editor.state.doc.textBetween($from.pos, $to.pos).trim()
}

/** Find and replace in the manuscript. `memory` keeps the last search while the bar is closed. */
export default function FindBar({ editor, replacing, onReplacing, focusRequest, memory, readOnly, onClose }) {
  const [query, setQuery] = useState(() => pickedText(editor) || memory.current.query || '')
  const [replacement, setReplacement] = useState(memory.current.replacement || '')
  const [options, setOptions] = useState(memory.current.options || { matchCase: false, wholeWord: false })
  const [found, setFound] = useState({ matches: [], current: -1 })
  const [notice, setNotice] = useState('')
  const queryRef = useRef(null), replacementRef = useRef(null)
  useEffect(() => { memory.current = { query, replacement, options } }, [memory, query, replacement, options])
  // What to look for comes first; only a search that is already filled in goes on to its replacement.
  useLayoutEffect(() => { const field = replacing && !readOnly && queryRef.current?.value ? replacementRef.current : queryRef.current; field?.focus(); field?.select() }, [replacing, readOnly, focusRequest])

  // `after` is where the reader is: the match there, or the next one, becomes the chosen match.
  const look = (after, reveal) => {
    const matches = findTextMatches(editor.state.doc, query, options)
    const next = matches.findIndex(match => match.from >= after)
    show(matches, matches.length && next < 0 ? 0 : next, reveal)
  }
  const show = (matches, current, reveal) => {
    setFound({ matches, current })
    showFindMatches(editor, matches.length > MARK_LIMIT ? matches.slice(current, current + 1) : matches, matches.length > MARK_LIMIT ? 0 : current)
    if (!reveal || !matches[current]) return
    editor.commands.setTextSelection(matches[current])
    editor.view.dom.querySelector('.find-match.is-current')?.scrollIntoView({ block: 'center' })
  }
  const lookRef = useRef(look)
  lookRef.current = look

  useEffect(() => {
    editor.registerPlugin(createFindHighlightPlugin())
    let timer
    const changed = () => { window.clearTimeout(timer); timer = window.setTimeout(() => lookRef.current(editor.state.selection.from, false), 150) }
    editor.on('update', changed)
    return () => {
      window.clearTimeout(timer)
      editor.off('update', changed)
      if (!editor.isDestroyed) editor.unregisterPlugin(findHighlightKey)
    }
  }, [editor])
  useEffect(() => { setNotice(''); lookRef.current(editor.state.selection.from, true) }, [editor, query, options])

  const { matches, current } = found
  const step = direction => { setNotice(''); if (matches.length) show(matches, (current + direction + matches.length) % matches.length, true) }
  // The typed text goes in as it is, never as HTML, and takes the formatting of what it replaces.
  const put = (transaction, { from, to }) => replacement ? transaction.insertText(replacement, from, to) : transaction.delete(from, to)
  const replaceOne = () => {
    const fresh = findTextMatches(editor.state.doc, query, options)
    const match = fresh.find(item => item.from >= (matches[current]?.from ?? 0))
    if (!match) { look(0, true); return }
    editor.view.dispatch(put(editor.state.tr, match))
    setNotice('')
    look(match.from + replacement.length, true)
  }
  const replaceAll = () => {
    const fresh = findTextMatches(editor.state.doc, query, options)
    if (!fresh.length) return
    const transaction = editor.state.tr
    for (const match of [...fresh].reverse()) put(transaction, match)
    editor.view.dispatch(transaction)
    look(editor.state.selection.from, false)
    setNotice(`Đã thay ${fresh.length} chỗ`)
  }
  const onEnter = run => event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); run(event) } }
  const toggle = name => setOptions(value => ({ ...value, [name]: !value[name] }))
  const close = () => { onClose(); editor.view.focus() }

  return <div className="find-bar" role="search" aria-label="Tìm trong bản thảo" onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close() } }}>
    <span className="find-field">
      <input ref={queryRef} aria-label="Tìm trong bản thảo" placeholder="Tìm trong bản thảo" value={query} onChange={event => setQuery(event.target.value)} onKeyDown={onEnter(event => step(event.shiftKey ? -1 : 1))} />
      <output data-empty={query && !matches.length ? '' : undefined}>{notice || (query && (matches.length ? `${current + 1}/${matches.length}` : 'Không thấy'))}</output>
    </span>
    <button type="button" className="find-option" aria-label="Phân biệt hoa thường" title="Phân biệt hoa thường" aria-pressed={options.matchCase} onClick={() => toggle('matchCase')}>Aa</button>
    <button type="button" className="find-option" aria-label="Chỉ khớp nguyên từ" title="Chỉ khớp nguyên từ" aria-pressed={options.wholeWord} onClick={() => toggle('wholeWord')}><u>ab</u></button>
    <button type="button" className="sheet-icon" aria-label="Kết quả trước" title="Kết quả trước · Shift+Enter" disabled={!matches.length} onClick={() => step(-1)}><ArrowUp size={16} /></button>
    <button type="button" className="sheet-icon" aria-label="Kết quả sau" title="Kết quả sau · Enter" disabled={!matches.length} onClick={() => step(1)}><ArrowDown size={16} /></button>
    {!readOnly && (replacing ? <span className="find-replace">
      <span className="find-field"><input ref={replacementRef} aria-label="Thay bằng" placeholder="Thay bằng, trống để xóa" value={replacement} onChange={event => setReplacement(event.target.value)} onKeyDown={onEnter(replaceOne)} /></span>
      <button type="button" className="sheet-action" disabled={!matches.length} onClick={replaceOne}>Thay</button>
      <button type="button" className="sheet-action" disabled={!matches.length} onClick={replaceAll}>Thay tất cả</button>
    </span> : <button type="button" className="sheet-action" onClick={() => onReplacing(true)}>Thay thế</button>)}
    <button type="button" className="sheet-icon find-close" aria-label="Đóng tìm kiếm" title="Đóng tìm kiếm · Esc" onClick={close}><X size={16} /></button>
  </div>
}
