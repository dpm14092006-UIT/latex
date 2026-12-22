// Joins the two maps of a compiled document: the LaTeX line each draft block
// starts on (toLatex) and the page position of each line (SyncTeX).

// Baseline to the top of a line of text, in PDF points.
const ASCENT = 10

function startedBlocks(blockLines) {
  const starts = []
  blockLines?.forEach((line, index) => { if (line) starts.push({ index, line }) })
  return starts.sort((a, b) => a.line - b.line || a.index - b.index)
}

export function blockAtLine(blockLines, line) {
  let found = null
  for (const start of startedBlocks(blockLines)) {
    if (start.line > line) break
    found = start.index
  }
  return found
}

/** Sparse array: block index -> { page, top, height } in PDF points. */
export function blockPlaces(blockLines, positions) {
  if (!blockLines || !Array.isArray(positions) || !positions.length) return null
  const places = []
  const ordered = []
  let at = 0
  const starts = startedBlocks(blockLines)
  starts.forEach(({ index, line }, order) => {
    const end = starts[order + 1]?.line ?? Infinity
    while (at < positions.length && positions[at][0] < line) at += 1
    let first = null
    for (; at < positions.length && positions[at][0] < end; at += 1) {
      const [, page, y] = positions[at]
      if (!first || page < first.page || (page === first.page && y < first.y)) first = { page, y }
    }
    if (!first) return
    places[index] = { page: first.page, top: Math.max(0, first.y - ASCENT), height: ASCENT + 6 }
    ordered.push(places[index])
  })
  // A block reaches down to the next one when both are on the same page.
  ordered.forEach((place, order) => {
    const next = ordered[order + 1]
    if (next?.page === place.page && next.top > place.top + place.height) place.height = next.top - place.top - 4
  })
  return places
}

/** The block printed at a point of the PDF. */
export function blockAtPlace(places, page, top) {
  let found = null, best = null
  places?.forEach((place, index) => {
    if (place.page > page || (place.page === page && place.top > top + 4)) return
    if (best && (place.page < best.page || (place.page === best.page && place.top < best.top))) return
    best = place
    found = index
  })
  return found
}
