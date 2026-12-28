// The installers of the Tauri app are those of the Electron app around another
// folder: names, registry keys, flags and the uninstaller stay the same, so each
// installs over the other.
const { join } = require('node:path')

const isWindows = process.platform === 'win32'
const base = require(isWindows ? '../win/electron-builder.config.cjs' : '../mac/electron-builder.config.cjs')

module.exports = {
  ...base,
  ...(isWindows && { nsis: { ...base.nsis, include: join(__dirname, 'webview2.nsh') } }),
  directories: { output: join(__dirname, '../..', 'artifacts', 'tauri-package') },
}
