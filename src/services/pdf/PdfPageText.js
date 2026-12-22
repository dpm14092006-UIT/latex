import { buildPageText, findNormalizedMatch } from './PdfTextSync.js'

// pdf.js Util.transform: glyph coordinates in viewport (CSS px, top-left) space.
function multiplyTransform(m1, m2) {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ]
}

async function extractPageText(pdf, pageNumber) {
  const page = await pdf.getPage(pageNumber)
  const viewport = page.getViewport({ scale: 1 })
  const content = await page.getTextContent()
  const items = []
  for (const item of content.items) {
    if (typeof item.str !== 'string') continue
    const tx = multiplyTransform(viewport.transform, item.transform)
    const height = Math.hypot(tx[2], tx[3]) || Math.abs(item.height) || 10
    // The glyph box rises about 0.8 em above the baseline at tx[5].
    items.push({ str: item.str, hasEOL: Boolean(item.hasEOL), x: tx[4], y: tx[5] - height * .8, width: Math.abs(item.width || 0), height })
  }
  const { text, map, itemStarts } = buildPageText(items)
  return { width: viewport.width, items, text, map, itemStarts }
}

// Keep normalized strings longer than the much larger glyph and offset arrays.
// Sizes estimate retained content. Hard entry limits also cover blank pages.
function pageCache(maxEntries, maxBytes) {
  const entries = new Map()
  let bytes = 0
  function remove(number) {
    const entry = entries.get(number)
    if (!entry) return
    bytes -= entry.size
    entries.delete(number)
  }
  return {
    get(number) {
      const entry = entries.get(number)
      if (!entry) return undefined
      entries.delete(number)
      entries.set(number, entry)
      return entry.value
    },
    put(number, value, size) {
      remove(number)
      if (size > maxBytes) return
      while (entries.size >= maxEntries || bytes + size > maxBytes) remove(entries.keys().next().value)
      bytes += size
      entries.set(number, { value, size })
    },
  }
}

export function createPdfTextIndex(pdf) {
  const details = pageCache(12, 8 * 1024 * 1024)
  const texts = pageCache(2048, 8 * 1024 * 1024)
  const pending = new Map()
  function getPage(number) {
    const cached = details.get(number)
    if (cached) return Promise.resolve(cached)
    if (pending.has(number)) return pending.get(number)
    const request = extractPageText(pdf, number).then(page => {
      texts.put(number, page.text, page.text.length * 2)
      const itemBytes = page.items.reduce((sum, item) => sum + 160 + item.str.length * 2, 0)
      details.put(number, page, itemBytes + page.text.length * 2 + page.map.length * 8)
      return page
    }).finally(() => pending.delete(number))
    pending.set(number, request)
    return request
  }
  async function find(snippet, nearPage, isCurrent) {
    // Keep just the normalized strings for the duration of a search. Three
    // readers share a cursor instead of issuing a promise per PDF page at once.
    // Collect hits before inserting misses, so a scan larger than the LRU
    // cannot evict every cached page just before reaching it.
    const pages = Array.from({ length: pdf.numPages }, (_, i) => texts.get(i + 1))
    let next = 0, failed = false
    async function read() {
      while (!failed && isCurrent() && next < pages.length) {
        const index = next++
        if (pages[index] === undefined) pages[index] = (await getPage(index + 1)).text
      }
    }
    try {
      await Promise.all([read(), read(), read()])
    } catch (error) {
      failed = true
      throw error
    }
    if (!isCurrent()) return null
    const match = findNormalizedMatch(pages, snippet, { nearPage })
    if (!match) return null
    const page = await getPage(match.page)
    return isCurrent() ? { page, match } : null
  }
  return { getPage, find }
}
