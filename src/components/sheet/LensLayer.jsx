import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ChevronsLeftRight, X } from 'lucide-react'
import { PortalSlot } from '../shared/PortalSlot.jsx'
import { blockAtLine } from '../../services/pdf/BlockPlaces.js'
import { blockElement, blockIndexAtPoint, selectBlock } from '../../editor/CurrentBlock.js'

const SourceEditor = lazy(() => import('../editor/SourceEditor.jsx'))
const STEP = .04, MIN = .06, MAX = .94
const ignore = () => {}

// A second layer over the right part of the draft page. The draft keeps its
// width and page breaks; the other layer scrolls so the selected block is level.
export default function LensLayer({ kind, onKind, onClose, editor, editorApiRef, pdfApiRef, pdfHost, source, blockLines, places, selected, stale, codeBlocked }) {
  const [split, setSplit] = useState(.54)
  const [frame, setFrame] = useState(null)
  const [view, setView] = useState(null)
  const rootRef = useRef(null)
  const windowRef = useRef(null)
  const dragging = useRef(false)

  const align = useCallback(() => {
    const { stage, paper } = editorApiRef.current || {}
    if (!stage || !paper || editor.isDestroyed) return
    const bounds = stage.getBoundingClientRect()
    const visible = box => box && box.bottom > bounds.top && box.top < bounds.bottom - 40
    // Level with the selected block, or with the middle of the window once that block is scrolled away.
    let index = selected
    let box = blockElement(editor, index)?.getBoundingClientRect()
    if (!visible(box)) {
      index = blockIndexAtPoint(editor, paper.getBoundingClientRect().left + 120, bounds.top + bounds.height * .4)
      box = index == null ? null : blockElement(editor, index)?.getBoundingClientRect()
    }
    if (!box) return
    const offset = box.top - windowRef.current.getBoundingClientRect().top
    if (kind === 'code') {
      const line = blockLines?.[index]
      if (!view || !line || line > view.state.doc.lines) return
      view.scrollDOM.scrollTop = view.lineBlockAt(view.state.doc.line(line).from).top + view.documentPadding.top - offset
    } else {
      const place = places?.[index]
      if (place) pdfApiRef.current?.placeAt?.(place, offset)
    }
  }, [editor, editorApiRef, pdfApiRef, kind, view, blockLines, places, selected])

  useLayoutEffect(() => {
    let pending = 0, stop = () => {}
    const attach = () => {
      pending = 0
      const { stage, paper } = editorApiRef.current || {}
      // The draft fills its handle again on every render, which can be after this effect.
      if (!stage || !paper) { pending = requestAnimationFrame(attach); return }
      const measure = () => {
        const host = rootRef.current?.parentElement?.getBoundingClientRect(), page = paper.getBoundingClientRect(), pane = stage.getBoundingClientRect()
        if (!host) return
        const next = { left: page.left - host.left, width: page.width, room: pane.left + stage.clientWidth - page.right }
        setFrame(previous => previous && Object.keys(next).every(key => previous[key] === next[key]) ? previous : next)
      }
      const follow = () => { if (!pending) pending = requestAnimationFrame(() => { pending = 0; measure(); align() }) }
      measure(); follow()
      const observer = new ResizeObserver(follow)
      observer.observe(stage); observer.observe(paper)
      stage.addEventListener('scroll', follow, { passive: true })
      stop = () => { observer.disconnect(); stage.removeEventListener('scroll', follow) }
    }
    attach()
    return () => { cancelAnimationFrame(pending); stop() }
  }, [align, editorApiRef])

  // PDF pages and code lines get their real height a moment after they are attached.
  useEffect(() => {
    const timers = [120, 500].map(delay => window.setTimeout(align, delay))
    return () => timers.forEach(window.clearTimeout)
  }, [align, frame])

  useEffect(() => {
    const line = blockLines?.[selected]
    if (!view || !line || line > view.state.doc.lines) return
    const later = blockLines.filter(item => item > line)
    const end = Math.min(view.state.doc.lines, later.length ? Math.max(line, Math.min(...later) - 1) : line)
    view.dispatch({ selection: { anchor: view.state.doc.line(line).from, head: view.state.doc.line(end).to } })
  }, [view, blockLines, selected, source])

  // The wheel moves the draft; this layer follows it.
  useEffect(() => {
    const root = rootRef.current
    const wheel = event => {
      if (event.ctrlKey) return
      event.preventDefault()
      editorApiRef.current?.stage?.scrollBy({ top: event.deltaY, behavior: 'instant' })
    }
    root.addEventListener('wheel', wheel, { passive: false })
    return () => root.removeEventListener('wheel', wheel)
  }, [editorApiRef])

  const move = value => setSplit(Math.max(MIN, Math.min(MAX, value)))
  const drag = event => {
    if (!dragging.current || !frame) return
    move((event.clientX - rootRef.current.parentElement.getBoundingClientRect().left - frame.left) / frame.width)
  }
  const pick = event => {
    if (!view || !blockLines) return
    const position = view.posAtCoords({ x: event.clientX, y: event.clientY })
    if (position == null) return
    const index = blockAtLine(blockLines, view.state.doc.lineAt(position).number)
    if (index != null) selectBlock(editor, index)
  }
  const at = frame ? frame.left + frame.width * split : 0
  const code = kind === 'code'
  return <div ref={rootRef} className="lens" data-kind={kind} role="group" aria-label={code ? 'Soi mã LaTeX' : 'Soi bản in'} style={frame ? { left: at, width: frame.width * (1 - split) + (code ? Math.max(0, frame.room - 24) : 0) } : { visibility: 'hidden' }}>
    <div ref={windowRef} className="lens-window">
      {code
        ? <div className="lens-code" onClick={pick}><Suspense fallback={<p role="status">Đang tải mã LaTeX…</p>}><SourceEditor readOnly value={source} onChange={ignore} identity="lens" onReady={setView} /></Suspense></div>
        : <div className="lens-print" style={frame ? { left: -frame.width * split - 20, width: frame.width + 40 } : undefined}><PortalSlot host={pdfHost} /></div>}
    </div>
    <div className="lens-handle" onPointerDown={event => { if (event.target.closest('button:not([role="slider"])')) return; event.currentTarget.setPointerCapture(event.pointerId); dragging.current = true }} onPointerMove={drag} onPointerUp={() => { dragging.current = false }} onPointerCancel={() => { dragging.current = false }}>
      <button type="button" role="slider" aria-label="Vị trí thanh soi" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(split * 100)} onKeyDown={event => {
        const by = { ArrowLeft: -STEP, ArrowRight: STEP }[event.key]
        if (by) { event.preventDefault(); move(split + by) }
      }}><ChevronsLeftRight size={17} /></button>
      <button type="button" disabled={!code && Boolean(codeBlocked)} onClick={() => onKind(code ? 'print' : 'code')} title={code ? 'Đổi sang bản in' : codeBlocked || 'Đổi sang mã LaTeX'}>{code ? 'Mã' : stale ? 'In, chưa cập nhật' : 'In'}</button>
      <button type="button" onClick={onClose} aria-label="Đóng Soi" title="Đóng Soi"><X size={15} /></button>
    </div>
  </div>
}
