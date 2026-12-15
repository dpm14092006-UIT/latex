// The packaged renderer reads uncompressed JavaScript from the local ASAR.
// The five chunks loaded by index.html total about 1.61 MB in the baseline.
const maxEntryBytes = 1_800_000

export const rendererEntryBudget = {
  name: 'renderer-entry-budget',
  apply: 'build',
  enforce: 'post',
  generateBundle: { order: 'post', handler: checkEntryBytes },
}

function checkEntryBytes(_options, bundle) {
  for (const entry of Object.values(bundle)) {
    if (entry.type !== 'chunk' || !entry.isEntry) continue
    const pending = [entry]
    const visited = new Set()
    let bytes = 0
    while (pending.length) {
      const chunk = pending.pop()
      if (visited.has(chunk.fileName)) continue
      visited.add(chunk.fileName)
      bytes += Buffer.byteLength(chunk.code)
      for (const dependency of chunk.imports) {
        if (bundle[dependency]?.type === 'chunk') pending.push(bundle[dependency])
      }
    }
    const summary = `${entry.fileName} and its static imports: ${bytes}/${maxEntryBytes} bytes (${visited.size} JS chunks)`
    if (bytes > maxEntryBytes) this.error(summary)
    this.info(summary)
  }
}
