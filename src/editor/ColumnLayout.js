// Lays the draft out like an IEEE page: two columns of 252 pt, tables that need
// more set across both where they are typed. The browser fills and balances the
// columns; this module decides where each page ends and which tables span.
import { analyzeTableLayout, fitTwoColumnTable } from '../services/latex/LatexTableLayout.js'
import { normalizeTableStyle } from '../services/tables/TableStyles.js'
import { typedTableCaption } from '../services/tables/TableCaptions.js'
import { typedTableNote } from '../services/tables/TableNotes.js'
import { PAGE_BOTTOM_INSET, PAGE_GAP, PAGE_HEIGHT, PAGE_STEP, PAGE_TOP_INSET, measureLines, lineStartPosition, pageBlocks } from './PageLayout.js'

const PAGE_TEXT = PAGE_HEIGHT - PAGE_TOP_INSET - PAGE_BOTTOM_INSET

const fits = new WeakMap()
function tableFit(node) {
  if (!fits.has(node)) {
    const json = node.toJSON(), style = normalizeTableStyle(json.attrs)
    fits.set(node, fitTwoColumnTable(analyzeTableLayout(json, style), style))
  }
  return fits.get(node)
}

// Measure against the current scale: KaTeX fonts may replace fallback glyphs
// after the first pass. The automatic number's padding stays fixed in pixels.
function formulaScale(dom) {
  const width = dom.clientWidth, scale = parseFloat(dom.style.fontSize) || 1
  if (!width || dom.scrollWidth <= width || !dom.querySelector('.katex')) return scale
  const fixed = dom.hasAttribute('data-equation-number') ? parseFloat(getComputedStyle(dom, '::after').paddingLeft) : 0
  const fit = scale * (width - fixed - 2) / (dom.scrollWidth - fixed)
  return Math.max(0.5, Math.floor(100 * fit) / 100)
}

/** Looks of the blocks that depend on the column: tables with the caption and note typed around them, and long formulas. */
export function columnBlocks(view) {
  const blocks = []
  const { doc } = view.state
  pageBlocks(view).forEach(({ node, dom, from: offset, to }, index) => {
    if (node.type.name === 'blockMath') {
      const scale = formulaScale(dom)
      if (scale < 1) blocks.push({ from: offset, to, style: `font-size: ${scale}em` })
    }
    if (node.type.name !== 'table') return
    const { wide, fontSize } = tableFit(node)
    blocks.push({ from: offset, to: offset + node.nodeSize, class: `is-${fontSize}-table${wide ? ' is-wide' : ''}` })
    const span = wide ? 'is-wide ' : ''
    const previous = index ? doc.child(index - 1) : null, next = index + 1 < doc.childCount ? doc.child(index + 1) : null
    if (previous?.type.name === 'paragraph' && typedTableCaption(node.attrs, previous.textContent)) {
      blocks.push({ from: offset - previous.nodeSize, to: offset, class: `${span}is-typed-caption` })
    }
    if (next?.type.name === 'paragraph' && !String(node.attrs.note || '').trim() && typedTableNote.test(next.textContent)) {
      blocks.push({ from: offset + node.nodeSize, to: offset + node.nodeSize + next.nodeSize, class: `${span}is-typed-note` })
    }
  })
  return blocks
}

// Pieces a column can break between, measured in one long column. `keep` ties
// a piece to the next one: a heading to its text, a caption to its table.
function columnPieces(view, paper, zoom) {
  const paperTop = paper.getBoundingClientRect().top
  const blocks = pageBlocks(view)
  const pieces = []
  const heights = blocks.map(({ node, from, to, dom }) => {
    if (dom.classList.contains('is-other-part')) return 0
    const rect = dom.getBoundingClientRect()
    const top = (rect.top - paperTop) / zoom, height = rect.height / zoom
    const block = { from, to }
    if (dom.hasAttribute('data-page-break')) { pieces.push({ block, top, height, breaks: true }); return rect.height }
    const wide = dom.classList.contains('is-wide')
    const caption = dom.classList.contains('is-typed-caption')
    const lines = !wide && !caption && node.type.name === 'paragraph' && height > 30 ? measureLines(dom, paperTop, zoom) : []
    if (lines.length > 1) lines.forEach((line, index) => pieces.push({ block, dom, line: index ? line.top : null, top: index ? line.top : top, height: line.bottom - line.top }))
    else pieces.push({ block, top, height, wide, keep: node.type.name === 'heading' || caption })
    return rect.height
  })
  // The space up to the next piece belongs to a piece, except at the foot of a column.
  pieces.forEach((piece, index) => { piece.advance = Math.max(piece.height, (pieces[index + 1]?.top ?? piece.top + piece.height) - piece.top) })
  return { pieces, heights }
}

// How many of the pieces from `start` fill one column `limit` high.
function fillColumn(pieces, start, end, limit) {
  let used = 0, at = start
  while (at < end && used + pieces[at].height <= limit + 0.5) { used += pieces[at].advance; at += 1 }
  let kept = at
  while (kept > start && kept < end && pieces[kept - 1].keep) kept -= 1
  return kept > start ? kept : at
}

const fillColumns = (pieces, start, end, limit) => {
  const middle = fillColumn(pieces, start, end, limit)
  return middle < end ? fillColumn(pieces, middle, end, limit) : middle
}

/** Lowest height at which both columns together hold the pieces. */
function balancedHeight(pieces, start, end) {
  let total = 0
  for (let at = start; at < end; at += 1) total += pieces[at].advance
  let low = total / 2 - 1, high = total
  while (high - low > 1) {
    const middle = (low + high) / 2
    if (fillColumns(pieces, start, end, middle) >= end) high = middle
    else low = middle
  }
  return end > start ? high : 0
}

/** Index of the first piece of every page after the first. `room` gives the height each page has for text. */
export function planColumns(pieces, room) {
  const breaks = []
  let page = 0, used = 0
  const turn = at => { breaks.push(at); page += 1; used = 0 }
  for (let at = 0; at < pieces.length;) {
    if (pieces[at].breaks) { at += 1; if (at < pieces.length) turn(at); continue }
    if (pieces[at].wide) {
      let end = at + 1, height = pieces[at].advance
      while (end < pieces.length && pieces[end].wide && pieces[end - 1].keep) { height += pieces[end].advance; end += 1 }
      if (used && used + height > room(page)) turn(at)
      used += height
      while (used > room(page) + PAGE_TEXT) { used -= PAGE_STEP; page += 1 }
      at = end
      continue
    }
    let end = at
    while (end < pieces.length && !pieces[end].wide && !pieces[end].breaks) end += 1
    const free = room(page) - used
    const filled = free < 40 ? at : fillColumns(pieces, at, end, free)
    if (filled >= end) { used += balancedHeight(pieces, at, end); at = end }
    else if (filled > at || used || free < 40) { turn(filled); at = filled }
    // A piece taller than a whole page has to go somewhere.
    else { used += pieces[at].advance; at += 1 }
  }
  return breaks
}

/**
 * Page ends for the current text. `measure` reads the text set in one long
 * column, `apply` draws page ends and returns where each one landed, and `lost`
 * is what earlier runs learned about the height the browser needs per page.
 */
export function layoutColumns(view, paper, zoom, { measure, apply, lost }) {
  const paperTop = () => paper.getBoundingClientRect().top
  const frontmatter = paper.querySelector('.studio-frontmatter')
  const start = frontmatter ? (frontmatter.getBoundingClientRect().bottom - paperTop()) / zoom - PAGE_TOP_INSET : 0
  const plan = pieces => planColumns(pieces, page => PAGE_TEXT - (page ? 0 : start) - (lost[page] || 0)).map(at => {
    const { block, dom, line } = pieces[at]
    const position = line == null ? null : lineStartPosition(view, dom, line, paperTop(), zoom)
    return position === null || position <= block.from || position >= block.to - 1
      ? { kind: 'column', from: block.from } : { kind: 'line', from: position, block }
  })
  let pieces, heights, spacers = []
  // The plan is an estimate; a page the browser sets longer gets less text.
  for (let pass = 0; pass < 5; pass += 1) {
    const ends = measure(() => {
      if (!pieces) ({ pieces, heights } = columnPieces(view, paper, zoom))
      return plan(pieces)
    })
    const marks = apply(ends, true)
    const origin = paperTop()
    let shift = 0, fits = true
    spacers = ends.map((end, index) => {
      const top = (marks[index].top - origin) / zoom + shift
      const page = Math.max(index, Math.floor(Math.max(0, top - PAGE_TOP_INSET - 1) / PAGE_STEP))
      const over = top - (page * PAGE_STEP + PAGE_TOP_INSET + PAGE_TEXT)
      if (over > 3 && index === page) { lost[index] = (lost[index] || 0) + over + 4; fits = false }
      const space = Math.max(1, Math.round((page + 1) * PAGE_STEP + PAGE_TOP_INSET - top))
      shift += space - marks[index].height / zoom
      return { ...end, space }
    })
    if (fits) break
  }
  apply(spacers)
  const bottoms = pageBlocks(view).filter(({ dom }) => !dom.classList.contains('is-other-part')).slice(-3).map(({ dom }) => dom.getBoundingClientRect().bottom)
  const contentBottom = Math.max(PAGE_TOP_INSET + start, ...bottoms.map(bottom => (bottom - paperTop()) / zoom))
  // A table longer than a page runs across the gap, so paper is drawn under it.
  const bridges = []
  for (const { dom } of pageBlocks(view)) {
    if (!dom.classList.contains('is-wide')) continue
    const rect = dom.getBoundingClientRect()
    const top = (rect.top - paperTop()) / zoom, bottom = (rect.bottom - paperTop()) / zoom
    for (let gap = Math.max(0, Math.floor(top / PAGE_STEP)); bottom > gap * PAGE_STEP + PAGE_HEIGHT; gap += 1) if (top < (gap + 1) * PAGE_STEP - PAGE_GAP) bridges.push(gap)
  }
  return { heights, spacers, bridges, contentBottom }
}
