import { latexEscape } from './LatexPrimitives.js'

const MAX_DOCUMENT_CHARS = 8 * 1024 * 1024
const MAX_FORMULAS = 20_000
const MAX_OCCURRENCES = 20_000
const MAX_SYMBOLS = 500
const MAX_MEANING_LENGTH = 300

const greek = new Set([
  'alpha', 'beta', 'gamma', 'delta', 'epsilon', 'varepsilon', 'zeta', 'eta', 'theta', 'vartheta', 'iota', 'kappa', 'varkappa',
  'lambda', 'mu', 'nu', 'xi', 'pi', 'varpi', 'rho', 'varrho', 'sigma', 'varsigma', 'tau', 'upsilon', 'phi', 'varphi',
  'chi', 'psi', 'omega', 'Gamma', 'Delta', 'Theta', 'Lambda', 'Xi', 'Pi', 'Sigma', 'Upsilon', 'Phi', 'Psi', 'Omega',
])
const operators = new Set([
  'infty', 'partial', 'nabla', 'ell', 'hbar', 'Re', 'Im', 'wp', 'aleph', 'forall', 'exists', 'emptyset', 'varnothing',
  'subset', 'subseteq', 'supset', 'supseteq', 'in', 'notin', 'ni', 'cup', 'cap', 'setminus', 'land', 'lor', 'wedge', 'vee',
  'to', 'mapsto', 'leftarrow', 'rightarrow', 'leftrightarrow', 'Leftarrow', 'Rightarrow', 'Leftrightarrow', 'iff', 'times',
  'cdot', 'pm', 'mp', 'div', 'le', 'leq', 'ge', 'geq', 'neq', 'approx', 'equiv', 'sim', 'simeq', 'propto', 'oplus',
  'otimes', 'perp', 'parallel', 'angle', 'degree', 'sum', 'prod', 'int', 'iint', 'iiint', 'oint', 'lim', 'min', 'max',
  'sup', 'inf',
])
const wrappers = new Set(['mathbb', 'mathcal', 'mathfrak', 'mathscr'])
const textCommands = new Set(['text', 'textrm', 'textnormal', 'textbf', 'textit', 'textsf', 'texttt', 'operatorname', 'mbox', 'hbox', 'fbox'])
const skippedArgumentCounts = new Map([
  ['begin', 1], ['end', 1], ['label', 1], ['tag', 1], ['ref', 1], ['eqref', 1], ['autoref', 1], ['cite', 1],
  ['color', 1], ['url', 1], ['textcolor', 2], ['colorbox', 2], ['href', 2], ['fcolorbox', 3],
])

function validSymbol(symbol) {
  if (/^[A-Za-z]$/u.test(symbol) || /^[\u0370-\u03ff\u1f00-\u1fff]$/u.test(symbol)) return true
  const command = /^\\([A-Za-z]+)$/u.exec(symbol)?.[1]
  if (command && (greek.has(command) || operators.has(command))) return true
  const wrapper = /^\\(mathbb|mathcal|mathfrak|mathscr)\{([A-Za-z])\}$/u.exec(symbol)
  return Boolean(wrapper && wrappers.has(wrapper[1]))
}

function braceEnd(source, start) {
  if (source[start] !== '{') return -1
  const escaped = index => {
    let slashes = 0
    for (let cursor = index - 1; cursor >= 0 && source[cursor] === '\\'; cursor -= 1) slashes += 1
    return slashes % 2 === 1
  }
  let depth = 0
  for (let index = start; index < source.length; index += 1) {
    if (source[index] === '{' && !escaped(index)) depth += 1
    if (source[index] === '}' && !escaped(index) && --depth === 0) return index
  }
  return -1
}

function skipArguments(source, index, count) {
  for (let argument = 0; argument < count; argument += 1) {
    while (/\s/u.test(source[index] || '') && index < source.length) index += 1
    const end = braceEnd(source, index)
    if (end < 0) return index
    index = end + 1
  }
  return index
}

function add(map, symbol, occurrence) {
  if (map.occurrenceCount >= MAX_OCCURRENCES) return
  const row = map.get(symbol) || { symbol, occurrences: [] }
  row.occurrences.push(occurrence)
  map.set(symbol, row)
  map.occurrenceCount += 1
}

export function scanMathSymbols(latex, location, rows = new Map()) {
  rows.occurrenceCount ??= 0
  let index = 0
  while (index < latex.length && rows.occurrenceCount < MAX_OCCURRENCES && rows.size < MAX_SYMBOLS) {
    const character = latex[index]
    if (character === '%') {
      const newline = latex.indexOf('\n', index)
      index = newline < 0 ? latex.length : newline + 1
      continue
    }
    if (character === '\\') {
      const commandMatch = /^\\([A-Za-z]+|.)/u.exec(latex.slice(index))
      if (!commandMatch) { index += 1; continue }
      const command = commandMatch[1]
      const commandStart = index
      index += commandMatch[0].length
      if (command === 'operatorname' && latex[index] === '*') index += 1
      if (textCommands.has(command)) {
        while (/\s/u.test(latex[index] || '') && index < latex.length) index += 1
        const end = braceEnd(latex, index)
        if (end >= 0) index = end + 1
        continue
      }
      if (skippedArgumentCounts.has(command)) {
        index = skipArguments(latex, index, skippedArgumentCounts.get(command))
        continue
      }
      if (wrappers.has(command)) {
        while (/\s/u.test(latex[index] || '') && index < latex.length) index += 1
        const end = braceEnd(latex, index)
        if (end > index + 1) {
          const value = latex.slice(index + 1, end).trim()
          if (/^[A-Za-z]$/u.test(value)) add(rows, `\\${command}{${value}}`, { ...location, index: commandStart, match: latex.slice(commandStart, end + 1) })
          index = end + 1
        }
        continue
      }
      if (greek.has(command) || operators.has(command)) add(rows, `\\${command}`, { ...location, index: commandStart, match: commandMatch[0] })
      continue
    }
    if (/\p{L}/u.test(character)) {
      const wordMatch = /^[\p{L}\p{M}]+/u.exec(latex.slice(index))
      const word = wordMatch?.[0] || character
      for (let offset = 0; offset < word.length; offset += 1) {
        const symbol = word[offset]
        if (/^[A-Za-z]$/u.test(symbol) || /^[\u0370-\u03ff\u1f00-\u1fff]$/u.test(symbol)) {
          add(rows, symbol, { ...location, index: index + offset, match: symbol })
        }
      }
      index += word.length
      continue
    }
    index += 1
  }
  if (index < latex.length && (rows.occurrenceCount >= MAX_OCCURRENCES || rows.size >= MAX_SYMBOLS)) rows.limitReached = true
  return rows
}

export function analyzeMathSymbols(project) {
  const rows = new Map()
  rows.occurrenceCount = 0
  let formulaCount = 0, totalChars = 0, truncated = false
  const scan = (node, task, path) => {
    if (truncated || !node) return
    if (node.type === 'inlineMath' || node.type === 'blockMath') {
      const latex = typeof node.attrs?.latex === 'string' ? node.attrs.latex : ''
      if (++formulaCount > MAX_FORMULAS || latex.length > 100_000 || totalChars + latex.length > MAX_DOCUMENT_CHARS) { truncated = true; return }
      totalChars += latex.length
      scanMathSymbols(latex, { id: task.id, title: task.title, mathPath: path, latex, formula: formulaCount }, rows)
      if (rows.limitReached) truncated = true
      return
    }
    node.content?.forEach((child, index) => scan(child, task, [...path, index]))
  }

  for (const task of project?.tasks || []) {
    if (task.includeInCompilation === false || task.sourceEdited || !task.document?.content) continue
    scan(task.document, task, [])
    if (truncated) break
  }
  const meanings = sanitizeMathSymbolMeanings(project?.mathSymbolMeanings)
  const catalog = [...rows.values()].map(row => ({ ...row, meaning: meanings[row.symbol] || '', count: row.occurrences.length }))
  catalog.sort((left, right) => left.symbol.localeCompare(right.symbol, 'vi'))
  return { rows: catalog, truncated, formulas: formulaCount }
}

export function sanitizeMathSymbolMeanings(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const result = {}
  for (const [symbol, meaning] of Object.entries(value).slice(0, MAX_SYMBOLS)) {
    if (!validSymbol(symbol) || typeof meaning !== 'string') continue
    const cleaned = meaning.trim().slice(0, MAX_MEANING_LENGTH)
    if (cleaned) result[symbol] = cleaned
  }
  return result
}

export function mathSymbolsToLatex(rows) {
  const assigned = rows.filter(row => {
    if (!row.meaning?.trim()) return false
    return Object.hasOwn(sanitizeMathSymbolMeanings({ [row.symbol]: row.meaning }), row.symbol)
  }).slice(0, MAX_SYMBOLS)
  const lines = [
    '% Danh mục ký hiệu toán học được tạo từ bản thảo.',
    '\\section*{Danh mục ký hiệu}',
    '\\begin{description}',
    ...assigned.map(row => `\\item[$${row.symbol}$] ${latexEscape(row.meaning)}`),
    '\\end{description}',
  ]
  if (rows.length > assigned.length) lines.push(`% Đã bỏ qua ${rows.length - assigned.length} ký hiệu chưa được gán ý nghĩa.`)
  return lines.join('\n') + '\n'
}

export { MAX_DOCUMENT_CHARS as MATH_SYMBOL_MAX_CHARS, MAX_FORMULAS as MATH_SYMBOL_MAX_FORMULAS, MAX_OCCURRENCES as MATH_SYMBOL_MAX_OCCURRENCES, MAX_SYMBOLS as MATH_SYMBOL_MAX_SYMBOLS }
