// Number citations and report missing, unused, invalid and duplicate references.
import { citationKeys, isAuthorYearStyle, isCitationKey } from './citation-style.js'
import { splitAuthors, familyName, shortAuthors, stripLatex } from './reference-display.js'

// ---------- Numbering ----------

export function citationOccurrences(doc) {
  const occurrences = []
  const walk = node => {
    if (!node) return
    if (node.type === 'citation') occurrences.push(citationKeys(node.attrs?.key))
    for (const child of node.content || []) walk(child)
  }
  walk(doc)
  return occurrences
}

const sortName = entry => `${splitAuthors(entry?.fields?.author || entry?.fields?.editor || '').map(name => `${familyName(name)} ${name}`).join(' ')} ${entry?.fields?.year || ''} ${stripLatex(entry?.fields?.title || '')}`.toLocaleLowerCase('vi')

const yearLabelCache = new WeakMap()
function citationYearLabels(keys, numbers, byKey, style) {
  const cached = yearLabelCache.get(numbers)
  const scope = [...new Set([...numbers.keys(), ...keys])].join('\u0000')
  if (cached?.byKey === byKey && cached.style === style && cached.scope === scope) return cached.labels
  const labels = new Map()
  const groups = new Map()
  for (const key of [...new Set([...numbers.keys(), ...keys])]) {
    const entry = byKey.get(key)
    if (!entry) continue
    const year = stripLatex(entry.fields.year || entry.fields.date || '').match(/^\d{4}[a-z]?/i)?.[0] || 'n.d.'
    labels.set(key, year)
    if (style !== 'apa' || !/^\d{4}$/.test(year)) continue
    const authors = splitAuthors(entry.fields.author || entry.fields.editor || '').join('|').toLocaleLowerCase('vi')
    const identity = `${authors || stripLatex(entry.fields.title || '')}|${year}`
    if (!groups.has(identity)) groups.set(identity, [])
    groups.get(identity).push(key)
  }
  for (const group of groups.values()) {
    if (group.length < 2) continue
    const title = key => stripLatex(byKey.get(key).fields.sorttitle || byKey.get(key).fields.title || '').replace(/^(?:a|an|the)\s+/i, '').toLocaleLowerCase('vi')
    group.sort((a, b) => title(a).localeCompare(title(b), 'vi') || a.localeCompare(b))
    group.forEach((key, index) => {
      let suffix = '', number = index
      do { suffix = String.fromCharCode(97 + number % 26) + suffix; number = Math.floor(number / 26) - 1 } while (number >= 0)
      labels.set(key, labels.get(key) + suffix)
    })
  }
  yearLabelCache.set(numbers, { byKey, style, scope, labels })
  return labels
}

// Map of key → number matching what BibTeX prints: first appearance for unsrt/IEEEtran, author order for plain.
export function citationNumbers(occurrences, entries, style) {
  const order = []
  const seen = new Set()
  for (const keys of occurrences) for (const key of keys) if (!seen.has(key)) { seen.add(key); order.push(key) }
  const byKey = new Map(entries.map(entry => [entry.key, entry]))
  const known = order.filter(key => byKey.has(key))
  if (style === 'plain') known.sort((a, b) => sortName(byKey.get(a)).localeCompare(sortName(byKey.get(b)), 'vi'))
  return new Map(known.map((key, index) => [key, index + 1]))
}

export function compressNumbers(numbers) {
  const sorted = [...new Set(numbers)].sort((a, b) => a - b)
  const parts = []
  for (let index = 0; index < sorted.length; index++) {
    let end = index
    while (end + 1 < sorted.length && sorted[end + 1] === sorted[end] + 1) end++
    if (end - index >= 2) parts.push(`${sorted[index]}–${sorted[end]}`)
    else for (let item = index; item <= end; item++) parts.push(String(sorted[item]))
    index = end
  }
  return parts.join(', ')
}

// Text shown in the editor for one citation node.
export function citationLabel(keys, numbers, byKey, style, mode = 'parenthetical') {
  if (!keys.length) return '[?]'
  const years = isAuthorYearStyle(style) ? citationYearLabels(keys, numbers, byKey, style) : null
  if (mode === 'narrative') {
    return keys.map(key => {
      const entry = byKey.get(key)
      const authors = shortAuthors(entry, 'and') || `${key}?`
      const label = isAuthorYearStyle(style) ? `(${years.get(key) || 'n.d.'})` : `[${numbers.get(key) || '?'}]`
      return `${authors} ${label}`
    }).join('; ')
  }
  if (isAuthorYearStyle(style)) {
    // APA orders works inside one citation alphabetically; Harvard keeps the written order.
    const ordered = style === 'apa' ? [...keys].sort((a, b) => sortName(byKey.get(a) || { fields: { author: a } }).localeCompare(sortName(byKey.get(b) || { fields: { author: b } }), 'vi')) : keys
    return `(${ordered.map(key => {
      const entry = byKey.get(key)
      if (!entry) return `${key}?`
      const year = years.get(key)
      return `${shortAuthors(entry, style === 'apa' ? '&' : 'and') || key}, ${year || 'n.d.'}`
    }).join('; ')})`
  }
  const known = keys.map(key => numbers.get(key)).filter(Boolean)
  const missing = keys.length - known.length
  return `[${[compressNumbers(known), ...Array(missing).fill('?')].filter(Boolean).join(', ')}]`
}

export function citationDiagnostics(doc, entries) {
  const occurrences = citationOccurrences(doc)
  const cited = new Set(occurrences.flat())
  const keys = new Set()
  const duplicates = new Set()
  const lowerKeys = new Set()
  for (const entry of entries) {
    if (lowerKeys.has(String(entry.key).toLowerCase())) duplicates.add(entry.key)
    lowerKeys.add(String(entry.key).toLowerCase())
    keys.add(entry.key)
  }
  return {
    missing: [...cited].filter(key => !keys.has(key)),
    unused: entries.filter(entry => !cited.has(entry.key)).map(entry => entry.key),
    duplicates: [...duplicates],
    invalidKeys: entries.filter(entry => !isCitationKey(entry.key)).map(entry => entry.key),
    citationCount: occurrences.length,
  }
}

