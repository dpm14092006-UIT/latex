// Parse RIS and formatted reference-list text into structured records.

// ---------- Importing plain reference lists ----------

const risTypes = {
  JOUR: 'article', JFULL: 'article', EBOOK: 'book', BOOK: 'book', CHAP: 'incollection',
  CONF: 'inproceedings', CPAPER: 'inproceedings', THES: 'phdthesis', RPRT: 'techreport',
  UNPB: 'unpublished', GEN: 'misc', ELEC: 'misc', MAP: 'misc', DATA: 'misc', ADVS: 'misc',
}

// Reads standard RIS records, including repeated author tags and continuation lines.
export function parseRis(text) {
  const records = []
  let current = null
  let previousTag = ''
  const finish = () => {
    if (!current) return
    const value = (...tags) => tags.flatMap(tag => current.tags.get(tag) || []).find(item => item.trim())?.trim() || ''
    const values = (...tags) => [...new Set(tags.flatMap(tag => current.tags.get(tag) || []).map(item => item.trim()).filter(Boolean))]
    const fields = {}
    const authors = values('AU', 'A1')
    const editors = values('ED', 'A2')
    if (authors.length) fields.author = authors.join(' and ')
    if (editors.length) fields.editor = editors.join(' and ')
    const title = value('TI', 'T1')
    if (title) fields.title = title
    const risType = current.type.toUpperCase()
    const venue = value('JO', 'JF', 'JA')
    const booktitle = value('BT', 'T2', 'CT', 'CP')
    if (risType === 'JOUR' || risType === 'JFULL') {
      if (venue || booktitle) fields.journal = venue || booktitle
    } else if (['CONF', 'CPAPER', 'CHAP'].includes(risType)) {
      if (booktitle || venue) fields.booktitle = booktitle || venue
    } else if (venue) fields.journal = venue
    const publisher = value('PB')
    if (publisher) fields.publisher = publisher
    const volume = value('VL')
    if (volume) fields.volume = volume
    const number = value('IS')
    if (number) fields.number = number
    const startPage = value('SP')
    const endPage = value('EP')
    const pages = startPage && endPage ? `${startPage}--${endPage}` : startPage || endPage || value('PG')
    if (pages) fields.pages = pages
    const year = value('PY', 'Y1').match(/\b(?:19|20)\d{2}\b/)?.[0]
    if (year) fields.year = year
    const doi = value('DO').replace(/^doi:\s*/i, '').replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '')
    if (doi) fields.doi = doi
    const url = value('UR')
    if (url) fields.url = url
    const note = value('N1')
    if (note) fields.note = note
    const keywords = values('KW')
    if (keywords.length) fields.keywords = keywords.join(', ')
    const abstract = value('AB')
    if (abstract) fields.abstract = abstract
    records.push({ type: risTypes[risType] || 'misc', fields })
    current = null
    previousTag = ''
  }

  for (const raw of String(text || '').replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const match = raw.match(/^([A-Z0-9]{2})\s{2}-\s?(.*)$/i)
    if (!match) {
      if (current && previousTag && raw.trim()) {
        const list = current.tags.get(previousTag)
        list[list.length - 1] = `${list.at(-1)} ${raw.trim()}`
      }
      continue
    }
    const tag = match[1].toUpperCase()
    const content = match[2].trim()
    if (tag === 'TY') {
      finish()
      current = { type: content, tags: new Map() }
      previousTag = ''
    } else if (tag === 'ER') {
      finish()
    } else if (current) {
      if (!current.tags.has(tag)) current.tags.set(tag, [])
      current.tags.get(tag).push(content)
      previousTag = tag
    }
  }
  finish()
  return records
}

export const DOI_PATTERN = /\b(10\.\d{4,9}\/[^\s"<>{}]+[^\s"<>{}.,;)\]])/i
export function extractDoi(value) { return String(value || '').match(DOI_PATTERN)?.[1] || '' }

function referenceAuthors(value) {
  return value.replace(/,?\s*&\s*/g, ', ').split(/\.,\s*/).map(name => {
    const clean = name.trim().replace(/[,.]+$/, '')
    return /,\s*(?:\p{Lu}\.?\s*)+$/u.test(clean) ? clean + '.' : clean
  }).filter(Boolean).join(' and ')
}

function parseBookReference(rest, fields) {
  const start = rest.trim().match(/^in(?:\s*:\s*|\s+)/i)
  if (!start) return false
  let source = rest.trim().slice(start[0].length)
  const editors = source.match(/^(.+?)\s*\((?:eds?\.?|editors?)\)\s*[,.:]?\s*/i)
  if (editors) {
    fields.editor = referenceAuthors(editors[1])
    source = source.slice(editors[0].length)
  }
  const locator = source.match(/\((?:[^)]*?\bvol\.?\s*(\d+)[,;]?\s*)?(?:pp?\.\s*)?(\d+\s*[-–—]+\s*\d+)\)/i)
  if (locator) {
    if (locator[1]) fields.volume = locator[1]
    fields.pages = locator[2].replace(/\s*[-–—]+\s*/, '--')
    source = source.replace(locator[0], '')
  }
  const titleEnd = source.search(/\.\s+(?=[\p{Lu}\d])/u)
  fields.booktitle = (titleEnd < 0 ? source : source.slice(0, titleEnd)).replace(/[\s,.]+$/, '')
  const metadata = titleEnd < 0 ? '' : source.slice(titleEnd + 1).trim()
  const series = metadata.match(/(Lecture Notes in [^.,]+)(?:[,.]\s*(?:vol\.?|volume)\s*(\d+))?/i)
  if (series) {
    fields.series = series[1].trim()
    if (series[2]) fields.volume = series[2]
  }
  const volume = metadata.match(/\b(?:vol\.?|volume)\s*(\d+)/i)
  if (volume) fields.volume = volume[1]
  const pages = rest.match(/\bpp?\.\s*(\d+\s*[-–—]+\s*\d+|\d+)/i)
  if (pages) fields.pages = pages[1].replace(/\s*[-–—]+\s*/, '--')
  const tail = metadata.replace(/\bpp?\.\s*\d+(?:\s*[-–—]+\s*\d+)?[,.]?/gi, '').trim().replace(/[\s.]+$/, '')
  const publication = tail.split(/\.\s+/).at(-1)?.trim()
  if (publication && !/^(?:\d+|(?:vol\.?|volume|ECCV|CVPR|ICCV|LNCS)\b|Lecture Notes)/i.test(publication)) {
    const parts = publication.split(/,\s*/)
    fields.publisher = parts[0]
    if (parts.length === 2) fields.address = parts[1]
  }
  return Boolean(fields.booktitle)
}

// Best-effort parse of one formatted reference ("A. Nguyen and B. Tran, “Title,” Journal, vol. 3, pp. 1–9, 2024.").
export function parseReferenceLine(line) {
  const text = String(line || '').replace(/\[([^\]]*)\]\(\s*<?(https?:\/\/[^\s>)]+)\s*>?\s*\)/g, '$2')
    .replace(/(?:&#x20;|&#160;|&nbsp;)/gi, ' ').replace(/^\s*(?:\[\d+\]|\d+[.)])\s*/, '').replace(/\s+/g, ' ').trim()
  if (!text) return null
  const fields = {}
  const doi = extractDoi(text)
  if (doi) fields.doi = doi
  const url = text.match(/https?:\/\/[^\s,;]+[^\s,;.]/)?.[0]
  if (url && !url.includes('doi.org/')) fields.url = url
  const year = [...text.matchAll(/\b(19|20)\d{2}\b/g)].at(-1)?.[0]
  if (year) fields.year = year
  let rest
  const quoted = text.match(/[“"]([^”"]{3,}?)[,.]?[”"]/)
  if (quoted) {
    fields.title = quoted[1].trim()
    const authorPart = text.slice(0, quoted.index).replace(/[,.\s]+$/, '')
    if (authorPart) fields.author = authorPart.replace(/,?\s+(?:and|&|và)\s+/g, ', ').split(/\s*,\s*/).filter(Boolean).join(' and ')
    rest = text.slice(quoted.index + quoted[0].length)
  } else {
    // APA-like: Authors (2024). Title. Venue.
    // APA dates may carry a month/day ("2024, March 5") or be "n.d.".
    const apa = text.match(/^(.+?)\s*\((\d{4}[a-z]?|n\.\s?d\.)(?:,\s*[^()]{1,40})?\)\.?\s*(.+?)\.\s+(.*)$/)
    if (apa) {
      fields.author = referenceAuthors(apa[1])
      if (/^\d/.test(apa[2])) fields.year = apa[2]
      else delete fields.year
      fields.title = apa[3]
      rest = apa[4]
    } else {
      const sentences = text.split(/\.\s+/)
      if (sentences.length >= 2) { fields.author = sentences[0]; fields.title = sentences[1] } else fields.title = text
      rest = sentences.slice(2).join('. ')
    }
  }
  // DOI/URL wrappers are links, not publication metadata. Keep the publication
  // year parsed above; years inside conference names must not overwrite it.
  rest = rest.replace(/(?:doi\s*:\s*)?https?:\/\/\S+/gi, '').replace(/\b(?:doi\s*:\s*)?10\.\d{4,9}\/\S+/gi, '')
    .replace(/\(\s*\)|\[\s*\]|<\s*>/g, '').replace(/[<>[\]\s]+$/g, '').trim()
  if (parseBookReference(rest, fields)) {
    const conference = /\b(?:proc\.?|proceedings|conference|symposium|workshops?|ECCV|CVPR|ICCV|ACM|IEEE)\b|hội nghị/i.test(fields.booktitle)
    return { type: conference ? 'inproceedings' : 'incollection', fields }
  }
  // APA-style locator: "Venue, 4(2), 10-20."
  const apaLocator = rest.match(/,\s*(\d+)\s*(?:\((\d+)\))?\s*,\s*(\d+\s*[-–]+\s*\d+|\d+)/)
  if (apaLocator) {
    fields.volume = apaLocator[1]
    if (apaLocator[2]) fields.number = apaLocator[2]
    fields.pages = apaLocator[3].replace(/\s*[-–]+\s*/, '--')
  }
  const venue = rest.replace(/^[\s,.]+/, '').split(/,\s*(?:vol\.|no\.|pp\.|tập|số|tr\.|\d+\s*(?:\(\d+\))?\s*,)/i)[0].replace(/,?\s*\b(?:19|20)\d{2}\s*\.?$/, '').replace(/[\s,.]+$/, '')
  if (venue && venue.length < 200 && !/^https?:/.test(venue)) fields[/proc\.|conference|hội nghị|symposium|workshop/i.test(venue) ? 'booktitle' : 'journal'] = venue.replace(/^in\s+/i, '')
  const volume = rest.match(/\bvol\.\s*(\d+)/i)?.[1]
  if (volume) fields.volume = volume
  const number = rest.match(/\bno\.\s*(\d+)/i)?.[1]
  if (number) fields.number = number
  const pages = rest.match(/\bpp?\.\s*([\d]+\s*[-–]+\s*[\d]+|\d+)/i)?.[1]
  if (pages) fields.pages = pages.replace(/\s*[-–]+\s*/, '--')
  const type = fields.booktitle ? 'inproceedings' : fields.journal ? 'article' : 'misc'
  return { type, fields }
}

// Splits pasted text into BibTeX blocks, bare DOIs and formatted reference lines.
export function classifyReferenceInput(text) {
  const source = String(text || '')
  if (/@\s*[A-Za-z]+\s*[{(]/.test(source)) return { bibtex: source, dois: [], lines: [], ris: [] }
  const ris = parseRis(source)
  if (ris.length) return { bibtex: '', dois: [], lines: [], ris }
  const lines = []
  let current = ''
  const numbered = /^\s*(?:\[\d+\]|\d+[.)])\s/m.test(source)
  const isDoiLine = line => /^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)?10\.\d{4,9}\/\S+$/i.test(line)
  // Numbered lists may wrap an entry over several lines; otherwise every line is one reference.
  for (const raw of source.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line) { if (current) { lines.push(current); current = '' } continue }
    const starts = !numbered || isDoiLine(line) || /^(?:\[\d+\]|\d+[.)])\s/.test(line)
    if (starts && current) { lines.push(current); current = line } else current = current ? `${current} ${line}` : line
  }
  if (current) lines.push(current)
  const dois = []
  const rest = []
  for (const line of lines) {
    const bare = line.replace(/^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)/i, '')
    if (/^10\.\d{4,9}\/\S+$/.test(bare)) dois.push(bare)
    else rest.push(line)
  }
  return { bibtex: '', dois, lines: rest, ris: [] }
}

