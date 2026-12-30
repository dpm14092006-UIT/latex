export const PAGE_HEIGHT = 1240
export const PAGE_GAP = 36
export const PAGE_STEP = PAGE_HEIGHT + PAGE_GAP
export const PAGE_TOP_INSET = 58
export const PAGE_BOTTOM_INSET = 96
const USABLE_PAGE_HEIGHT = PAGE_HEIGHT - PAGE_TOP_INSET - PAGE_BOTTOM_INSET
const pageOf = top => Math.max(0, Math.floor(Math.max(0, top - PAGE_TOP_INSET) / PAGE_STEP))
const pageTextStart = page => page * PAGE_STEP + PAGE_TOP_INSET
const pageTextEnd = page => page * PAGE_STEP + PAGE_HEIGHT - PAGE_BOTTOM_INSET
const roundSpace = value => Math.round(value * 10) / 10

// Line boxes of a paragraph in paper units; KaTeX fragments overlap their line and merge into it.
export function measureLines(dom, paperTop, zoom) {
  const range = document.createRange()
  range.selectNodeContents(dom)
  const rects = Array.from(range.getClientRects())
    .filter(rect => rect.height > 3)
    .map(rect => ({ top: (rect.top - paperTop) / zoom, bottom: (rect.bottom - paperTop) / zoom }))
    .sort((a, b) => a.top - b.top)
  const lines = []
  for (const rect of rects) {
    const line = lines.at(-1)
    if (line && rect.top < line.bottom - 2) line.bottom = Math.max(line.bottom, rect.bottom)
    else lines.push({ ...rect })
  }
  return lines
}

// Document position of the first character (or inline formula) laid out at or below `lineTop`.
export function lineStartPosition(view, dom, lineTop, paperTop, zoom) {
  const walker = document.createTreeWalker(dom, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {
    acceptNode: node => {
      if (node.nodeType === Node.ELEMENT_NODE) {
        if (node.classList.contains('studio-page-spacer')) return NodeFilter.FILTER_REJECT
        return node.dataset.type === 'inline-math' ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP
      }
      return node.parentElement?.closest('[data-type="inline-math"]') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT
    },
  })
  const range = document.createRange()
  const topOf = (node, offset) => {
    range.setStart(node, offset)
    range.setEnd(node, offset + 1)
    const rect = Array.from(range.getClientRects()).find(item => item.height > 3)
    return rect ? (rect.top - paperTop) / zoom : -Infinity
  }
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.nodeType === Node.ELEMENT_NODE) {
      const rect = node.getBoundingClientRect()
      if ((rect.bottom - paperTop) / zoom > lineTop + 2) return view.posAtDOM(node, 0)
      continue
    }
    const length = node.textContent.length
    if (!length || topOf(node, length - 1) < lineTop - 2) continue
    let low = 0
    let high = length - 1
    while (low < high) {
      const middle = (low + high) >> 1
      if (topOf(node, middle) >= lineTop - 2) high = middle
      else low = middle + 1
    }
    // A wrapped line starts after the space that ended the previous one.
    return view.posAtDOM(node, low)
  }
  return null
}

// ProseMirror's nodeDOM(pos) scans preceding top-level siblings. Repeating
// it for every paragraph makes measuring long manuscripts quadratic. Page
// break widgets are the only top-level widgets installed by this editor, so
// skip those and walk the corresponding DOM children in document order.
export function pageBlocks(view) {
  const { doc } = view.state
  let child = view.dom.firstChild
  const blocks = []
  doc.forEach((node, from) => {
    while (child?.classList?.contains('studio-page-spacer')) child = child.nextSibling
    const expected = node.type.name === 'paragraph' ? 'P' : node.type.name === 'heading' ? 'H' + node.attrs.level : null
    const matches = child && (!expected || child.nodeName === expected)
    const dom = matches ? child : view.nodeDOM(from)
    if (dom instanceof HTMLElement) blocks.push({ node, from, to: from + node.nodeSize, dom })
    child = dom?.parentNode === view.dom ? dom.nextSibling : child?.nextSibling
  })
  return blocks
}

// Range of top-level blocks of `after` that differ from `before`; unchanged nodes keep their
// identity. `restyled` is false when the same blocks, with the same markup, only hold new content.
export function changedBlocks(before, after) {
  const shared = Math.min(before.childCount, after.childCount)
  let start = 0
  while (start < shared && before.child(start) === after.child(start)) start++
  let tail = 0
  while (tail < shared - start && before.child(before.childCount - 1 - tail) === after.child(after.childCount - 1 - tail)) tail++
  const end = after.childCount - tail
  let restyled = before.childCount !== after.childCount
  for (let index = start; index < end && !restyled; index++) restyled = !before.child(index).sameMarkup(after.child(index))
  return { start, end, restyled }
}

// Word-style flow over the unspaced layout: paragraphs split between lines, other blocks move whole,
// a heading at the bottom of a page moves with the block that follows it, and blocks that cannot move
// (taller than a page) get paper painted across the gaps they cross.
export function layoutPages(view, paper, zoom) {
  const paperTop = paper.getBoundingClientRect().top
  const blocks = pageBlocks(view)
  const spacers = []
  const heights = []
  const bridges = new Set()
  let inserted = 0
  let contentBottom = PAGE_TOP_INSET
  const frontmatter = paper.querySelector('.studio-frontmatter')
  if (frontmatter) {
    contentBottom = (frontmatter.getBoundingClientRect().bottom - paperTop) / zoom
    for (let page = 0; page < pageOf(contentBottom); page++) bridges.add(page)
  }
  let forceBreak = false
  let heading = null
  for (let index = 0; index < blocks.length; index++) {
    const { node, from, to, dom } = blocks[index]
    if (dom.classList.contains('is-other-part')) { heights[index] = 0; continue }
    const rect = dom.getBoundingClientRect()
    const naturalTop = (rect.top - paperTop) / zoom
    const height = rect.height / zoom
    heights[index] = rect.height
    const insertedBefore = inserted
    const spacerCount = spacers.length
    let top = naturalTop + inserted
    const page = pageOf(top)
    const afterPageBreak = forceBreak
    forceBreak = dom.hasAttribute('data-page-break')
    let split = false
    let movedToNextPage = false

    const crossesBottom = top + height > pageTextEnd(page) + 1
    if (top > pageTextStart(page) + 1 && (afterPageBreak || top > pageTextEnd(page) || crossesBottom)) {
      const lines = !afterPageBreak && top <= pageTextEnd(page) && node.type.name === 'paragraph' ? measureLines(dom, paperTop, zoom) : []
      if (lines.length > 1 && lines[0].bottom + inserted <= pageTextEnd(page) + 1) {
        split = true
        for (const line of lines.slice(1)) {
          const lineTop = line.top + inserted
          const linePage = pageOf(lineTop)
          if (line.bottom + inserted <= pageTextEnd(linePage) + 1) continue
          const position = lineStartPosition(view, dom, line.top, paperTop, zoom)
          if (position === null || position <= from || position >= to - 1) break
          const space = roundSpace(pageTextStart(linePage + 1) - lineTop)
          if (space <= 1) continue
          spacers.push({ kind: 'line', from: position, space, block: { from, to } })
          inserted += space
        }
      } else if (afterPageBreak || top > pageTextEnd(page) || height <= USABLE_PAGE_HEIGHT) {
        const space = roundSpace(pageTextStart(page + 1) - top)
        if (space > 1) {
          spacers.push({ kind: 'block', from, to, space })
          inserted += space
          top += space
          movedToNextPage = true
        }
      }
    }

    // Keep a heading with the block after it instead of leaving it alone at the bottom of a page.
    if (movedToNextPage && !afterPageBreak && heading && heading.page === page) {
      spacers.length = heading.spacerCount
      const headingTop = heading.naturalTop + heading.insertedBefore
      const space = roundSpace(pageTextStart(heading.page + 1) - headingTop)
      spacers.push({ kind: 'block', from: heading.from, to: heading.to, space })
      inserted = heading.insertedBefore + space
      forceBreak = false
      heading = null
      index -= 1
      continue
    }

    const bottom = naturalTop + inserted + height
    if (!split) {
      for (let gapIndex = Math.max(0, Math.floor(top / PAGE_STEP) - 1); gapIndex <= Math.floor(bottom / PAGE_STEP); gapIndex++) {
        if (top < (gapIndex + 1) * PAGE_STEP && bottom > gapIndex * PAGE_STEP + PAGE_HEIGHT) bridges.add(gapIndex)
      }
    }
    contentBottom = Math.max(contentBottom, bottom)
    heading = node.type.name === 'heading' && top > pageTextStart(pageOf(top)) + 1
      ? { from, to, naturalTop, insertedBefore, spacerCount, page: pageOf(top) }
      : null
  }
  return { heights, spacers, bridges: Array.from(bridges).sort((a, b) => a - b), contentBottom }
}
