import { CITATION_STYLE_IDS, isCitationKey } from '../citations/Bibliography.js'
import { sanitizeSpellcheckSettings } from '../spellcheck/SpellcheckSettings.js'

export function sanitizeSettings(value = {}) {
  return {
    spellcheck: sanitizeSpellcheckSettings(value?.spellcheck),
    author: String(value?.author || '').slice(0, 500),
    date: String(value?.date || '').slice(0, 100),
    paper: ['a4paper', 'letterpaper', 'a5paper'].includes(value?.paper) ? value.paper : 'a4paper',
    fontSize: [10, 11, 12].includes(Number(value?.fontSize)) ? Number(value.fontSize) : 11,
    margin: Math.max(10, Math.min(50, Number(value?.margin) || 25.4)),
    lineSpacing: Math.max(1, Math.min(2, Number(value?.lineSpacing) || 1.2)),
    numberedEquations: value?.numberedEquations === true,
    // Documents from before 0.9.0 have no such field and keep the numbers LaTeX counted for them.
    automaticHeadings: value?.automaticHeadings !== false,
    tableOfContents: value?.tableOfContents === true,
    abstractEnabled: value?.abstractEnabled === true,
    abstract: String(value?.abstract || '').slice(0, 20_000),
    bibliography: String(value?.bibliography || '').slice(0, 500_000),
    citationStyle: CITATION_STYLE_IDS.includes(value?.citationStyle) ? value.citationStyle : 'auto',
    citationSourceMaps: sanitizeSourceMaps(value?.citationSourceMaps),
  }
}

export function sanitizeSourceMaps(value) {
  if (!Array.isArray(value)) return []
  const seen = new Set()
  return value.slice(-50).flatMap(item => {
    if (!item || typeof item.id !== 'string' || !/^[A-Za-z0-9:_-]{1,100}$/.test(item.id) || seen.has(item.id)) return []
    seen.add(item.id)
    const numbers = {}
    for (const [number, keys] of Object.entries(item.numbers || {}).slice(0, 5000)) {
      if (!/^[1-9]\d{0,3}$/.test(number) || !Array.isArray(keys)) continue
      const valid = [...new Set(keys.filter(key => typeof key === 'string' && isCitationKey(key)))].slice(0, 50)
      if (valid.length) numbers[number] = valid
    }
    return Object.keys(numbers).length ? [{ id: item.id, label: String(item.label || 'Danh mục gốc').slice(0, 160), numbers }] : []
  })
}
