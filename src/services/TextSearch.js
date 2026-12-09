// Find-in-document over whole text blocks, so a query may cross bold/italic
// boundaries, and in NFC lowercase, so Vietnamese typed with combining marks
// (NFD, common when text is pasted from macOS or PDFs) matches as well.
const OBJECT = '￼'

function searchKey(text) {
  return text.normalize('NFC').toLocaleLowerCase()
}

// Loose key for picking an item by name (documents, commands): case and
// Vietnamese diacritics are ignored, so "tai lieu" finds "Tài liệu".
export function foldSearchText(value) {
  return String(value ?? '').normalize('NFD').replace(/\p{M}+/gu, '').replace(/đ/giu, 'd').toLocaleLowerCase('vi').trim()
}

export function matchesSearchQuery(text, query) {
  const needle = foldSearchText(query)
  return !needle || foldSearchText(text).includes(needle)
}

export function findTextMatches(doc, query) {
  const needle = searchKey(String(query || ''))
  if (!needle) return []
  const matches = []
  doc.descendants((node, position) => {
    if (!node.isTextblock) return true
    // key: searchable string; starts/ends: document range of each key character.
    let key = ''
    const starts = [], ends = []
    node.forEach((child, offset) => {
      const base = position + 1 + offset
      if (!child.isText) {
        key += OBJECT; starts.push(base); ends.push(base + child.nodeSize)
        return
      }
      // A base letter with its combining marks normalises as one unit.
      for (const cluster of child.text.matchAll(/\P{M}\p{M}*|\p{M}+/gu)) {
        const from = base + cluster.index, to = from + cluster[0].length
        for (const character of searchKey(cluster[0])) { key += character; starts.push(from); ends.push(to) }
      }
    })
    for (let index = key.indexOf(needle); index !== -1; index = key.indexOf(needle, index + needle.length)) {
      matches.push({ from: starts[index], to: ends[index + needle.length - 1] })
    }
    return false
  })
  return matches
}
