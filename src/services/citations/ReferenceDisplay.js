// Convert BibTeX names and text to readable labels and search strings.

// ---------- Display ----------

// Accent commands map to Unicode combining marks so `Nguy{\~{\^e}}n` reads as “Nguyễn”, like the PDF.
// `\d` (dot below) and `\h` (hook above, vietnam/vntex) are the Vietnamese tone marks.
const LATEX_ACCENTS = { "'": '\u0301', '`': '\u0300', '^': '\u0302', '"': '\u0308', '~': '\u0303', '=': '\u0304', '.': '\u0307', u: '\u0306', v: '\u030C', H: '\u030B', c: '\u0327', k: '\u0328', d: '\u0323', r: '\u030A', b: '\u0331', h: '\u0309' }
const LATEX_LETTERS = { i: 'ı', j: 'ȷ', o: 'ø', O: 'Ø', ss: 'ß', aa: 'å', AA: 'Å', ae: 'æ', AE: 'Æ', oe: 'œ', OE: 'Œ', l: 'ł', L: 'Ł', dj: 'đ', DJ: 'Đ' }
const LATEX_ACCENT_PATTERN = /\\(?:([`'^"~=.])|([uvHckdbrh])(?![A-Za-z]))\s*(?:\{\s*(\p{L}\p{M}*)\s*\}|(\p{L}\p{M}*))/gu

function replaceLatexAccents(value) {
  if (!value.includes('\\')) return value
  let text = value.replace(/\\(ss|aa|AA|ae|AE|oe|OE|dj|DJ|[ijoOlL])(?![A-Za-z])(?:\s*\{\})?\s*/g, (_, name) => LATEX_LETTERS[name])
  // Accented dotless i/j are plain i/j; nested accents (`\~{\^e}`) resolve inside out.
  for (let pass = 0; pass < 4; pass++) {
    const next = text.replace(LATEX_ACCENT_PATTERN, (_, symbol, letter, braced, bare) => `${(braced || bare).replace(/^ı/u, 'i').replace(/^ȷ/u, 'j')}${LATEX_ACCENTS[symbol || letter]}`)
    if (next === text) break
    text = next
  }
  return text.normalize('NFC')
}

export function stripLatex(value) {
  let text = replaceLatexAccents(String(value || ''))
  // Unwrap from the innermost group outwards so `\emph{Nguy{\~e}n}` loses the command name too.
  for (let pass = 0; pass < 8 && text.includes('{'); pass++) {
    const next = text.replace(/\\(?:textbf|textit|emph|textrm|textsc|mathrm|url|href)\s*\{([^{}]*)\}/g, '$1').replace(/(?<!\\[A-Za-z]*\s*)\{([^{}\\]*)\}/g, '$1')
    if (next === text) break
    text = next
  }
  return text
    .replace(/\\([&%$#_{}])/g, '$1')
    .replace(/[{}]/g, '')
    .replace(/~/g, ' ')
    .replace(/--/g, '–')
    .replace(/\s+/g, ' ')
    .trim()
}

export function splitAuthors(value) {
  const source = String(value || '').replace(/,?\s+(?:et\s+al\.?|và\s+cộng\s+sự)\s*$/iu, ' and others')
  const authors = []
  let start = 0
  let depth = 0
  for (let index = 0; index < source.length; index++) {
    if (source[index] === '{') { depth++; continue }
    if (source[index] === '}') { depth = Math.max(0, depth - 1); continue }
    if (depth !== 0) continue
    const separator = /^\s+and\s+/iu.exec(source.slice(index))
    if (!separator) continue
    authors.push(source.slice(start, index).trim())
    index += separator[0].length - 1
    start = index + 1
  }
  authors.push(source.slice(start).trim())
  return authors.filter(Boolean).map(name => /^\{[^{}]+\}$/u.test(name) ? name : stripLatex(name))
}

export const SURNAME_PARTICLES = new Set(['af', 'al', 'ap', 'abu', 'ben', 'bin', 'da', 'de', 'del', 'der', 'di', 'do', 'dos', 'du', 'el', 'ibn', 'la', 'le', 'st', 'ter', 'ten', 'van', 'von', 'zu', 'zum', 'zur'])

export function familyName(name) {
  const text = String(name || '').trim()
  const organization = text.match(/^\{([^{}]+)\}$/u)
  if (organization) return stripLatex(organization[1])
  if (text.includes(',')) return text.split(',')[0].trim()
  const parts = text.split(/\s+/)
  // BibTeX only treats lowercase words as the von part: “Van Thanh Nguyen” and “Hung Van Le” keep the last word.
  const particleIndex = parts.findIndex((part, index) => index < parts.length - 1 && SURNAME_PARTICLES.has(part))
  if (particleIndex >= 0) return parts.slice(particleIndex).join(' ')
  return parts.at(-1) || ''
}

export function shortAuthors(entry, conjunction = '&') {
  const authors = splitAuthors(entry?.fields?.author || entry?.fields?.editor || '')
  if (!authors.length) return ''
  if (authors.at(-1)?.toLowerCase() === 'others') return `${familyName(authors[0])} et al.`
  if (authors.length === 1) return familyName(authors[0])
  if (authors.length === 2) return `${familyName(authors[0])} ${conjunction} ${familyName(authors[1])}`
  return `${familyName(authors[0])} et al.`
}

export function describeEntry(entry) {
  const fields = entry?.fields || {}
  return {
    authors: shortAuthors(entry),
    year: stripLatex(fields.year || fields.date || '').slice(0, 4),
    title: stripLatex(fields.title || fields.booktitle || ''),
    venue: stripLatex(fields.journal || fields.booktitle || fields.publisher || fields.howpublished || ''),
    doi: stripLatex(fields.doi || ''),
    url: stripLatex(fields.url || ''),
  }
}

export function entrySearchText(entry) {
  const info = describeEntry(entry)
  return `${entry.key} ${stripLatex(entry.fields?.author || '')} ${info.year} ${info.title} ${info.venue} ${info.doi}`.toLocaleLowerCase('vi')
}

