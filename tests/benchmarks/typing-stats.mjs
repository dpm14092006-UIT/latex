function middleValue(sorted) {
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

export const median = values => middleValue(values.toSorted((a, b) => a - b))

export function typingStats(times) {
  const sorted = times.toSorted((a, b) => a - b)
  return { medianMs: middleValue(sorted), p95Ms: sorted[Math.ceil(sorted.length * 0.95) - 1], slowMs: sorted.at(-3) }
}
