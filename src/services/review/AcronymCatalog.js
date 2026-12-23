import { latexEscape } from '../latex/LatexPrimitives.js'

const skippedNodes = new Set(['codeBlock', 'inlineMath', 'blockMath', 'citation', 'crossReference', 'footnote', 'imageBlock'])
const upperWord = String.raw`\p{Lu}[\p{Lu}\p{M}\p{N}]{1,11}`
const word = String.raw`[\p{L}\p{M}][\p{L}\p{M}\p{N}'’\-]*`
const expansion = `${word}(?:\\s+${word}){1,8}`
const leadingNoise = new Set(['a', 'an', 'the', 'we', 'use', 'using', 'our', 'called', 'known', 'as', 'of', 'for', 'by', 'in', 'on', 'with', 'and', 'to', 'is', 'are', 'đây', 'là', 'một', 'các', 'những', 'được', 'gọi', 'theo', 'dùng', 'sử', 'cho', 'trong', 'của', 'về', 'với', 'như', 'tại'])

function proseText(node) {
  if (!node) return ''
  if (skippedNodes.has(node.type)) return '\0'
  if (node.type === 'text') return node.marks?.some(mark => ['code', 'link'].includes(mark.type)) ? '\0' : node.text || ''
  if (node.type === 'hardBreak') return ' '
  return (node.content || []).map(proseText).join('')
}

function visitParagraphs(node, block, visit, isStopped = () => false) {
  if (isStopped()) return
  if (!node || skippedNodes.has(node.type)) return
  if (node.type === 'paragraph' || node.type === 'heading') {
    const text = proseText(node)
    if (text.trim()) visit(text, block)
    return
  }
  node.content?.forEach(child => visitParagraphs(child, block, visit, isStopped))
}

function normalizeExpansion(value) {
  return value.normalize('NFC').toLocaleLowerCase('vi').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
}

function cleanExpansion(value, acronym) {
  const words = value.trim().split(/\s+/u)
  const initials = acronym.replace(/\p{N}/gu, '')
  for (let start = 0; start <= words.length - 2; start++) {
    const candidates = words.slice(start)
    const significant = candidates.filter(item => !leadingNoise.has(item.toLocaleLowerCase('vi')))
    const candidateInitials = significant.map(item => [...item].find(char => /\p{L}/u.test(char))?.toLocaleUpperCase('vi')).join('')
    if (candidateInitials === initials) return candidates.join(' ')
  }
  let first = 0
  while (first < words.length - 2 && leadingNoise.has(words[first].toLocaleLowerCase('vi'))) first++
  return words.slice(first).join(' ')
}

/** Finds definitions and use-before-definition issues in included manuscript prose. */
export function analyzeAbbreviations(project) {
  const paragraphs = []
  let textLength = 0
  let order = 0
  const collect = (text, id, title, block) => {
    if (paragraphs.length >= 50_000 || text.length > 100_000 || textLength + text.length > 8 * 1024 * 1024) {
      collect.stopped = true
      return
    }
    textLength += text.length
    paragraphs.push({ text, order: order++, id, title, block })
  }
  for (const task of project.tasks) {
    if (task.includeInCompilation === false || task.sourceEdited || !task.document?.content) continue
    task.document.content.forEach((node, block) => visitParagraphs(node, block, (text, blockIndex) => collect(text, task.id, task.title, blockIndex), () => collect.stopped))
    if (collect.stopped) break
  }

  const groups = new Map()
  const maxDefinitions = 5_000
  let definitionCount = 0
  let catalogTruncated = false
  const addDefinition = (acronymValue, expansionValue, paragraph, index) => {
    const acronym = acronymValue.normalize('NFC')
    if (definitionCount >= maxDefinitions) {
      catalogTruncated = true
      return
    }
    const name = cleanExpansion(expansionValue, acronym)
    if (!name) return
    const definition = { expansion: name, id: paragraph.id, title: paragraph.title, block: paragraph.block, order: paragraph.order, index }
    const group = groups.get(acronym) || { acronym, definitions: [], useCount: 0, usedBefore: 0, beforeLocation: null }
    group.definitions.push(definition)
    groups.set(acronym, group)
    definitionCount++
  }

  const longFirst = new RegExp(`(${expansion})\\s*\\(\\s*(${upperWord})\\s*\\)`, 'gu')
  const shortFirst = new RegExp(`(${upperWord})\\s*\\(\\s*(${expansion})\\s*\\)`, 'gu')
  for (const paragraph of paragraphs) {
    for (const match of paragraph.text.matchAll(longFirst)) {
      const index = match.index + match[0].lastIndexOf(match[2])
      addDefinition(match[2], match[1], paragraph, index)
    }
    for (const match of paragraph.text.matchAll(shortFirst)) {
      addDefinition(match[1], match[2], paragraph, match.index)
    }
  }

  if (!groups.size) return { rows: [], issues: [], truncated: Boolean(collect.stopped || catalogTruncated) }

  const tokens = new RegExp(`(?<![\\p{L}\\p{N}])(${upperWord})(?![\\p{L}\\p{N}])`, 'gu')
  for (const paragraph of paragraphs) {
    const paragraphDefinitionPositions = new Set()
    for (const match of paragraph.text.matchAll(longFirst)) {
      const acronym = match[2].normalize('NFC')
      if (groups.has(acronym)) paragraphDefinitionPositions.add(match.index + match[0].lastIndexOf(match[2]))
    }
    for (const match of paragraph.text.matchAll(shortFirst)) {
      if (groups.has(match[1].normalize('NFC'))) paragraphDefinitionPositions.add(match.index)
    }
    for (const match of paragraph.text.matchAll(tokens)) {
      const group = groups.get(match[1].normalize('NFC'))
      if (!group || paragraphDefinitionPositions.has(match.index)) continue
      group.useCount++
      const firstDefinition = group.definitions[0]
      if (paragraph.order < firstDefinition.order || paragraph.order === firstDefinition.order && match.index < firstDefinition.index) {
        group.usedBefore++
        group.beforeLocation ||= { id: paragraph.id, title: paragraph.title, block: paragraph.block }
      }
    }
  }

  const rows = []
  const issues = []
  for (const group of groups.values()) {
    const firstDefinition = group.definitions[0]
    const variantMap = new Map()
    for (const item of group.definitions) {
      const normalized = normalizeExpansion(item.expansion)
      if (variantMap.has(normalized)) continue
      if (variantMap.size >= 20) { catalogTruncated = true; continue }
      variantMap.set(normalized, item.expansion)
    }
    const variants = [...variantMap.values()]
    const inconsistent = variants.length > 1
    const unused = group.useCount === 0
    const row = {
      acronym: group.acronym,
      expansion: firstDefinition.expansion,
      expansions: variants,
      definitions: group.definitions.length,
      variantsTruncated: group.definitions.some(item => !variantMap.has(normalizeExpansion(item.expansion))),
      uses: group.useCount,
      usedBefore: group.usedBefore,
      inconsistent,
      unused,
      ...firstDefinition,
    }
    rows.push(row)
    if (group.usedBefore) issues.push({ ...group.beforeLocation, message: `Từ viết tắt ${group.acronym} được dùng trước lần định nghĩa đầu tiên (${group.usedBefore} lần).` })
    if (unused) issues.push({ ...firstDefinition, message: `Định nghĩa ${group.acronym} chưa được dùng ở nơi khác.` })
    if (inconsistent) {
      const conflicting = group.definitions.find(item => normalizeExpansion(item.expansion) !== normalizeExpansion(firstDefinition.expansion))
      issues.push({ ...conflicting, message: `Từ viết tắt ${group.acronym} có nhiều định nghĩa khác nhau: ${variants.join(' · ')}.` })
    }
  }
  rows.sort((a, b) => a.acronym.localeCompare(b.acronym, 'vi'))
  return { rows, issues, truncated: Boolean(collect.stopped || catalogTruncated) }
}

/** Returns a self-contained LaTeX snippet; conflicting definitions are omitted. */
export function abbreviationsToLatex(rows) {
  const valid = rows.filter(row => !row.inconsistent)
  const lines = [
    '% Danh mục từ viết tắt được tạo từ bản thảo.',
    '\\section*{List of Abbreviations}',
    '\\begin{description}',
    ...valid.map(row => `\\item[${latexEscape(row.acronym)}] ${latexEscape(row.expansion)}`),
    '\\end{description}',
  ]
  if (rows.length > valid.length) lines.push(`% Đã bỏ qua ${rows.length - valid.length} mục có định nghĩa không nhất quán.`)
  return lines.join('\n') + '\n'
}
