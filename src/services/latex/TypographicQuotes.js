// The PDF font turns every straight " or ' into a closing mark, so "từ" printed
// as ”từ”. The side is chosen here from the character in front of the mark.
const opening = /[\s([{<«“‘—–/-]/u
const singlePair = /(^|[\s([{«“—–/-])'(?=[^\s'][^']*'(?![\p{L}\p{N}]))/gu

export function curlyQuotes(value, before = '') {
  const text = String(value ?? '')
  if (!/["']/u.test(text)) return text
  return text.replace(/"/gu, (mark, at) => {
    const previous = at ? text[at - 1] : before
    return !previous || opening.test(previous) ? '“' : '”'
  }).replace(singlePair, '$1‘')
}

const isCode = node => node.marks?.some(mark => mark.type === 'code')

/** The same document with paired quotes; code keeps its straight ones. Unchanged nodes are returned as they are. */
export function withCurlyQuotes(node) {
  if (!Array.isArray(node?.content) || node.type === 'codeBlock') return node
  let before = ''
  const content = node.content.map(child => {
    if (child.type !== 'text') { before = child.type === 'hardBreak' ? '' : 'x'; return withCurlyQuotes(child) }
    const text = isCode(child) ? child.text : curlyQuotes(child.text, before)
    before = child.text?.at(-1) || before
    return text === child.text ? child : { ...child, text }
  })
  return content.some((child, index) => child !== node.content[index]) ? { ...node, content } : node
}
