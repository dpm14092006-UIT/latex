// Parse BibTeX while retaining source ranges for safe entry edits.

// ---------- BibTeX parsing ----------

function readBalanced(text, start, open, close) {
  let depth = 0
  let braces = 0
  let quoted = false
  for (let index = start; index < text.length; index++) {
    const character = text[index]
    if (character === '\\') { index++; continue }
    if (open === '(') {
      if (character === '{') braces++
      else if (character === '}') braces--
      if (character === '"' && braces === 0) quoted = !quoted
      if (braces || quoted) continue
    }
    if (character === open) depth++
    else if (character === close && --depth === 0) return index
  }
  return -1
}

function parseFields(body, macros = new Map()) {
  const fields = {}
  let index = 0
  while (index < body.length) {
    const match = /\s*,?\s*(?:%[^\r\n]*(?:\r?\n|$)\s*)*([A-Za-z][\w:-]*)\s*=\s*/y
    match.lastIndex = index
    const found = match.exec(body)
    if (!found) break
    const name = found[1].toLowerCase()
    index = match.lastIndex
    let value
    const parts = []
    while (index < body.length) {
      const character = body[index]
      if (character === '{') {
        const end = readBalanced(body, index, '{', '}')
        if (end < 0) { index = body.length; break }
        parts.push(body.slice(index + 1, end))
        index = end + 1
      } else if (character === '"') {
        let end = index + 1
        let depth = 0
        while (end < body.length && !(body[end] === '"' && depth === 0)) { if (body[end] === '\\') { end += 2; continue } if (body[end] === '{') depth++; else if (body[end] === '}') depth--; end++ }
        parts.push(body.slice(index + 1, end))
        index = end + 1
      } else {
        const bare = /[^\s,#]+/y
        bare.lastIndex = index
        const word = bare.exec(body)
        if (!word) break
        parts.push(macros.get(word[0].toLowerCase()) ?? word[0])
        index = bare.lastIndex
      }
      const joiner = /\s*#\s*/y
      joiner.lastIndex = index
      if (!joiner.exec(body)) break
      index = joiner.lastIndex
    }
    value = parts.join('')
    fields[name] = value.replace(/\s+/g, ' ').trim()
    const comma = body.indexOf(',', index)
    if (comma < 0) break
    index = comma + 1
  }
  return fields
}

// Returns entries in file order with their source span so single entries can be removed without touching the rest.
export function parseBibtex(text) {
  const source = String(text || '')
  const entries = []
  const macros = new Map(['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'].map(value => [value.slice(0, 3).toLowerCase(), value]))
  const entryStart = /@\s*([A-Za-z]+)\s*([{(])/g
  let match
  while ((match = entryStart.exec(source))) {
    const type = match[1].toLowerCase()
    const lineStart = source.lastIndexOf('\n', match.index) + 1
    if (/(?<!\\)%/.test(source.slice(lineStart, match.index))) continue
    const open = match[2]
    const end = readBalanced(source, match.index + match[0].length - 1, open, open === '{' ? '}' : ')')
    if (end < 0) break
    entryStart.lastIndex = end + 1
    const body = source.slice(match.index + match[0].length, end)
    if (type === 'string') { for (const [name, value] of Object.entries(parseFields(body, macros))) macros.set(name, value); continue }
    if (['comment', 'preamble'].includes(type)) continue
    const comma = body.indexOf(',')
    const key = (comma < 0 ? body : body.slice(0, comma)).trim()
    entries.push({ key, type, fields: {}, start: match.index, end: end + 1, body: comma < 0 ? '' : body.slice(comma + 1) })
  }
  return entries.map(({ body, ...entry }) => ({ ...entry, fields: parseFields(body, macros) }))
}

