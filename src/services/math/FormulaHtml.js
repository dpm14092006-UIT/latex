import { renderMathHtml } from './CachedMath.js'

const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }

// HTML of a formula preview. When KaTeX gives up, the LaTeX itself is shown,
// escaped because it goes into innerHTML.
export function renderFormula(latex, displayMode) {
  return renderMathHtml(latex, { throwOnError: false, displayMode }) ?? String(latex).replace(/[&<>"']/g, character => ENTITIES[character])
}
