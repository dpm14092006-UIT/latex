// Shared grammar for manual conversion and in-document discovery. Restrict
// ungrouped operands to avoid absorbing words from the surrounding sentence.
const atom = String.raw`(?:[A-Za-z]|\d+(?:\.\d+)?|(?:sin|cos|tan|sqrt|ln|log)?\([^()\r\n]{1,50}\))(?:\^(?:[A-Za-z]|-?\d+))?`
// An opening bracket that touches the previous operand is a product: (x+1)(x-1).
const product = String.raw`(?:\([^()\r\n]{1,50}\)(?:\^(?:[A-Za-z]|-?\d+))?)`
const expression = atom + String.raw`(?:\s*[+*/-]\s*` + atom + '|' + product + '){0,8}'
const bound = String.raw`(?:-?\d+|[A-Za-z]|[+-]?∞)`
const limit = String.raw`lim\s+([A-Za-z])\s*(?:->|→)\s*(` + bound + ')\\s+(' + expression + ')'
const sum = String.raw`sum\s+([A-Za-z])\s*=\s*(-?\d+)\s*\.\.\s*(` + bound + ')\\s+(' + expression + ')'
const integral = 'int_(' + bound + ')\\^(' + bound + ')\\s+(' + expression + ')\\s+d([A-Za-z])'
const patterns = [limit, sum, integral].map(pattern => new RegExp('^(?:' + pattern + ')$'))
export const calculusPattern = new RegExp('(?<![\\p{L}\\p{M}\\d])(?:' + [limit, sum, integral].join('|') + ')(?![\\p{L}\\p{M}\\d_^])', 'gu')

function render(value) {
  return value.replace('∞', '\\infty')
}

export function recognizeCalculus(input, parse) {
  for (const [index, pattern] of patterns.entries()) {
    const match = pattern.exec(input)
    if (!match) continue
    const [, a, b, c, d] = match
    const operand = parse(index === 1 ? d : c)
    if (operand.error) return operand
    const prefix = [
      '\\lim_{' + a + ' \\to ' + render(b) + '}',
      '\\sum_{' + a + '=' + b + '}^{' + render(c) + '}',
      '\\int_{' + render(a) + '}^{' + render(b) + '}',
    ][index]
    // The general parser reads f(x) as a product; here it is function notation.
    const body = operand.latex.replace(/(?<![A-Za-z\\])([fghFGH]) \\cdot (?=\\left\()/gu, '$1')
    return { latex: prefix + ' ' + body + (index === 2 ? '\\,d' + d : ''), error: '' }
  }
  return null
}
