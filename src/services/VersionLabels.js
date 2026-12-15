// A backup is a complete workspace. Its label belongs to the snapshot UUID,
// never a document title, and must not mutate the backup or pin it on disk.
const LABEL_KEY = 'vietlatex-version-labels-v1'
export const MAX_VERSION_LABEL = 80

export function versionLabel(value) {
  return typeof value === 'string' ? value.trim().replace(/\s+/gu, ' ').normalize('NFC').slice(0, MAX_VERSION_LABEL) : ''
}

export function readVersionLabels(storage, backups) {
  let raw
  try { raw = JSON.parse(storage.getItem(LABEL_KEY) || '{}') } catch { raw = {} }
  return Object.fromEntries(backups.flatMap(({ id }) => {
    const label = versionLabel(raw?.[id])
    return label ? [[id, label]] : []
  }))
}

export function saveVersionLabel(storage, backups, id, value) {
  if (!backups.some(backup => backup.id === id)) throw new Error('Bản lưu này không còn trong danh sách.')
  const labels = readVersionLabels(storage, backups)
  const label = versionLabel(value)
  if (label) labels[id] = label
  else delete labels[id]
  if (Object.keys(labels).length) storage.setItem(LABEL_KEY, JSON.stringify(labels))
  else storage.removeItem(LABEL_KEY)
  return labels
}
