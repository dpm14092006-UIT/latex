import { replaceUnicodeScripts } from '../math/UnicodeScripts.js'
const latexEscapes = { '\\': '\\textbackslash{}', '^': '\\textasciicircum{}', '~': '\\textasciitilde{}', '#': '\\#', $: '\\$', '%': '\\%', '&': '\\&', _: '\\_', '{': '\\{', '}': '\\}' }
// Invisible characters that text copied from Word and web pages carries along; the PDF font has no glyph for them.
const invisible = /[\u200B-\u200F\u2060-\u2064\uFEFF]|\p{Variation_Selector}/gu
const spaces = { '\u00AD': '\\-', '\u2002': '\\enspace{}', '\u2003': '\\quad{}', '\u2007': '~', '\u202F': '\\,', '\u2009': '\\,', '\u200A': '\\,' }
export function latexEscape(value = '') {
  // macOS often hands over Vietnamese as separate letters and accents (NFD); the font needs whole letters.
  const escaped = String(value ?? '').normalize('NFC').replace(invisible, '').replace(/[\\^~#$%&_{}]/g, character => latexEscapes[character])
    .replace(/[\u00AD\u2002\u2003\u2007\u2009\u200A\u202F]/gu, character => spaces[character])
  return replaceUnicodeScripts(escaped, (type, content) => `\\text${type}{${content}}`)
}
export function ensureLatexPackage(latex, packageName) {
  const escapedName = packageName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const packagePattern = new RegExp(`\\\\(?:usepackage|RequirePackage)(?:\\[[^\\]]*\\])?\\{[^}]*\\b${escapedName}\\b[^}]*\\}`, 'i')
  if (packagePattern.test(latex)) return latex

  const directive = `\\usepackage{${packageName}}\n`
  const documentStart = /\\begin\{document\}/i
  if (documentStart.test(latex)) return latex.replace(documentStart, `${directive}\\begin{document}`)

  const documentClass = /\\documentclass(?:\[[^\]]*\])?\{[^}]+\}/i.exec(latex)
  if (!documentClass) return `${directive}${latex}`
  const insertAt = documentClass.index + documentClass[0].length
  return `${latex.slice(0, insertAt)}\n${directive.trimEnd()}${latex.slice(insertAt)}`
}
