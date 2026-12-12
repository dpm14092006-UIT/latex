const { execFile } = require('node:child_process')
const { mkdirSync, readFileSync, renameSync, writeFileSync } = require('node:fs')
const { dirname, join } = require('node:path')

// Grammarly, Superhuman and similar tools read other apps through the system
// accessibility API. Chromium then mirrors every paragraph and formula of the
// manuscript into the main process and answers their queries on its UI thread:
// on a 400-paragraph document that froze the window for up to 25 seconds
// ("Not Responding"). Electron cannot switch this off once it is running, so it
// is decided before startup: off by default, on for screen reader users.
const SETTINGS_FILE = 'accessibility.json'
const WINDOWS_READERS = new Set(['narrator.exe', 'nvda.exe', 'jfw.exe'])

function readAccessibilityEnabled(directory) {
  try { return JSON.parse(readFileSync(join(directory, SETTINGS_FILE), 'utf8'))?.enabled === true } catch (error) {
    if (error.code !== 'ENOENT') console.error('Không đọc được cấu hình trợ năng:', error)
    return false
  }
}

function writeAccessibilityEnabled(directory, enabled) {
  const path = join(directory, SETTINGS_FILE)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(`${path}.tmp`, JSON.stringify({ version: 1, enabled: enabled === true }), { mode: 0o600 })
  renameSync(`${path}.tmp`, path)
}

const runTool = (file, args) => new Promise((resolve, reject) => {
  execFile(file, args, { windowsHide: true, timeout: 10_000, maxBuffer: 8 * 1024 * 1024 }, (error, stdout) => error ? reject(error) : resolve(stdout))
})

async function detectScreenReader({ platform = process.platform, run = runTool, systemRoot = process.env.SystemRoot || 'C:\\Windows' } = {}) {
  try {
    if (platform === 'win32') {
      const list = await run(join(systemRoot, 'System32', 'tasklist.exe'), ['/fo', 'csv', '/nh'])
      return list.split(/\r?\n/).some(line => WINDOWS_READERS.has((/^"([^"]+)"/.exec(line)?.[1] || '').toLowerCase()))
    }
    if (platform === 'darwin') return Boolean((await run('/usr/bin/pgrep', ['-x', 'VoiceOver'])).trim())
  } catch (error) {
    // pgrep exits with 1 when nothing matches.
    if (!(platform === 'darwin' && error.code === 1)) console.error('Không kiểm tra được trình đọc màn hình:', error)
  }
  return false
}

module.exports = { detectScreenReader, readAccessibilityEnabled, writeAccessibilityEnabled }
