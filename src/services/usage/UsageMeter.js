// Counts how often each feature is used, on this machine only.
// Stored: a feature id, how many times, and when it was last used.
import { USAGE_FEATURES } from './UsageCatalog.js'

export const USAGE_KEY = 'latex-usage-v1'
const known = new Set(USAGE_FEATURES.map(feature => feature.id))
const validTime = value => Number.isFinite(value) && value > 0

export function readUsage(storage = globalThis.localStorage) {
  let stored = null
  try { stored = JSON.parse(storage.getItem(USAGE_KEY)) } catch { /* Unreadable numbers start over. */ }
  const features = {}
  for (const [id, entry] of Object.entries(stored?.features || {})) {
    if (known.has(id) && Number.isSafeInteger(entry?.count) && entry.count > 0 && validTime(entry.last)) features[id] = { count: entry.count, last: entry.last }
  }
  return { since: validTime(stored?.since) ? stored.since : null, features }
}

export function recordUsage(id, { storage = globalThis.localStorage, now = Date.now() } = {}) {
  if (!known.has(id)) return
  const usage = readUsage(storage)
  usage.since ??= now
  usage.features[id] = { count: (usage.features[id]?.count || 0) + 1, last: now }
  // Counting is optional: full or blocked storage must never stop the action itself.
  try { storage.setItem(USAGE_KEY, JSON.stringify(usage)) } catch { /* Not counted. */ }
}

export function resetUsage({ storage = globalThis.localStorage, now = Date.now() } = {}) {
  storage.setItem(USAGE_KEY, JSON.stringify({ since: now, features: {} }))
}

/** Used features, most used first, and the ones never used, in catalogue order. */
export function usageReport({ features }) {
  const rows = USAGE_FEATURES.map(({ id, label, group }) => ({ id, label, group, count: features[id]?.count || 0, last: features[id]?.last || null }))
  return { used: rows.filter(row => row.count).sort((a, b) => b.count - a.count || b.last - a.last), unused: rows.filter(row => !row.count) }
}

export const formatDate = time => new Date(time).toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' })

/** Plain text for the clipboard, one tab-separated line per feature. */
export function usageText(usage) {
  const { used, unused } = usageReport(usage)
  return [
    `Mức sử dụng VietLaTeX${usage.since ? ` từ ${formatDate(usage.since)}` : ''}`,
    'Tính năng\tNhóm\tSố lần\tLần gần nhất',
    ...[...used, ...unused].map(row => [row.label, row.group, row.count, row.last ? formatDate(row.last) : ''].join('\t')),
  ].join('\n')
}
