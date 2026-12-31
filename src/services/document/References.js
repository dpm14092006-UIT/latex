// Labels, and what a cross-reference can point at. Shared by the draft, the LaTeX and Word output.
import { foldSearchText } from '../editing/TextSearch.js'
import { tableCaptionParts, tableReferenceNumber } from '../tables/TableCaptions.js'
import { textIn } from './DocumentHeadings.js'

export const REFERENCE_KINDS = { heading: 'heading', blockMath: 'equation', imageBlock: 'figure', table: 'table' }
const PREFIX = { heading: 'sec', equation: 'eq', figure: 'fig', table: 'tab' }
// Roman numerals only in capitals: "Hình vi khuẩn" is a caption, not figure VI.
const FIGURE_NUMBER = /^(?:[Ff]igure|FIGURE|[Ff]ig\.?|FIG\.?|[Hh]ình|HÌNH)\s+([A-Za-z]?\.?\d+(?:\.\d+)*[A-Za-z]?|[IVXLCDM]+)(?:[.:](?:\s+|$)|\s+|$)(.*)$/u

/** Two-column pages, as IEEEtran sets them unless told otherwise. */
export const isTwoColumn = templateSource => {
  const [, options = '', name = ''] = /\\documentclass(?:\[([^\]]*)\])?\s*\{([^}]*)\}/u.exec(templateSource) || []
  return !/onecolumn|draftcls/u.test(options) && (/IEEEtran/u.test(name) || /twocolumn/u.test(options) || /\\twocolumn\b/u.test(templateSource))
}

export const isChaptered = templateSource => /\\documentclass(?:\[[^\]]*\])?\s*\{\s*(?:report|book)\s*\}/iu.test(templateSource)

/** Figures are numbered by their author, at the start of the caption: "Figure 1. Sơ đồ". */
export function figureCaptionParts(caption) {
  const text = String(caption || '').replace(/\s+/gu, ' ').trim()
  const match = FIGURE_NUMBER.exec(text)
  return match ? { number: match[1], caption: match[2].trim() } : { number: '', caption: text }
}

/** The number an author typed for a figure or a table; headings and formulas are counted instead. */
export function referenceNumber(type, attrs) {
  if (type === 'imageBlock') return figureCaptionParts(attrs.caption).number
  return type === 'table' ? tableReferenceNumber(attrs) : ''
}

/** The words that name a target in a list or a tooltip; a formula is named by its LaTeX. */
export function referenceName(type, attrs = {}, text = '') {
  if (type === 'blockMath') return String(attrs.latex || '').trim()
  if (type === 'imageBlock') return figureCaptionParts(attrs.caption).caption || attrs.alt || attrs.filename || ''
  if (type === 'table') return tableCaptionParts(attrs).caption
  return text.replace(/\s+/gu, ' ').trim()
}

/** A free label made from the target's own words, or numbered when it has none: sec:gioi-thieu, eq:1. */
export function suggestLabel(kind, name, used = new Set()) {
  // The author may renumber a heading, so its number stays out of the label.
  const title = kind === 'heading' ? name.replace(/^\s*\d{1,3}(?:\.\d{1,3}){0,2}[.)]?\s+/u, '') : name
  const words = kind === 'equation' ? [] : foldSearchText(title).split(/[^a-z0-9]+/).filter(Boolean)
  let slug = words.shift()?.slice(0, 40) || ''
  for (const word of words) { if (slug.length + word.length >= 40) break; slug += `-${word}` }
  const base = `${PREFIX[kind]}:${slug}`
  if (slug && !used.has(base)) return base
  let number = slug ? 2 : 1
  while (used.has(`${base}${slug ? '-' : ''}${number}`)) number += 1
  return `${base}${slug ? '-' : ''}${number}`
}

const labelled = new WeakMap()

/** Labelled targets of a stored document, for references that reach into another document of the folder. */
export function labelledTargets(document) {
  if (!document) return []
  const known = labelled.get(document)
  if (known) return known
  const targets = []
  const visit = node => {
    const kind = REFERENCE_KINDS[node.type]
    if (kind && node.attrs?.label) targets.push({ kind, label: node.attrs.label, number: referenceNumber(node.type, node.attrs), name: referenceName(node.type, node.attrs, textIn(node)) })
    node.content?.forEach(visit)
  }
  visit(document)
  labelled.set(document, targets)
  return targets
}
