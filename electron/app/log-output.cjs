/**
 * Logging must never stop the app. When whoever started it (a terminal, a test
 * runner) closes the output pipe, the next write emits EPIPE, which Electron
 * would otherwise show as an uncaught exception.
 */
function ignoreClosedLogOutput(streams = [process.stdout, process.stderr]) {
  for (const stream of streams) stream.on('error', error => { if (error.code !== 'EPIPE') throw error })
}

module.exports = { ignoreClosedLogOutput }
