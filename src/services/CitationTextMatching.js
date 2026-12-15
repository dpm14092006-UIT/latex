import { familyName, shortAuthors, splitAuthors, stripLatex } from './Bibliography.js'

const canonicalYear = value => value.toLowerCase().replace(/\s+/g, '').replace(/^n\.?d\.?$/, 'n.d.')

export const normalizeName = value => stripLatex(value).normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/gi, 'd')
  .toLowerCase().replace(/va cong su/g, 'et al').replace(/(?:\band\b|\bva\b)/gu, '&')
  .replace(/[^\p{L}\p{N}&]+/gu, ' ').replace(/\s*&\s*/g, ' & ').replace(/\s+/g, ' ').trim()

export const referenceHeading = value => /^(?:\d+\s+)*(?:tai lieu tham khao|danh muc tai lieu tham khao|thu muc tai lieu tham khao|references?|reference list|list of references|bibliography|bibliographies|works cited|literature cited)$/i.test(normalizeName(value))

export function narrativeAuthor(prefix, years, authorIndex) {
  const before = prefix.trimEnd()
  const tail = before.slice(-220)
  // Try complete REF author labels at word boundaries, so surrounding prose is never consumed.
  const starts = [...tail.matchAll(/(?<![\p{L}\p{M}])(?:\p{Lu}|(?:de|da|dos|van|von|der|den|di|del)\b)/gu)]
  for (const match of starts) {
    const author = tail.slice(match.index)
    // Brackets belong to another citation ("[@Smith] and Jones (2020)"); a row must not swallow them.
    if (/[()[\]]/u.test(author)) continue
    if (years.some(year => authorIndex.has(`${normalizeName(author)}|${year.toLowerCase()}`))) return { author, start: before.length - tail.length + match.index }
  }
  // Unknown authors still need a source picker. Only recognize a bounded surname/author-pair suffix.
  const name = String.raw`(?:(?:de|da|dos|van|von|der|den|di|del)\s+)*[\p{Lu}][\p{L}\p{M}'’−.-]*`
  const found = before.match(new RegExp(String.raw`(${name}(?:\s+(?:and|&|và)\s+${name})?(?:\s+(?:et\s+al\.?|và\s+cộng\s+sự))?)$`, 'u'))
  return found ? { author: found[1], start: found.index } : null
}

const NAME_PARTICLES = new Set(['af', 'al', 'ap', 'abu', 'ben', 'bin', 'da', 'de', 'del', 'der', 'di', 'do', 'dos', 'du', 'el', 'ibn', 'la', 'le', 'st', 'ter', 'ten', 'van', 'von', 'zu', 'zum', 'zur'])
const PARTICLE_PATTERN = [...NAME_PARTICLES].join('|')
const looksLikeAuthor = value => new RegExp(`^(?:(?:${PARTICLE_PATTERN})\\s+)*\\p{Lu}[\\p{L}\\p{M}'’−.-]*`, 'u').test(value.trim())

function surnameAliases(value) {
  const raw = String(value || '').trim()
  const source = stripLatex(raw).trim()
  const aliases = new Set([familyName(raw)])
  if (/^\{[^{}]+\}$/u.test(raw)) return [...aliases].filter(Boolean)
  const comma = source.indexOf(',')
  if (comma >= 0) {
    const family = source.slice(0, comma).trim()
    const given = source.slice(comma + 1).trim().split(/\s+/u).filter(Boolean)
    const finalGiven = given.at(-1)?.replace(/[.,]+$/u, '').toLowerCase()
    if (NAME_PARTICLES.has(finalGiven)) aliases.add(`${given.at(-1)} ${family}`)
    // Some imported reference lists put initials before the comma: "S., Anitha".
    if (/^(?:\p{Lu}\.?\s*)+$/u.test(family) && given.length && !/^(?:\p{Lu}\.?\s*)+$/u.test(given.join(' '))) aliases.add(given.at(-1))
  } else {
    const words = source.split(/\s+/u).filter(Boolean)
    if (words.length > 1) {
      for (let index = 0; index < words.length - 1; index++) {
        if (NAME_PARTICLES.has(words[index].toLowerCase())) aliases.add(words.slice(index).join(' '))
      }
    }
  }
  return [...aliases].filter(Boolean)
}

export function parseAuthorYearParts(value) {
  const groups = []
  const segments = []
  let hasInternalLocator = false
  let suffixText = ''
  const parts = value.split(';').map(part => part.trim())
  for (const [index, original] of parts.entries()) {
    const groupStart = groups.length
    let partSuffix = ''
    let part = original
    const locator = part.match(/,\s*((?:p{1,2}\.|para\.|chap(?:ter)?\.?|sec(?:tion)?\.?)\s*[\p{L}\d.]+(?:\s*[-–—]\s*[\p{L}\d.]+)?)$/iu)
    if (locator) {
      partSuffix = ` (${locator[1]})`
      if (index !== parts.length - 1) hasInternalLocator = true
      else suffixText = partSuffix
      part = part.slice(0, locator.index).trim()
    }

    const multiYear = part.match(/^(.+?),\s*((?:(?:(?:18|19|20)\d{2}[a-z]?|n\.?\s*d\.?))(?:\s*,\s*(?:(?:18|19|20)\d{2}[a-z]?|n\.?\s*d\.?))*)$/iu)
    if (multiYear) {
      const author = multiYear[1].trim()
      const years = multiYear[2].match(/(?:(?:18|19|20)\d{2}[a-z]?|n\.?\s*d\.?)/giu) || []
      if (!looksLikeAuthor(author) || !years.length) return null
      groups.push(...years.map(year => ({ author, year: canonicalYear(year) })))
      segments.push({ indexes: Array.from({ length: years.length }, (_, offset) => groupStart + offset), suffixText: partSuffix })
      continue
    }

    const singleYear = part.match(/^([\p{Lu}][\p{L}\p{M}\s.,&'’−-]{0,180}?)(?:,\s*|\s+)((?:(?:18|19|20)\d{2}[a-z]?|n\.?\s*d\.?))$/u)
    if (!singleYear) return null
    groups.push({ author: singleYear[1].trim(), year: canonicalYear(singleYear[2]) })
    segments.push({ indexes: [groupStart], suffixText: partSuffix })
  }
  return groups.length ? { groups, suffixText, segments: hasInternalLocator ? segments : null } : null
}

export function parseNarrativeYears(value) {
  const match = value.match(/^\(\s*((?:(?:(?:18|19|20)\d{2}[a-z]?|n\.?\s*d\.?))(?:\s*,\s*(?:(?:18|19|20)\d{2}[a-z]?|n\.?\s*d\.?))*)\s*(?:,\s*((?:p{1,2}\.|para\.|chap(?:ter)?\.?|sec(?:tion)?\.?)\s*[\p{L}\d.]+(?:\s*[-–—]\s*[\p{L}\d.]+)?))?\s*\)$/iu)
  if (!match) return null
  return {
    years: (match[1].match(/(?:(?:18|19|20)\d{2}[a-z]?|n\.?\s*d\.?)/giu) || []).map(canonicalYear),
    suffixText: match[2] ? ` (${match[2]})` : '',
  }
}

export function authorForms(entry, expanded = false) {
  const authors = splitAuthors(entry.fields.author || entry.fields.editor || '')
  if (!authors.length) return []
  const families = authors.map(author => expanded ? surnameAliases(author) : [familyName(author)]).map(values => values.filter(Boolean))
  const forms = new Set([shortAuthors(entry)])
  if (authors.length >= 3) forms.add(`${families[0][0]} et al.`)
  if (authors.at(-1)?.toLowerCase() === 'others') forms.add(`${families[0][0]} et al.`)
  else if (authors.length <= 3) {
    const combinations = families.slice(0, 3).reduce((previous, choices) => previous.flatMap(prefix => choices.map(value => [...prefix, value])), [[]])
    for (const parts of combinations.slice(0, 27)) {
      forms.add(parts.join(' & '))
      if (parts.length >= 3) forms.add(`${parts.slice(0, -1).join(', ')} & ${parts.at(-1)}`)
    }
  }
  return [...forms].map(normalizeName).filter(Boolean)
}

export function differsByOneCharacter(left, right) {
  if (!left || !right || Math.abs(left.length - right.length) > 1) return false
  let a = 0, b = 0, edits = 0
  while (a < left.length && b < right.length) {
    if (left[a] === right[b]) { a++; b++; continue }
    if (++edits > 1) return false
    if (left.length > right.length) a++
    else if (right.length > left.length) b++
    else { a++; b++ }
  }
  return edits + (a < left.length || b < right.length ? 1 : 0) <= 1
}
