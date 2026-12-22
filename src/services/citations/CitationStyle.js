// Citation style IDs and key normalization shared across bibliography workflows.

export const CITATION_STYLES = Object.freeze([
  { id: 'auto', label: 'Theo mẫu tài liệu (IEEE nếu mẫu IEEEtran, còn lại APA 7th)' },
  { id: 'unsrt', label: 'Số theo thứ tự xuất hiện — [1], [2]…' },
  { id: 'ieee', label: 'IEEE — số theo thứ tự xuất hiện' },
  { id: 'plain', label: 'Số theo tên tác giả (A→Z)' },
  { id: 'apa', label: 'APA 7th — (Nguyen & Tran, 2024)' },
  { id: 'authoryear', label: 'Tác giả–năm (Harvard) — (Nguyen, 2024)' },
])
export const CITATION_STYLE_IDS = CITATION_STYLES.map(style => style.id)

const KEY_PATTERN = /^[A-Za-z0-9:._-]{1,100}$/
export const isCitationKey = value => KEY_PATTERN.test(String(value || ''))

// Citation nodes keep one or more keys in a comma-separated `key` attribute (older documents hold one key).
export function citationKeys(value) {
  const seen = new Set()
  return String(value || '').split(',').map(key => key.trim()).filter(key => isCitationKey(key) && !seen.has(key) && seen.add(key))
}

export function resolveCitationStyle(style, templateSource = '') {
  if (style && style !== 'auto' && CITATION_STYLE_IDS.includes(style)) return style
  return /\\documentclass(?:\[[^\]]*\])?\s*\{\s*IEEEtran\s*\}/iu.test(String(templateSource)) ? 'ieee' : 'apa'
}

export const bibliographyStyleName = style => ({ unsrt: 'unsrt', ieee: 'IEEEtran', plain: 'plain', apa: 'apacite', authoryear: 'plainnat' })[style] || 'unsrt'
export const isAuthorYearStyle = style => style === 'apa' || style === 'authoryear'

