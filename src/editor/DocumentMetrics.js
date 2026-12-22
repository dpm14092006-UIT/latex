import { normalizeDocumentHeadings, textIn } from '../services/latex/DocumentSerializer.js'

// Walk the deferred JSON once. A formatting change can split a single word
// across several text nodes, whereas paragraphs and cells separate words.
export function documentMetrics(doc) {
  const outline = []
  const word = /\S+/gu
  let wordCount = 0, formulaCount = 0, imageCount = 0, inWord = false
  function visit(node) {
    if (node.type === 'text') {
      const text = node.text || ''
      if (!text) return
      if (inWord && !/\s/u.test(text[0])) wordCount--
      while (word.test(text)) wordCount++
      inWord = !/\s/u.test(text.at(-1))
      return
    }
    inWord = false
    if (node.type === 'inlineMath' || node.type === 'blockMath') formulaCount++
    if (node.type === 'imageBlock') imageCount++
    for (const child of node.content || []) visit(child)
    inWord = false
  }
  for (const block of normalizeDocumentHeadings(doc)?.content || []) {
    if (block.type === 'heading') {
      outline.push({ label: textIn(block) || `Tiêu đề ${outline.length + 1}`, level: block.attrs?.level || 1 })
    }
    visit(block)
  }
  return { outline, wordCount, formulaCount, imageCount }
}
