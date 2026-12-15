// Content-based jumping between the draft and the compiled PDF (there is no
// SyncTeX). Both sides are reduced to a comparable "match text" (lowercase, no
// Vietnamese diacritics, no punctuation, hyphenation undone) and a snippet from
// one side is located on the other with a sliding window of consecutive words.

const LIGATURES = {
  'ﬀ': 'ff', 'ﬁ': 'fi', 'ﬂ': 'fl', 'ﬃ': 'ffi', 'ﬄ': 'ffl', 'ﬅ': 'st', 'ﬆ': 'st',
}
const HYPHENS = new Set(['-', '‐', '‑', '‒', '¬'])
const SOFT_HYPHEN = '­'
const WORD_CHAR = /[\p{L}\p{N}]/u
const MAX_WINDOW = 8
const MIN_WINDOW = 4

function foldChar(char) {
  if (LIGATURES[char]) return LIGATURES[char]
  return char.toLowerCase().normalize('NFD').replace(/\p{M}+/gu, '').replace(/đ/g, 'd')
}

/**
 * Normalizes `raw` and records, for every character of the result, the index of
 * the raw character it came from (`map[i]`), so matches can be mapped back.
 */
export function normalizeWithMap(raw) {
  const source = String(raw ?? '')
  const chars = []
  const map = []
  const pushSpace = index => {
    if (chars.length && chars[chars.length - 1] !== ' ') { chars.push(' '); map.push(index) }
  }
  let previousWord = false
  for (let index = 0; index < source.length;) {
    const char = String.fromCodePoint(source.codePointAt(index))
    const next = index + char.length
    if (char === SOFT_HYPHEN) { index = next; continue }
    if (HYPHENS.has(char) && previousWord) {
      // "word-\nbreak" (also across pdf.js items) is one word broken by a line end.
      const rest = /^[ \t\r]*\n\s*/.exec(source.slice(next))
      const after = rest ? source.codePointAt(next + rest[0].length) : undefined
      if (rest && after !== undefined && WORD_CHAR.test(String.fromCodePoint(after))) {
        index = next + rest[0].length
        continue
      }
    }
    let wrote = false
    for (const folded of foldChar(char)) {
      if (WORD_CHAR.test(folded)) { chars.push(folded); map.push(index); wrote = true }
      else pushSpace(index)
    }
    previousWord = wrote
    index = next
  }
  if (chars[chars.length - 1] === ' ') { chars.pop(); map.pop() }
  return { text: chars.join(''), map }
}

export function normalizeForMatch(text) {
  return normalizeWithMap(text).text
}

function wordsOf(normalized) {
  return normalized ? normalized.split(' ') : []
}

/**
 * Core window search over already-normalized texts. Returns the hit with
 * `{ pageIndex, index, length, score, unique }` or null.
 */
function searchWindows(texts, snippet, { nearPage } = {}) {
  const words = wordsOf(normalizeForMatch(snippet))
  if (!words.length || !texts.length) return null
  const padded = texts.map(text => ` ${text} `)
  const maxSize = Math.min(MAX_WINDOW, words.length)
  const minSize = Math.min(MIN_WINDOW, words.length)
  let fallback = null
  const tryWindows = (size, uniqueOnly) => {
    let best = null
    for (let start = 0; start + size <= words.length; start += 1) {
      const phrase = words.slice(start, start + size).join(' ')
      // A short snippet must still be distinctive enough to mean anything.
      if (phrase.replace(/ /g, '').length < (size >= MIN_WINDOW ? 8 : 12)) continue
      // Keep just the nearest hit, extending it once. After the first fallback
      // we only care about uniqueness, so stop scanning at the second hit.
      const needle = ` ${phrase} `
      let count = 0, candidate, distance = Infinity
      pages: for (let pageIndex = 0; pageIndex < padded.length; pageIndex++) {
        const text = padded[pageIndex]
        for (let at = text.indexOf(needle); at !== -1; at = text.indexOf(needle, at + 1)) {
          count++
          if (count > 1 && (uniqueOnly || fallback)) break pages
          const delta = nearPage ? Math.abs(pageIndex + 1 - nearPage) : 0
          if (!candidate || delta < distance) {
            candidate = { pageIndex, index: at, length: phrase.length, start, size }
            distance = delta
          }
        }
      }
      if (count === 1) {
        const hit = extendHit(texts[candidate.pageIndex], words, candidate)
        if (!best || hit.length > best.length) best = { ...hit, unique: true }
      } else if (count > 1 && !uniqueOnly && !fallback) {
        fallback = { hit: extendHit(texts[candidate.pageIndex], words, candidate), count }
      }
    }
    return best
  }
  for (let size = maxSize; size >= minSize; size -= 1) {
    const hit = tryWindows(size, false)
    if (hit) return { ...hit, score: Math.min(1, hit.matched / maxSize) }
  }
  // Three words may still be unique; shorter windows are never trusted.
  if (minSize > 3) {
    const hit = tryWindows(3, true)
    if (hit) return { ...hit, score: Math.min(1, hit.matched / maxSize) * .75 }
  }
  if (!fallback) return null
  // Several equally good places: take the one nearest the hint (or the first).
  const { hit, count } = fallback
  return {
    ...hit,
    unique: false,
    score: Math.min(1, hit.matched / maxSize) / count,
  }
}

// Grows a window hit over neighbouring snippet words that also match, so the
// result covers as much of the snippet as the text really shares.
function extendHit(text, words, hit) {
  let begin = hit.index
  let end = hit.index + hit.length
  let matched = hit.size
  for (let k = hit.start + hit.size; k < words.length; k += 1) {
    const word = words[k]
    const after = end + 1 + word.length
    if (text.slice(end, after) !== ` ${word}` || (after < text.length && text[after] !== ' ')) break
    end = after
    matched += 1
  }
  for (let k = hit.start - 1; k >= 0; k -= 1) {
    const word = words[k]
    const before = begin - 1 - word.length
    if (before < 0 || text.slice(before, begin) !== `${word} ` || (before > 0 && text[before - 1] !== ' ')) break
    begin = before
    matched += 1
  }
  return { pageIndex: hit.pageIndex, index: begin, length: end - begin, matched }
}

/**
 * Finds `snippet` in a list of page texts (raw or normalized).
 * Returns `{ page, pageIndex, index, length, score, unique }` where `page` is
 * 1-based, `index`/`length` address the page's normalizeForMatch() text, and
 * `score` is in (0, 1] (1 = full 8-word window, unique). Null when not found.
 * `options.nearPage` (1-based) breaks ties between repeated passages.
 */
export function findBestMatch(haystackPages, snippet, options = {}) {
  const texts = (haystackPages || []).map(page => normalizeForMatch(page))
  return findNormalizedMatch(texts, snippet, options)
}

// PDF pages from buildPageText already have normalized text and offset maps.
export function findNormalizedMatch(texts, snippet, options = {}) {
  const hit = searchWindows(texts, snippet, options)
  if (!hit) return null
  return { page: hit.pageIndex + 1, pageIndex: hit.pageIndex, index: hit.index, length: hit.length, score: hit.score, unique: hit.unique }
}

/**
 * Builds the searchable text of a page from pdf.js text items
 * (`{ str, hasEOL }`). Returns `{ raw, text, map, itemStarts }`: `text` is the
 * normalized text, `map[i]` its raw offset, `itemStarts[k]` the raw offset of item k.
 */
export function buildPageText(items) {
  const { raw, itemStarts } = joinPageItems(items)
  return { raw, itemStarts, ...normalizeWithMap(raw) }
}

function joinPageItems(items) {
  let raw = ''
  const itemStarts = []
  ;(items || []).forEach((item, index) => {
    if (index > 0 && raw && !/\s$/.test(raw)) {
      const previous = items[index - 1]
      if (previous.hasEOL) raw += '\n'
      else if (isNewLine(previous, item)) raw += ' '
    }
    itemStarts.push(raw.length)
    raw += item.str || ''
    if (item.hasEOL && index === items.length - 1) raw += '\n'
  })
  return { raw, itemStarts }
}

function isNewLine(previous, item) {
  if (typeof previous?.y !== 'number' || typeof item?.y !== 'number') return false
  const height = Math.max(previous.height || 0, item.height || 0, 1)
  return Math.abs(previous.y - item.y) > height * .5
}

/** Index of the item containing raw offset `offset` (binary search over itemStarts). */
export function itemAtOffset(itemStarts, offset) {
  let low = 0
  let high = itemStarts.length - 1
  let found = 0
  while (low <= high) {
    const middle = (low + high) >> 1
    if (itemStarts[middle] <= offset) { found = middle; low = middle + 1 } else high = middle - 1
  }
  return found
}

/**
 * Locates a PDF snippet in a ProseMirror document (e.g. editor.state.doc).
 * Returns `{ from, to, score }` (document positions of the matched words) or null.
 */
export function locateInDocument(doc, text) {
  if (!doc || !text) return null
  let raw = ''
  const positions = []
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true
    if (raw) { raw += '\n'; positions.push(pos) }
    node.forEach((child, offset) => {
      const start = pos + 1 + offset
      if (child.isText) {
        for (let index = 0; index < child.text.length; index += 1) positions.push(start + index)
        raw += child.text
      } else {
        // Inline atoms (math, breaks, citations) separate words.
        raw += ' '
        positions.push(start)
      }
    })
    return false
  })
  if (!raw) return null
  const { text: normalized, map } = normalizeWithMap(raw)
  const hit = searchWindows([normalized], text)
  if (!hit) return null
  const from = positions[map[hit.index]]
  const to = positions[map[hit.index + hit.length - 1]] + 1
  return { from, to, score: hit.score }
}

/**
 * Returns about `wordCount` words around the point (x, y) from text items in
 * viewport coordinates: `{ str, x, y, width, height, hasEOL }` with (x, y) the
 * top-left corner of the item box. Empty string when there is no text nearby.
 */
export function textAroundPoint(items, x, y, wordCount = 12) {
  const list = (items || []).filter(item => item && typeof item.str === 'string')
  if (!list.length) return ''
  let nearest = -1
  let nearestDistance = Infinity
  list.forEach((item, index) => {
    if (!item.str.trim()) return
    const dx = x < item.x ? item.x - x : x > item.x + item.width ? x - item.x - item.width : 0
    const dy = y < item.y ? item.y - y : y > item.y + item.height ? y - item.y - item.height : 0
    // Lines matter more than columns: a click between words belongs to its line.
    const distance = dy * 3 + dx
    if (distance < nearestDistance) { nearestDistance = distance; nearest = index }
  })
  if (nearest < 0) return ''
  const target = list[nearest]
  const tolerance = Math.max(target.height * 4, 40)
  if (nearestDistance > tolerance * 3) return ''
  const { raw, itemStarts } = joinPageItems(list)
  const ratio = target.width > 0 ? Math.max(0, Math.min(1, (x - target.x) / target.width)) : 0
  const offset = itemStarts[nearest] + Math.min(target.str.length, Math.round(ratio * target.str.length))
  // Undo end-of-line hyphenation so a broken word counts (and matches) as one.
  const unhyphenate = value => value.replace(/(\p{L})[-‐‑]\s*\n\s*(?=\p{L})/gu, '$1')
  const before = unhyphenate(raw.slice(0, offset)).split(/\s+/)
  const after = unhyphenate(raw.slice(offset)).split(/\s+/)
  // The clicked word straddles the split point: glue its halves back together.
  const half = Math.floor(wordCount / 2)
  const head = before.pop() || ''
  const tail = after.shift() || ''
  const words = [...before.slice(-half), head + tail, ...after.slice(0, wordCount - half - 1)]
  return words.filter(Boolean).join(' ')
}
