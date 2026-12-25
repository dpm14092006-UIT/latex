const clock = value => new Date(value).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })
const startOfDay = value => new Date(value).setHours(0, 0, 0, 0)

/** "Hôm nay", "Hôm qua", or the weekday and date. */
export function historyDay(value, now = Date.now()) {
  const days = Math.round((startOfDay(now) - startOfDay(value)) / 86_400_000)
  if (days === 0) return 'Hôm nay'
  if (days === 1) return 'Hôm qua'
  const date = new Date(value), year = date.getFullYear() !== new Date(now).getFullYear()
  const text = date.toLocaleDateString('vi-VN', { weekday: 'long', day: 'numeric', month: 'numeric', ...(year && { year: 'numeric' }) })
  return text.charAt(0).toLocaleUpperCase('vi') + text.slice(1)
}

export const historyClock = clock
export const historyTime = (value, now) => `${clock(value)}, ${historyDay(value, now).replace(/^./u, letter => letter.toLocaleLowerCase('vi'))}`
export const formatSize = bytes => bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toLocaleString('vi-VN', { maximumFractionDigits: 1 })} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`
