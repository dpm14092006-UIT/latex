import { isCitationKey, stripLatex } from './Bibliography.js'
import {
  authorForms,
  differsByOneCharacter,
  narrativeAuthor,
  normalizeName,
  parseAuthorYearParts,
  parseNarrativeYears,
  referenceHeading,
} from './CitationTextMatching.js'

export const normalizeCitationSearch = value => stripLatex(value).normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/gi, 'd')
  .toLowerCase().replace(/[^\p{L}\p{N}&]+/gu, ' ').replace(/\s+/g, ' ').trim()
export function hasConflictingSuffixChoices(row, choices = []) {
  const previous = new Map()
  return row.groups.some((group, index) => {
    const match = group.label.match(/^(.+),\s*((?:18|19|20)\d{2})([a-z])$/i)
    if (!match || !choices[index]) return false
    const id = `${normalizeName(match[1])}|${match[2]}|${choices[index]}`
    const suffix = match[3].toLowerCase()
    const conflict = previous.has(id) && previous.get(id) !== suffix
    previous.set(id, suffix)
    return conflict
  })
}

export { sanitizeSourceMaps } from '../document/DocumentSettings.js'

export function parseSourceMapping(text, entries) {
  const counts = new Map()
  for (const entry of entries) counts.set(entry.key, (counts.get(entry.key) || 0) + 1)
  const known = new Set(entries.filter(entry => counts.get(entry.key) === 1).map(entry => entry.key))
  const numbers = {}
  for (const line of String(text).split(/\r?\n/).filter(line => line.trim())) {
    const match = line.trim().match(/^(?:\[(\d{1,4})\]|(\d{1,4})[.)]?)\s*(?:=|:)?\s+([A-Za-z0-9:._-]+)$/)
    if (!match || Number(match[1] || match[2]) < 1 || !isCitationKey(match[3]) || !known.has(match[3])) throw Error(`Ánh xạ không hợp lệ: ${line.slice(0, 100)}. Dùng [12] khóa_REF có trong BibTeX.`)
    const number = String(Number(match[1] || match[2]))
    numbers[number] = [...new Set([...(numbers[number] || []), match[3]])]
  }
  if (!Object.keys(numbers).length) throw Error('Hãy nhập ít nhất một ánh xạ số → khóa REF.')
  if (Object.keys(numbers).length > 5000) throw Error('Tối đa 5.000 số trong một danh mục gốc.')
  return numbers
}

function numericParts(text) {
  const result = []
  for (const part of text.slice(1, -1).split(/[,;]/)) {
    const range = part.trim().match(/^(\d{1,4})(?:\s*[-–—]\s*(\d{1,4}))?$/)
    if (!range) return null
    const from = Number(range[1]), to = Number(range[2] || range[1])
    if (from < 1 || to < from || to - from >= 50 || result.length + to - from + 1 > 50) return null
    for (let number = from; number <= to; number++) result.push(String(number))
  }
  return [...new Set(result)]
}

function textRuns(doc) {
  const runs = []
  let referenceLevel = null
  doc.descendants((node, pos, parent) => {
    if (node.type.name === 'heading' && parent === doc) {
      if (referenceHeading(node.textContent)) referenceLevel = node.attrs.level || 1
      else if (referenceLevel !== null && node.attrs.level <= referenceLevel) referenceLevel = null
    }
    if (referenceLevel !== null || node.type.name === 'codeBlock') return false
    if (!node.isTextblock) return true
    // Full reference entries can be pasted without a References heading.
    // Requiring initials + a publication year followed by a title avoids treating
    // ordinary narrative citations such as Smith (2025) as bibliography entries.
    if (/^\s*(?:\[\d+\]\s*|\d+[.)]\s*)?[\p{L}\p{M}'’ -]+,\s*(?:\p{Lu}\.\s*)+(?:[\s\S]{0,220})\((?:(?:18|19|20)\d{2}[a-z]?|n\.?\s*d\.?)\)\.\s+\S/iu.test(node.textContent) && /https?:\/\/|\b10\.\d{4,9}\/|\d+\s*\(\d+\)\s*,\s*\d+[-–]/iu.test(node.textContent)) return false
    let current = null
    node.forEach((child, offset) => {
      if (child.type.name === 'hardBreak' && current) { current.text += ' '; return }
      if (!child.isText || child.marks.some(mark => ['code', 'link'].includes(mark.type.name))) { current = null; return }
      if (current) current.text += child.text
      else { current = { text: child.text, from: pos + 1 + offset }; runs.push(current) }
    })
    return false
  })
  return runs
}

export function scanUnlinkedCitations(doc, entries, sourceMap = null) {
  const counts = new Map()
  for (const entry of entries) counts.set(entry.key, (counts.get(entry.key) || 0) + 1)
  const usable = entries.filter(entry => isCitationKey(entry.key) && counts.get(entry.key) === 1)
  const byKey = new Map(usable.map(entry => [entry.key, entry]))
  const authorIndex = new Map()
  const authorRecords = []
  for (const entry of usable) {
    const year = stripLatex(entry.fields.year || entry.fields.date || '').match(/^\d{4}[a-z]?/i)?.[0]?.toLowerCase() || (!entry.fields.year && !entry.fields.date ? 'n.d.' : '')
    if (!year) continue
    const exactForms = authorForms(entry)
    const expandedForms = authorForms(entry, true)
    if (!exactForms.length) continue
    authorRecords.push({ key: entry.key, year, exactForms, expandedForms })
    for (const name of exactForms) {
      const id = `${name}|${year}`
      authorIndex.set(id, [...new Set([...(authorIndex.get(id) || []), entry.key])])
    }
  }
  const suggestionsFor = (author, year) => {
    const query = normalizeName(author)
    const suggestions = []
    for (const record of authorRecords) {
      if (!byKey.has(record.key)) continue
      const exactAuthor = record.exactForms.includes(query)
      const baseYear = year.replace(/[a-z]$/i, '')
      const expandedAuthor = record.expandedForms.includes(query)
      const fuzzyAuthor = record.expandedForms.some(form => differsByOneCharacter(query, form))
      let reason, rank
      if (exactAuthor && record.year === baseYear && baseYear !== year) {
        reason = `Tác giả và năm ${baseYear} khớp; hậu tố ${year.slice(-1)} phân biệt các bài trong danh mục gốc, chưa xác định được bài nào. Kiểm tra tiêu đề/DOI và chọn đúng REF.`
        rank = 120
      } else if (exactAuthor && record.year !== year) {
        reason = `Tác giả khớp, nhưng REF ghi năm ${record.year} thay vì ${year}. Hãy xác nhận năm trước khi liên kết.`
        rank = 100
      } else if (!exactAuthor && expandedAuthor && record.year === year) {
        reason = `Khớp gần tên họ hoặc thứ tự tên; năm ${year} trùng. Hãy xác nhận REF trước khi liên kết.`
        rank = 90
      } else if (!exactAuthor && expandedAuthor) {
        reason = `Tên tác giả gần khớp, nhưng REF ghi năm ${record.year} thay vì ${year}. Hãy xác nhận cả tên và năm.`
        rank = 70
      } else if (fuzzyAuthor && record.year === year) {
        reason = `Tên tác giả gần giống và năm ${year} trùng. Hãy xác nhận REF trước khi liên kết.`
        rank = 60
      }
      if (reason) suggestions.push({ key: record.key, reason, rank })
    }
    return [...new Map(suggestions.sort((a, b) => b.rank - a.rank).map(item => [item.key, item])).values()].slice(0, 8)
  }
  const groupFor = (label, keys, suggestions = []) => ({
    label,
    candidates: [...new Set(keys.filter(key => byKey.has(key)))],
    suggestions: suggestions.filter(item => byKey.has(item.key)),
    missing: [...new Set(keys.filter(key => !byKey.has(key)))],
  })
  const authorYearGroup = (label, author, year) => {
    const candidates = authorIndex.get(`${normalizeName(author)}|${year.toLowerCase()}`) || []
    const suggestions = candidates.length ? [] : suggestionsFor(author, year)
    return groupFor(label, candidates, suggestions)
  }
  const rows = []
  let truncated = false
  for (const run of textRuns(doc)) {
    const pattern = /\[@[^\]\n]{1,300}\]|\[\s*\d[\d\s,;–—-]{0,300}\]|\([^()\n]{1,300}\)/gu
    for (const match of run.text.matchAll(pattern)) {
      let text = match[0], start = match.index
        let kind, groups, reason, segments = null, mode = 'parenthetical', suffixText = ''
      if (text.startsWith('[@')) {
        kind = 'key'
        const keys = text.slice(1, -1).split(/[,;]\s*/).map(value => value.trim().replace(/^@/, ''))
        if (!keys.length || keys.length > 50 || keys.some(key => !isCitationKey(key))) continue
        groups = keys.map(key => groupFor(key, [key]))
        reason = 'Đối chiếu khóa REF chính xác.'
      } else if (text.startsWith('[')) {
        kind = 'number'
        const numbers = numericParts(text)
        if (!numbers) continue
        groups = numbers.map(number => groupFor(`[${number}]`, [...new Set(sourceMap?.numbers?.[number] || [])]))
        reason = sourceMap ? `Số gốc từ ${sourceMap.label}.` : 'Chưa chọn danh mục số gốc; không suy diễn từ số hiện tại.'
        if (groups.every(group => group.candidates.length === 1 && !group.missing.length)) {
          const shared = groups.map(group => authorForms(byKey.get(group.candidates[0]))).reduce((left, right) => left.filter(name => right.includes(name)))
          const labels = new Map(shared.map(name => [`${name}|mapped`, true]))
          const author = narrativeAuthor(run.text.slice(0, match.index), ['mapped'], labels)
          if (author && labels.has(`${normalizeName(author.author)}|mapped`)) {
            mode = 'narrative'
            start = author.start
            text = run.text.slice(start, match.index + match[0].length)
          }
        }
      } else {
        const parsed = parseAuthorYearParts(text.slice(1, -1))
        if (parsed && parsed.groups.length <= 50) {
          kind = 'author-year'
          groups = parsed.groups.map(item => authorYearGroup(`${item.author}, ${item.year}`, item.author, item.year))
          suffixText = parsed.suffixText
          segments = parsed.segments
          reason = groups.some(group => group.candidates.length > 1)
            ? 'Có nhiều REF cùng tác giả và năm. Hãy chọn đúng nguồn cho từng phần trước khi duyệt.'
            : groups.some(group => group.suggestions.length)
              ? 'Có REF gợi ý theo tác giả hoặc tên gần khớp. Kiểm tra từng REF và năm trước khi duyệt.'
            : groups.some(group => !group.candidates.length && !group.missing.length)
              ? 'Không tìm thấy đủ tác giả và năm trong BibTeX hiện tại. Kiểm tra danh mục hoặc chọn REF thủ công.'
              : 'Khớp đầy đủ tác giả và năm với REF; kiểm tra đề xuất trước khi duyệt.'
        } else if (parseNarrativeYears(text)) {
          const parsedNarrative = parseNarrativeYears(text)
          const author = narrativeAuthor(run.text.slice(0, match.index), parsedNarrative.years, authorIndex)
          if (!author) continue
          kind = 'narrative'
          mode = 'narrative'
          start = author.start
          text = run.text.slice(start, match.index + match[0].length)
          groups = parsedNarrative.years.map(year => authorYearGroup(`${author.author}, ${year}`, author.author, year))
          suffixText = parsedNarrative.suffixText
          reason = groups.some(group => group.suggestions.length)
            ? 'Trích dẫn tường thuật có REF gợi ý; hãy xác nhận tác giả và năm trước khi liên kết.'
            : groups.some(group => !group.candidates.length)
              ? 'Trích dẫn tường thuật chưa khớp REF; kiểm tra BibTeX hoặc chọn nguồn thủ công.'
              : 'Trích dẫn tường thuật khớp tác giả và năm; kiểm tra đề xuất trước khi duyệt.'
        } else continue
      }
      const resolved = groups.every(group => group.candidates.length === 1 && !group.missing.length)
      const keys = resolved ? [...new Set(groups.flatMap(group => group.candidates))] : []
      const signature = `${kind}|${groups.map(group => normalizeName(group.label)).join(';')}`
      rows.push({ id: `${run.from + start}`, from: run.from + start, to: run.from + start + text.length,
        text, kind, mode, signature, groups, keys, reason, resolved, suffixText, segments, context: run.text.slice(Math.max(0, start - 65), Math.min(run.text.length, start + text.length + 65)) })
      if (rows.length >= 2000) { truncated = true; break }
    }
    if (truncated) break
  }
  return { doc, rows, truncated, referenceSignature: JSON.stringify(entries.map(({ key, type, fields }) => ({ key, type, fields }))) }
}
