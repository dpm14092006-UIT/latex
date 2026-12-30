import { normalizeHeadingBlocks } from '../services/document/DocumentHeadings.js'
import { textIn } from '../services/latex/DocumentSerializer.js'

// Walk the deferred JSON once. A formatting change can split a single word
// across several text nodes, whereas paragraphs and cells separate words.
function blockMetrics(node) {
  let headings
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
  for (const block of normalizeHeadingBlocks(node)) {
    if (block.type === 'heading') {
      headings ??= []
      headings.push({ label: textIn(block), level: block.attrs?.level || 1 })
    }
    visit(block)
  }
  return { headings, wordCount, formulaCount, imageCount }
}

// Only pass a cache for immutable editor snapshots. Heading numbers depend
// on the current order, so resolve missing labels after combining blocks.
export function documentMetrics(doc, cache) {
  const outline = []
  let wordCount = 0, formulaCount = 0, imageCount = 0
  for (const node of doc?.content || []) {
    let stats = cache?.get(node)
    if (!stats) {
      stats = blockMetrics(node)
      cache?.set(node, stats)
    }
    wordCount += stats.wordCount
    formulaCount += stats.formulaCount
    imageCount += stats.imageCount
    if (stats.headings) for (const { label, level } of stats.headings) {
      outline.push({ label: label || `Tiêu đề ${outline.length + 1}`, level })
    }
  }
  return { outline, wordCount, formulaCount, imageCount }
}
