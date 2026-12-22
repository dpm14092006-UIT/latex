import { replaceUnicodeScripts } from '../math/UnicodeScripts.js'
const latexEscapes = { '\\': '\\textbackslash{}', '^': '\\textasciicircum{}', '~': '\\textasciitilde{}', '#': '\\#', $: '\\$', '%': '\\%', '&': '\\&', _: '\\_', '{': '\\{', '}': '\\}' }
export function latexEscape(value = '') {
  const escaped = String(value ?? '').replace(/[\\^~#$%&_{}]/g, character => latexEscapes[character])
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
