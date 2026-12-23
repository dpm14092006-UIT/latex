const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }

// HTML of a formula preview. Until KaTeX has loaded, or when it gives up, the
// LaTeX itself is shown, escaped because it goes into innerHTML.
export function renderFormula(renderer, latex, displayMode) {
  const escaped = String(latex).replace(/[&<>"']/g, character => ENTITIES[character])
  if (!renderer) return escaped
  try {
    return renderer.renderToString(latex, { throwOnError: false, displayMode, trust: false })
  } catch {
    return escaped
  }
}
