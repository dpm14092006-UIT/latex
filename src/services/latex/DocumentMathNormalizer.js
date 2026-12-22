import { stripLatex } from '../citations/Bibliography.js'
import { bareInlineFormula, normalizeFormulaInput, repairStrippedLatex, standaloneLatexPaste } from '../math/MathInput.js'
import { starter } from '../document/DocumentTemplates.js'
import { isBibliographyHeadingNode } from './LatexNodeSerializer.js'

function bracketFormula(value) {
  if (!looksLikeFormula(value)) return false
  if (/\\[A-Za-z]+|[_^]/.test(value)) return true
  return !/[\p{L}]{3,}/u.test(value)
}

export function looksLikeFormula(value = '') {
  return /\\[A-Za-z]+|[_^=+*/]|[∪∩≤≥≠→←⇒∈∉∞∫∑√]/.test(value)
}

export function normalizeInlineMath(content = []) {
  let changed = false
  const result = content.flatMap(child => {
    if (child.type !== 'text' || child.marks?.some(mark => mark.type === 'code')) return [child]
    const text = child.text || '', children = []
    const pattern = /\\\(([\s\S]+?)\\\)|(?<!\\)\$(?![\s$])([^$]*?[^\s\\$])\$(?!\d)|(?<!\\)\$([^\s$\\])\$(?!\d)|(?<!\\)\(((?:[^()\n]|\([^()\n]*\))+)\)/g
    let cursor = 0, match
    while ((match = pattern.exec(text))) {
      const bare = match[4] !== undefined ? bareInlineFormula(match[4]) : null
      if (match[4] !== undefined && !bare) { pattern.lastIndex = match.index + 1; continue }
      if (match.index > cursor) children.push({ ...child, text: text.slice(cursor, match.index) })
      children.push({ type: 'inlineMath', attrs: { latex: normalizeFormulaInput(bare ? repairStrippedLatex(bare) : match[1] ?? match[2] ?? match[3]) } })
      cursor = pattern.lastIndex; changed = true
    }
    if (!children.length) return [child]
    if (cursor < text.length) children.push({ ...child, text: text.slice(cursor) })
    return children
  })
  return changed ? result : content
}

// Chữ của đoạn, ngắt dòng mềm (Shift+Enter, <br> khi dán HTML) thành \n; null nếu đoạn có node khác hoặc code.
function paragraphText(node) {
  if (node?.type !== 'paragraph') return null
  let text = ''
  for (const child of node.content || []) {
    if (child.type === 'hardBreak') text += '\n'
    else if (child.type === 'text' && !child.marks?.some(mark => mark.type === 'code')) text += child.text || ''
    else return null
  }
  return text
}

// Dấu đóng của "[": ngoặc vuông cân bằng để \left[ … \right] và \sqrt[3] không kết thúc sớm.
function closingIndex(formula, marker) {
  if (marker[0] !== '[') return formula.indexOf(marker[1])
  let depth = 1
  for (let index = 0; index < formula.length; index++) {
    if (formula[index] === '[') depth++
    else if (formula[index] === ']' && --depth === 0) return index
  }
  return -1
}

function blockMathAt(blocks, start, bareFormulas) {
  const text = paragraphText(blocks[start])
  if (text === null) return null
  const trim = text.trim()
  const marker = trim.startsWith('\\[') ? ['\\[', '\\]'] : trim.startsWith('$$') ? ['$$', '$$'] : trim.startsWith('[') ? ['[', ']'] : null
  if (marker) {
    let formula = trim.slice(marker[0].length)
    let end = start
    let closeAt = closingIndex(formula, marker)
    const lastLine = Math.min(blocks.length - 1, start + (marker[0] === '[' ? 20 : 200))
    while (closeAt < 0 && end < lastLine) {
      const line = paragraphText(blocks[end + 1])
      if (line === null) break
      end++
      formula += `\n${line}`
      closeAt = closingIndex(formula, marker)
    }
    if (closeAt >= 0) {
      const trailing = formula.slice(closeAt + marker[1].length).trim()
      formula = formula.slice(0, closeAt)
      if (formula.trim() && (marker[0] !== '[' || bracketFormula(formula))) {
        const nodes = [{ type: 'blockMath', attrs: { latex: normalizeFormulaInput(marker[0] === '[' ? repairStrippedLatex(formula) : formula) } }]
        if (trailing) nodes.push({ type: 'paragraph', content: [{ type: 'text', text: trailing }] })
        return { start, end, nodes }
      }
    }
  }
  if (!bareFormulas) return null
  // A paragraph containing an explicit inline wrapper belongs in prose flow.
  // Without this guard, the bare-formula heuristic can mistake words around
  // `$x^2$` / `\(x^2\)` for a display formula and swallow the whole paragraph.
  if (/\\[()[\]]|\$/u.test(trim)) return null
  // Đoạn chỉ gồm LaTeX (thường là công thức dán mất dấu \[ \]), bỏ "[" / "]" lẻ ở đầu hoặc cuối.
  const bare = repairStrippedLatex(trim.replace(/^\[\s*\n/, '').replace(/\n\s*\]$/, ''))
  const parsed = standaloneLatexPaste(bare, normalizeFormulaInput)
  return parsed ? { start, end: start, nodes: [{ type: 'blockMath', attrs: { latex: parsed.latex } }] } : null
}

// Các đoạn cần thay bằng công thức: { start, end } là chỉ số khối con của doc, nodes là JSON thay thế.
// bareFormulas còn nhận đoạn chỉ có LaTeX không dấu bao — chỉ dùng khi dán hoặc mở tài liệu, không dùng khi đang gõ.
export function delimitedMathReplacements(blocks, { bareFormulas = false } = {}) {
  const replacements = []
  const bibliographyIndexes = bibliographyBlockIndexes(blocks)
  for (let index = 0; index < blocks.length; index++) {
    const node = blocks[index]
    if (bibliographyIndexes.has(index)) continue
    // Cells hold paragraphs too; "$(4, 0)$" typed or pasted into a table
    // becomes inline math like it does in body text.
    if (node?.type === 'table') {
      let changed = false
      const convertCell = cell => {
        const content = (cell.content || []).map(child => {
          if (child.type !== 'paragraph') return child
          const original = child.content || []
          const inline = normalizeInlineMath(original)
          if (inline === original) return child
          changed = true
          return { ...child, content: inline }
        })
        return changed ? { ...cell, content } : cell
      }
      const content = (node.content || []).map(row => ({ ...row, content: (row.content || []).map(convertCell) }))
      if (changed) replacements.push({ start: index, end: index, nodes: [{ ...node, content }] })
      continue
    }
    if (node?.type !== 'paragraph' || isReferenceLikeParagraph(node)) continue
    const block = blockMathAt(blocks, index, bareFormulas)
    if (block) {
      replacements.push(block)
      index = block.end
      continue
    }
    const original = node.content || []
    const content = normalizeInlineMath(original)
    if (content !== original) replacements.push({ start: index, end: index, nodes: [{ ...node, content }] })
  }
  return replacements
}

function bibliographyBlockIndexes(blocks) {
  const indexes = new Set()
  let referenceLevel = null
  for (let index = 0; index < blocks.length; index++) {
    const node = blocks[index]
    if (node?.type === 'heading') {
      if (isBibliographyHeadingNode(node)) referenceLevel = Number(node.attrs?.level) || 1
      else if (referenceLevel !== null && (Number(node.attrs?.level) || 1) <= referenceLevel) referenceLevel = null
    }
    if (referenceLevel !== null) indexes.add(index)
  }
  return indexes
}

function plainBibliographyText(latex) {
  return stripLatex(String(latex || '')
    .replace(/\\\\/gu, ' ')
    .replace(/\\(?:textit|textbf|textsc|textrm|emph|mathrm|url|nolinkurl)\s*\{([^{}]*)\}/gu, '$1')
    .replace(/\\href\s*\{[^{}]*\}\s*\{([^{}]*)\}/gu, '$1'))
    .replace(/\s+/gu, ' ')
    .trim()
}

function plainNodeText(node) {
  if (node?.type === 'text') return node.text || ''
  if (node?.type === 'hardBreak') return ' '
  if (node?.type === 'inlineMath') return String(node.attrs?.latex || '')
  return (node?.content || []).map(plainNodeText).join('')
}

function isReferenceLikeParagraph(node) {
  if (node?.type !== 'paragraph') return false
  const plain = plainBibliographyText(plainNodeText(node))
  if (plain.length < 40 || plain.length > 4000) return false
  const year = /\((?:18|19|20)\d{2}[a-z]?\)\./iu.exec(plain)
  if (!year) return false
  const author = plain.slice(0, year.index).trim()
  const remaining = plain.slice(year.index + year[0].length).trim()
  const hasSourceDetails = /(?:https?:\/\/(?:dx\.)?doi\.org\/|\bdoi\s*:\s*10\.|\b\d{1,3}\s*\(\d{1,3}\)\s*,?\s*\d{1,4}\s*[–-])/iu.test(remaining)
  return author.length >= 3 && author.length <= 300 && /[,;]/u.test(author) && remaining.length >= 20 && hasSourceDetails
}

function isReferenceLikeMath(node) {
  const latex = String(node?.attrs?.latex || '')
  if (!latex || /\\(?:frac|sqrt|sum|int|prod|lim|begin|end|left|right|alpha|beta|gamma|Delta|mathbf|boldsymbol|infty|times|cdot|overline|underline)\b/u.test(latex)) return false
  const plain = plainBibliographyText(latex)
  if (plain.length < 24 || plain.length > 4000) return false
  const year = /\((?:18|19|20)\d{2}[a-z]?\)/iu.exec(plain)
  if (!year) return false
  const author = plain.slice(0, year.index).trim()
  const remaining = plain.slice(year.index + year[0].length).trim()
  return author.length >= 3 && author.length <= 300 && /[,;]/u.test(author) && remaining.length >= 12
}

function referenceParagraphFromMath(node, neighbor) {
  const text = plainBibliographyText(node.attrs.latex)
  const textStyle = neighbor?.content?.flatMap(child => child.marks || []).find(mark => mark.type === 'textStyle')
  const marks = textStyle ? [textStyle] : []
  const doi = /https?:\/\/(?:dx\.)?doi\.org\/\S+/iu.exec(text)
  const content = []
  const addText = value => { if (value) content.push({ type: 'text', text: value, ...(marks.length ? { marks } : {}) }) }
  if (!doi) addText(text)
  else {
    addText(text.slice(0, doi.index))
    content.push({ type: 'text', text: doi[0], marks: [...marks, { type: 'link', attrs: { href: doi[0], target: '_blank', rel: 'noopener noreferrer nofollow' } }, { type: 'underline' }] })
    addText(text.slice(doi.index + doi[0].length))
  }
  return { type: 'paragraph', attrs: { textAlign: null }, content }
}

export function normalizeBibliographyMathNodes(doc) {
  if (!doc || doc.type !== 'doc' || !Array.isArray(doc.content)) return doc
  const bibliographyIndexes = bibliographyBlockIndexes(doc.content)
  let content = doc.content
  for (const index of bibliographyIndexes) {
    const node = content[index]
    if (node?.type !== 'blockMath' || !isReferenceLikeMath(node)) continue
    if (content === doc.content) content = [...doc.content]
    content[index] = referenceParagraphFromMath(node, doc.content[index - 1]?.type === 'paragraph' ? doc.content[index - 1] : doc.content[index + 1])
  }
  for (let index = 1; index < doc.content.length - 1; index++) {
    const node = doc.content[index]
    if (bibliographyIndexes.has(index) || node?.type !== 'blockMath' || !isReferenceLikeMath(node)) continue
    if (!isReferenceLikeParagraph(doc.content[index - 1]) || !isReferenceLikeParagraph(doc.content[index + 1])) continue
    if (content === doc.content) content = [...doc.content]
    content[index] = referenceParagraphFromMath(node, doc.content[index - 1])
  }
  return content === doc.content ? doc : { ...doc, content }
}

export function normalizeDocumentDelimiters(doc) {
  if (!doc || doc.type !== 'doc' || !Array.isArray(doc.content)) return starter
  const replacements = delimitedMathReplacements(doc.content, { bareFormulas: true })
  if (!replacements.length) return normalizeBibliographyMathNodes(doc)
  const content = [...doc.content]
  for (const { start, end, nodes } of replacements.reverse()) content.splice(start, end - start + 1, ...nodes)
  // Repair references last so the bare-formula recognizer cannot turn the
  // recovered prose back into a math node during this same load.
  return normalizeBibliographyMathNodes({ ...doc, content })
}

