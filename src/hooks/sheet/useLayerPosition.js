import { useEffect, useRef } from 'react'
import { blockElement, blockIndexOf, selectBlock } from '../../editor/CurrentBlock.js'
import { blockAtLine, blockAtPlace } from '../../services/pdf/BlockPlaces.js'

const OFFSET = 180, MOVED = 80

// Keeps the place in the document when the page turns between Viết, Mã and In.
export function useLayerPosition({ enabled, editor, layout, sourceShown, sourceView, errorLine, pdfApiRef, pdfDocument, map, leaveRef }) {
  const latest = useRef(null)
  latest.current = { editor, map, errorLine }
  const code = useRef(null)
  const print = useRef(null)

  // Viết ↔ Đối chiếu: the text wraps again, so the selected block returns to the height it had on screen.
  const draft = useRef(null)
  const blockTop = () => {
    const { editor: current } = latest.current
    const element = current && !current.isDestroyed && blockElement(current, blockIndexOf(current.state.selection))
    const stage = element?.closest?.('.studio-paper-stage')
    if (!stage?.clientHeight) return null
    return { stage, top: element.getBoundingClientRect().top - stage.getBoundingClientRect().top }
  }
  leaveRef.current = () => {
    const place = enabled ? blockTop() : null
    draft.current = place && place.top >= 0 && place.top < place.stage.clientHeight ? place.top : null
  }
  useEffect(() => {
    const top = draft.current
    draft.current = null
    if (!enabled || top === null || sourceShown || layout === 'preview') return undefined
    let set = null
    const restore = () => {
      const now = blockTop()
      if (!now || (set !== null && Math.abs(now.stage.scrollTop - set) > 2)) return
      now.stage.scrollTo({ top: now.stage.scrollTop + now.top - Math.min(top, now.stage.clientHeight * .7), behavior: 'instant' })
      set = now.stage.scrollTop
    }
    restore()
    // Once more after the pages were measured at the new width.
    const timer = window.setTimeout(restore, 350)
    return () => window.clearTimeout(timer)
  }, [enabled, layout, sourceShown])

  // Viết → Mã: open the code at the selected block. A search or an error that already selected text wins.
  useEffect(() => {
    if (!enabled || !sourceShown || !sourceView) return
    const { map: { blockLines, selected }, errorLine: error } = latest.current
    const line = blockLines?.[selected]
    code.current = { view: sourceView, line }
    if (!line || error || !sourceView.state.selection.main.empty || line > sourceView.state.doc.lines) return
    const from = sourceView.state.doc.line(line).from
    sourceView.dispatch({ selection: { anchor: from } })
    // Measured after the first layout, so the line lands at its final height.
    const frame = requestAnimationFrame(() => { if (sourceView.dom.isConnected) sourceView.scrollDOM.scrollTop = sourceView.lineBlockAt(from).top + sourceView.documentPadding.top - OFFSET })
    return () => cancelAnimationFrame(frame)
  }, [enabled, sourceShown, sourceView])

  // Mã → Viết: follow the caret when it moved to another block.
  useEffect(() => {
    const left = code.current
    if (!enabled || sourceShown || !left) return
    code.current = null
    const { map: { blockLines, selected } } = latest.current
    const { doc, selection } = left.view.state
    const index = blockAtLine(blockLines, doc.lineAt(selection.main.head).number)
    if (index != null && index !== selected) selectBlock(latest.current.editor, index, { scroll: true })
  }, [enabled, sourceShown])

  // Viết → In, and back when the reader scrolled the printed pages.
  useEffect(() => {
    if (!enabled) return undefined
    if (layout !== 'preview') {
      const left = print.current
      print.current = null
      const index = left && blockAtPlace(latest.current.map.places, left.page, left.top)
      if (index != null) selectBlock(latest.current.editor, index, { scroll: true })
      return undefined
    }
    if (!pdfDocument) return undefined
    let scroller = null, start = 0
    const read = () => { print.current = Math.abs(scroller.scrollTop - start) > MOVED ? pdfApiRef.current?.placeUnder(OFFSET) : null }
    const timer = window.setTimeout(() => {
      const api = pdfApiRef.current
      if (!api) return
      const { mark } = latest.current.map
      if (mark) api.placeAt(mark, OFFSET)
      scroller = api.scroller
      start = scroller?.scrollTop || 0
      scroller?.addEventListener('scroll', read, { passive: true })
    }, 80)
    return () => { window.clearTimeout(timer); scroller?.removeEventListener('scroll', read) }
  }, [enabled, layout, pdfDocument, pdfApiRef])

  // Đối chiếu: bring the printed block into view when another block is selected.
  const { selected } = map
  useEffect(() => {
    if (!enabled || layout !== 'split') return
    const { mark } = latest.current.map, api = pdfApiRef.current
    if (!mark || !api?.scroller) return
    const before = (a, b) => a.page < b.page || (a.page === b.page && a.top < b.top)
    const top = api.placeUnder(80), bottom = api.placeUnder(api.scroller.clientHeight - 80)
    if (top && bottom && !before(mark, top) && !before(bottom, mark)) return
    const box = blockElement(latest.current.editor, selected)?.getBoundingClientRect()
    api.placeAt(mark, box ? Math.max(100, box.top - api.scroller.getBoundingClientRect().top) : OFFSET, 'smooth')
  }, [enabled, layout, selected, pdfApiRef])
}
