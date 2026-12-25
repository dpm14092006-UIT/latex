import assert from 'node:assert/strict'
import test from 'node:test'
import { curlyQuotes, withCurlyQuotes } from '../../../src/services/latex/TypographicQuotes.js'
import { FALLBACK_SYMBOLS, withSymbolFallbacks } from '../../../src/services/latex/TextSymbols.js'
import { latexEscape } from '../../../src/services/latex/LatexPrimitives.js'
import { layoutReport } from '../../../src/services/latex/LayoutReport.js'

test('straight quotes open and close; apostrophes, primes and code stay', () => {
  assert.equal(curlyQuotes('"một" ("hai") và "ba", \'bốn\''), '“một” (“hai”) và “ba”, ‘bốn\'')
  assert.equal(curlyQuotes("don't đứng 5' cao"), "don't đứng 5' cao")
  const text = (value, ...marks) => ({ type: 'text', text: value, ...(marks.length ? { marks: marks.map(type => ({ type })) } : {}) })
  const document = { type: 'doc', content: [
    { type: 'paragraph', content: [text('"'), text('đậm', 'bold'), text('" và '), text('print("x")', 'code')] },
    { type: 'codeBlock', content: [text('a = "b"')] },
  ] }
  const result = withCurlyQuotes(document)
  assert.deepEqual(result.content[0].content.map(node => node.text), ['“', 'đậm', '” và ', 'print("x")'])
  assert.equal(result.content[1], document.content[1])
  const plain = { type: 'doc', content: [{ type: 'paragraph', content: [text('không có')] }] }
  assert.equal(withCurlyQuotes(plain), plain)
})

test('symbol fallbacks are added only when needed and never inside a name TeX looks up', () => {
  const source = body => `\\documentclass{article}\n\\begin{document}\n${body}\n\\end{document}`
  assert.equal(withSymbolFallbacks(source('Tiếng Việt → 5 ×')), source('Tiếng Việt → 5 ×'))
  assert.match(withSymbolFallbacks(source('p ≤ 5')), /article\}\n% Fallbacks[\s\S]*\\def≤\{\\vietlatexsymbol\{8804\}\{\\leq\}\}[\s\S]*\{amssymb\}/u)
  assert.match(withSymbolFallbacks(source('x'), 'title={α}'), /\\defα/u)
  assert.equal(withSymbolFallbacks(source('\\cite{α1}')), source('\\cite{α1}'))
  assert.equal(new Set(FALLBACK_SYMBOLS).size, FALLBACK_SYMBOLS.length)
})

test('escaped text is composed and drops characters no font prints', () => {
  assert.equal(latexEscape('Việt ưỡng'.normalize('NFD')), 'Việt ưỡng')
  assert.equal(latexEscape('a\u200Bb\uFEFF 5\u202F%'), 'ab 5\\,\\%')
})

test('a character the font lacks is reported with its line', () => {
  assert.match(layoutReport('glyph:u:1F600:12,box:h:3:4'), /· 2 cảnh báo\nKý tự “😀” · dòng LaTeX 12 · /u)
  assert.doesNotMatch(layoutReport('glyph:u:6F22:0'), /dòng LaTeX|quá khổ/u)
  assert.equal(layoutReport('glyph:u:FFFFFF:1'), '')
})
