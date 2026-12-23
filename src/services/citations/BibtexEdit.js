// Create, normalize and prepare BibTeX entries for editing and compilation.
import { parseBibtex } from './BibtexParser.js'
import { isAuthorYearStyle, isCitationKey } from './CitationStyle.js'
import { familyName, splitAuthors, stripLatex } from './ReferenceDisplay.js'

// ---------- Editing the BibTeX text ----------

export function removeBibtexEntry(text, key) {
  const entry = parseBibtex(text).find(item => item.key === key)
  if (!entry) return text
  return (text.slice(0, entry.start).replace(/\s*$/, '') + '\n\n' + text.slice(entry.end).replace(/^\s*/, '')).trim() + '\n'
}

const ascii = value => String(value || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D')

export function makeCitationKey(fields, existing = new Set()) {
  const author = ascii(familyName(splitAuthors(fields.author || fields.editor || '')[0] || '')).replace(/[^A-Za-z0-9]/g, '').toLowerCase()
  const word = ascii(stripLatex(fields.title || '')).toLowerCase().split(/[^a-z0-9]+/).find(item => item.length > 3 && !['with', 'from', 'that', 'this', 'using', 'toward', 'towards'].includes(item)) || ''
  const base = `${author || 'ref'}${String(fields.year || '').match(/\d{4}/)?.[0] || ''}${word}`.slice(0, 60) || 'ref'
  let key = base
  const lowerExisting = new Set([...existing].map(item => String(item).toLowerCase()))
  for (let suffix = 0; lowerExisting.has(key.toLowerCase()); suffix++) key = `${base}${String.fromCharCode(97 + (suffix % 26))}${suffix >= 26 ? Math.floor(suffix / 26) : ''}`
  return key
}

// Preserve protected capitalization and corporate authors; these braces are BibTeX semantics.
// Text pasted from reference lists/RIS can still carry a stray brace or a trailing backslash, which would
// swallow every following entry of the .bib file; such values lose their braces instead.
function bibValue(value) {
  let text = String(value).replace(/\r?\n/g, ' ').trim().replace(/(?<!\\)((?:\\\\)*)\\$/u, '$1')
  let depth = 0
  for (let index = 0; index < text.length && depth >= 0; index++) {
    if (text[index] === '\\') index++
    else if (text[index] === '{') depth++
    else if (text[index] === '}') depth--
  }
  if (depth !== 0) text = text.replace(/(?<!\\)[{}]/g, '')
  return text
}

export function formatBibtexEntry({ type = 'misc', key, fields }) {
  const order = ['author', 'title', 'journal', 'booktitle', 'publisher', 'volume', 'number', 'pages', 'year', 'doi', 'url', 'note']
  const names = [...order.filter(name => fields[name]), ...Object.keys(fields).filter(name => !order.includes(name) && fields[name])]
  return `@${type}{${key},\n${names.map(name => `  ${name} = {${bibValue(fields[name])}}`).join(',\n')}\n}`
}

// Rewrites entry keys that clash with the existing file or are not usable in \cite and returns the new text.
export function normalizeIncomingBibtex(text, existingKeys = new Set()) {
  const taken = new Set([...existingKeys].map(key => String(key).toLowerCase()))
  const added = []
  const skipped = []
  const chunks = []
  for (const entry of parseBibtex(text)) {
    const doi = String(entry.fields.doi || '').toLowerCase()
    let key = entry.key
    if (!isCitationKey(key) || taken.has(key.toLowerCase())) key = makeCitationKey(entry.fields, taken)
    taken.add(key.toLowerCase())
    chunks.push(formatBibtexEntry({ ...entry, key }))
    added.push({ key, doi })
  }
  if (!chunks.length && String(text).trim()) skipped.push(String(text).trim())
  return { text: chunks.join('\n\n'), added, skipped }
}

export function appendBibtex(existing, addition) {
  const base = String(existing || '').trim()
  const extra = String(addition || '').trim()
  if (!extra) return existing
  return `${base ? `${base}\n\n` : ''}${extra}\n`
}


// ---------- Compile helpers ----------

// Styles that ignore doi/url fields still get a clickable link through `note`.
function protectBibtexText(text) {
  let source = String(text || '')
  const usesStrings = /@\s*string\s*[{(]/i.test(source)
  for (const entry of parseBibtex(source).reverse()) {
    const fields = Object.fromEntries(Object.entries(entry.fields).map(([name, value]) => {
      if (['doi', 'url'].includes(name)) return [name, value]
      // URLs and inline math (`{$k$-means}`, `$O(n \log n)$`) are LaTeX semantics, not text to escape.
      const urls = []
      let protectedValue = value.replace(/https?:\/\/[^\s{}]+|(?<!\\)\$(?!\$)(?:[^$\\\n]|\\.)+(?<!\\)\$/gi, url => { urls.push(url); return '\u0000URL' + (urls.length - 1) + '\u0000' })
        .replace(/(?<!\\)[#$%&_]/g, character => '\\' + character)
      urls.forEach((url, index) => { protectedValue = protectedValue.replaceAll('\u0000URL' + index + '\u0000', url) })
      return [name, protectedValue]
    }))
    if (JSON.stringify(fields) === JSON.stringify(entry.fields) && !usesStrings && !source.slice(entry.start, entry.end).includes('#')) continue
    source = source.slice(0, entry.start) + formatBibtexEntry({ ...entry, fields }) + source.slice(entry.end)
  }
  return source
}

export function bibtexForCompile(text, style) {
  const safeText = protectBibtexText(text)
  if (isAuthorYearStyle(style)) return safeText
  const entries = parseBibtex(safeText)
  if (!entries.length) return safeText
  const output = []
  let last = 0
  for (const entry of entries) {
    const link = entry.fields.doi ? `https://doi.org/${stripLatex(entry.fields.doi).replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '')}` : stripLatex(entry.fields.url || '')
    const chunk = safeText.slice(last, entry.end)
    last = entry.end
    if (!link || !/^https?:\/\/[^\s{}\\%#]+$/.test(link)) { output.push(chunk); continue }
    // IEEEtran prints `url` but ignores `doi`; unsrt/plain print neither, only `note`.
    const field = style === 'ieee' ? (entry.fields.url ? '' : `url = {${link}}`) : (entry.fields.note ? '' : `note = {\\url{${link}}}`)
    if (!field) { output.push(chunk); continue }
    // The entry ends with its closing delimiter; the field goes right before it.
    const before = chunk.slice(0, -1).replace(/,?\s*$/, '')
    output.push(`${before},\n  ${field}\n${chunk.slice(-1)}`)
  }
  return output.join('') + safeText.slice(last)
}
