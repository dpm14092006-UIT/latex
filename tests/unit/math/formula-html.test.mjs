import assert from 'node:assert/strict'
import test from 'node:test'
import { renderFormula } from '../../../src/services/math/FormulaHtml.js'

test('a formula preview never carries markup or links from its LaTeX', () => {
  for (const latex of [String.raw`\text{<img src=x onerror=alert(1)>}`, String.raw`<img src=x> \unknown{`]) {
    assert.doesNotMatch(renderFormula(latex, false), /<img/)
  }
  assert.doesNotMatch(renderFormula(String.raw`\href{javascript:alert(1)}{x}`, true), /href="/)
  assert.match(renderFormula('x^2', true), /katex-display/)
})
