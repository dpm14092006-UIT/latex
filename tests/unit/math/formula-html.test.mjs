import assert from 'node:assert/strict'
import test from 'node:test'
import { renderFormula } from '../../../src/services/math/FormulaHtml.js'

test('LaTeX is escaped whenever KaTeX does not render it', () => {
  const latex = String.raw`a < b & "\img" <img src=x>`, escaped = String.raw`a &lt; b &amp; &quot;\img&quot; &lt;img src=x&gt;`
  assert.equal(renderFormula(null, latex, false), escaped)
  assert.equal(renderFormula({ renderToString() { throw new Error('unsupported') } }, latex, true), escaped)
  let options
  assert.equal(renderFormula({ renderToString: (_latex, value) => { options = value; return '<span></span>' } }, latex, true), '<span></span>')
  assert.deepEqual(options, { throwOnError: false, displayMode: true, trust: false })
})
