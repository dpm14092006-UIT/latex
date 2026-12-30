import { columnBlocks, layoutColumns, measureFormulas } from './ColumnLayout.js'
import { changedBlocks, layoutPages } from './PageLayout.js'
import { hasPageSpacer, pageSpacers, setPageSpacers } from './PageSpacers.js'

// Short manuscripts gain nothing from skipping off-screen paragraphs.
const MIN_SKIPPED_BLOCKS = 40
const close = (a, b) => Math.abs(a - b) < 0.5

// Runs the page passes of one editor and lets the browser skip off-screen paragraphs between them.
// Without that, every caret move, selection change and keystroke walks the whole manuscript.
// A skipped paragraph keeps the height it had when last rendered, so a pass may rely on it unless
// paragraphs off screen changed, or the width did; then a full pass renders every paragraph again.
export class PageMeasure {
  constructor(view, { getPaper, getStage, getZoom, isTwoColumn }) {
    Object.assign(this, { view, getPaper, getStage, getZoom, isTwoColumn, last: null, frame: 0, carets: new Set(), lost: [] })
  }

  // Blocks around the caret are on screen while they are edited, so their height is known
  // even when the reader scrolls away before the next pass.
  noteEdit() {
    this.carets.add(this.view.state.selection.$head.index(0))
  }

  editedAtCaret(index) {
    return [index - 1, index, index + 1].some(item => this.carets.has(item))
  }

  sizes() {
    return [this.getPaper(), this.view.dom].map(element => element.getBoundingClientRect())
  }

  // What a resize asks for: nothing when the last pass caused it itself.
  resizeNeeds() {
    if (!this.last || !this.getPaper()) return 'full'
    const now = this.sizes()
    if (now.some(({ width }, index) => !close(width, this.last.sizes[index].width))) return 'full'
    return now.every(({ height }, index) => close(height, this.last.sizes[index].height)) ? null : 'quick'
  }

  editNeeds() {
    const { last, view } = this
    if (!last || !view.dom.isConnected) return 'full'
    const { doc } = view.state
    const changed = changedBlocks(last.doc, doc)
    const stage = this.getStage()?.getBoundingClientRect()
    let from = 0
    for (let index = 0; index < changed.start; index++) from += doc.child(index).nodeSize
    let to = from
    let sameHeights = changed.restyled === false
    for (let index = changed.start; index < changed.end; index++) {
      const rect = view.nodeDOM(to)?.getBoundingClientRect?.()
      if (!rect || !stage) return 'full'
      if (!this.editedAtCaret(index) && (rect.bottom < stage.top || rect.top > stage.bottom)) return 'full'
      if (!close(rect.height, last.heights[index])) sameHeights = false
      to += doc.child(index).nodeSize
    }
    // The line that starts a page may move inside a block of constant height.
    if (!sameHeights || this.resizeNeeds() || hasPageSpacer(view.state, from, to)) return 'quick'
    last.doc = doc
    this.carets.clear()
    return null
  }

  run(full) {
    const { view } = this
    const paper = this.getPaper()
    const columns = this.isTwoColumn()
    const stage = this.getStage()
    const scrollTop = stage?.scrollTop ?? 0
    if (full) this.renderAll(paper)
    // Measure the layout without spacers (CSS on the paper, which ProseMirror does not own), so each pass
    // starts from the natural flow instead of the previous pass's result.
    if (!columns) paper.classList.add('is-measuring-pages')
    let layout
    try {
      layout = columns ? this.runColumns(paper, full) : layoutPages(view, paper, this.getZoom())
    } finally {
      paper.classList.remove('is-measuring-pages')
      // The stage scrolls smoothly; restoring a clamped offset must not animate.
      if (stage && stage.scrollTop !== scrollTop) stage.scrollTo({ top: scrollTop, behavior: 'instant' })
    }
    if (!columns) setPageSpacers(view, layout.spacers, { keepMarks: !full })
    const { doc } = view.state
    this.carets.clear()
    this.last = layout.heights.length === doc.childCount ? { doc, heights: layout.heights, sizes: this.sizes() } : null
    // Skipped paragraphs cannot break between columns.
    if (full && !columns && doc.childCount >= MIN_SKIPPED_BLOCKS) this.skipOffscreen(paper)
    return layout
  }

  runColumns(paper, full) {
    const { view } = this
    if (full) this.lost = []
    measureFormulas(view)
    const blocks = columnBlocks(view.state.doc)
    // Tables get their width before anything is measured; old page ends collapse while measuring.
    const drawn = pageSpacers(view.state)
    // Page ends stay drawn while typing; a replaced table or formula has lost its looks and needs them again.
    const stale = blocks.length !== drawn.blocks.length || blocks.some((block, index) => block.class !== drawn.blocks[index].class || block.style !== drawn.blocks[index].style
      || (block.class && !view.nodeDOM(block.from)?.classList?.contains(block.class.split(' ').at(-1))))
    if (full || stale) setPageSpacers(view, [], { keepMarks: false, blocks, redraw: true })
    return layoutColumns(view, paper, this.getZoom(), {
      measure: read => {
        paper.classList.add('is-measuring-pages')
        try { return read() } finally { paper.classList.remove('is-measuring-pages') }
      },
      // Page ends that only wait to be measured keep the heights they had, so an unchanged page is not set anew.
      apply: (next, estimate = false) => {
        const sized = estimate ? next.map((spacer, index) => ({ ...spacer, space: drawn.spacers[index]?.space || 1 })) : next
        // Each page end keeps its element, resized here: new elements would restyle and lay out the whole text.
        setPageSpacers(view, sized.map((spacer, index) => ({ ...spacer, key: `page-end-${index}` })), { keepMarks: false, blocks })
        const elements = Array.from(view.dom.querySelectorAll('.studio-page-spacer'))
        elements.forEach((element, index) => { element.style.height = `${sized[index].space}px` })
        return elements.map(element => element.getBoundingClientRect())
      },
      lost: this.lost,
    })
  }

  renderAll(paper) {
    cancelAnimationFrame(this.frame)
    paper.classList.remove('skips-offscreen')
  }

  // The browser records the rendered heights at the end of a frame.
  skipOffscreen(paper) {
    this.frame = requestAnimationFrame(() => {
      this.frame = requestAnimationFrame(() => paper.classList.add('skips-offscreen'))
    })
  }

  destroy() {
    cancelAnimationFrame(this.frame)
    this.getPaper()?.classList.remove('skips-offscreen')
  }
}
