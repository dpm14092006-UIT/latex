// Checks the unpacked Windows app before an installer is published.
import assert from 'node:assert/strict'
import { access, readdir, readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'

const require = createRequire(import.meta.url)
const { extractFile, listPackage } = require('@electron/asar')
const pkg = require('../../package.json'), config = require('./electron-builder.config.cjs')
const app = join(config.directories.output, 'win-unpacked')
const asar = join(app, 'resources', 'app.asar')
for (const file of [`${pkg.build.productName}.exe`, 'resources/backend/vietlatex-backend.exe', 'resources/backend/vietlatex-store.exe', 'resources/backend/third-party-rust.md', 'resources/pandoc/pandoc.exe', 'resources/app.asar']) await access(join(app, file))
const packaged = JSON.parse(extractFile(asar, 'package.json').toString('utf8'))
// Renderer dependencies are already bundled by Vite. The desktop side only
// needs Electron, built-ins and the one service covered by package-closure.test.mjs.
const paths = listPackage(asar).map(name => name.replaceAll('\\', '/'))
assert.ok(!paths.some(name => name.includes('/node_modules/')), 'Duplicate renderer dependencies in app.asar')
assert.ok(!paths.some(name => /\/KaTeX_[^/]+\.(woff|ttf)$/.test(name)), 'Redundant KaTeX fallback fonts')
assert.ok(extractFile(asar, 'dist/third-party-licenses.md').length > 0, 'Missing renderer license notices')
for (const file of ['electron/storage/spellcheck-store.cjs', 'electron/integrations/gemini.cjs', 'src/services/spellcheck/SpellcheckSettings.js', 'dist/spellcheck/en-US.aff', 'dist/spellcheck/en-US.dic', 'dist/spellcheck/en-GB.aff', 'dist/spellcheck/en-GB.dic', 'dist/spellcheck/en-US.LICENSE.txt', 'dist/spellcheck/en-GB.LICENSE.txt', 'dist/spellcheck/nspell.LICENSE.txt', 'dist/spellcheck/vi-VN.aff', 'dist/spellcheck/vi-VN.dic', 'dist/spellcheck/vi-VN.LICENSE.txt', 'dist/spellcheck/manifest.json']) assert.ok(extractFile(asar, join(...file.split('/'))).length > 0, `${file} missing from app.asar`)
assert.equal(packaged.version, pkg.version, 'packaged app version must match package.json')
for (const file of ['electron/main.cjs', 'electron/app/updater.cjs', 'electron/platform/win/environment.cjs', 'dist/index.html']) assert.ok(extractFile(asar, join(...file.split('/'))), `${file} missing from app.asar`)
// Only the Chromium locales the interface uses (package.json build.electronLanguages).
assert.deepEqual((await readdir(join(app, 'locales'))).sort(), pkg.build.electronLanguages.map(name => `${name}.pak`).sort(), 'Unexpected Chromium locales')
for (const program of ['vietlatex-backend.exe', 'vietlatex-store.exe']) {
  const bytes = (await readFile(join(app, 'resources', 'backend', program))).toString('latin1')
  assert.ok(bytes.startsWith('MZ'), `${program} must be a Windows executable`)
  assert.doesNotMatch(bytes, /vcruntime\d+\.dll/i, `${program} needs a library that a new Windows does not have`)
}
console.log(`Windows package verified: ${app}`)
