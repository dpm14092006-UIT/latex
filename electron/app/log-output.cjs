const { appendFileSync, mkdirSync, renameSync, statSync } = require('node:fs')
const { join } = require('node:path')
const { format } = require('node:util')

const MAX_ENTRY_CHARS = 8_000

/**
 * Logging must never stop the app. When whoever started it (a terminal, a test
 * runner) closes the output pipe, the next write emits EPIPE, which Electron
 * would otherwise show as an uncaught exception.
 */
function ignoreClosedLogOutput(streams = [process.stdout, process.stderr]) {
  for (const stream of streams) stream.on('error', error => { if (error.code !== 'EPIPE') throw error })
}

// Errors can carry document text: a LaTeX log in an own property, a piece of
// the input in a JSON SyntaxError. Keep only what locates the fault.
function describe(value) {
  if (!(value instanceof Error)) return value
  const frames = String(value.stack).split('\n').filter(line => /^\s+at /.test(line))
  const cause = value.cause instanceof Error ? ` (${describe(value.cause)})` : ''
  return [`${value.name}${value.code ? ` ${value.code}` : ''}${value instanceof SyntaxError ? '' : `: ${value.message}`}${cause}`, ...frames].join('\n')
}

/**
 * An installed app has no terminal, so its warnings and errors also go to
 * main.log in `directory`, with `files - 1` older files kept beside it.
 */
function keepErrorLog(directory, { target = console, maxBytes = 1024 * 1024, files = 3, now = () => new Date() } = {}) {
  const path = join(directory, 'main.log')
  const numbered = index => index ? `${path}.${index}` : path
  function write(level, values) {
    try {
      mkdirSync(directory, { recursive: true, mode: 0o700 })
      if ((statSync(path, { throwIfNoEntry: false })?.size ?? 0) >= maxBytes) {
        for (let index = files - 1; index > 0; index--) {
          if (statSync(numbered(index - 1), { throwIfNoEntry: false })) renameSync(numbered(index - 1), numbered(index))
        }
      }
      appendFileSync(path, `${now().toISOString()} ${level} ${format(...values.map(describe)).slice(0, MAX_ENTRY_CHARS)}\n`, { mode: 0o600 })
    } catch { /* A full or read-only disk must not stop the app. */ }
  }
  for (const level of ['error', 'warn']) {
    const print = target[level].bind(target)
    target[level] = (...values) => { write(level, values); print(...values) }
  }
}

module.exports = { ignoreClosedLogOutput, keepErrorLog }
