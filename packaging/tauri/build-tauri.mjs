// Builds the app of rust/app and its installer into artifacts/tauri-package.
//   node packaging/tauri/build-tauri.mjs [--dir]
import { spawn } from 'node:child_process'
import { access, chmod, copyFile, cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { rustLicences } from '../../scripts/rust-licences.mjs'

const require = createRequire(import.meta.url)
const pkg = require('../../package.json'), config = require('./electron-builder.config.cjs')
const root = fileURLToPath(new URL('../..', import.meta.url))
const isWindows = process.platform === 'win32'
if (!isWindows && process.platform !== 'darwin') throw new Error('Tạo bộ cài trên Windows hoặc macOS.')
if (!isWindows && process.env.CSC_LINK) throw new Error('Bộ cài Tauri chưa hỗ trợ ký Developer ID; bỏ CSC_LINK để ký cục bộ.')
const name = pkg.build.productName
const run = (command, args, options) => new Promise((resolve, reject) => {
  const child = spawn(command, args, { cwd: root, stdio: 'inherit', windowsHide: true, ...options })
  child.once('error', reject)
  child.once('exit', (code, signal) => code === 0 ? resolve() : reject(new Error(`${command} thất bại (${code ?? signal}).`)))
})
const node = (script, args = [], env = process.env) => run(process.execPath, [join(root, script), ...args], { env })
const need = async (file, script) => { try { await access(join(root, file)) } catch { await node(script) } }

const target = join(root, 'rust', 'target')
const cargo = args => run(process.env.CARGO_BINARY || 'cargo', ['build', '--release', '--locked', '-p', 'vietlatex-app', ...args], { cwd: join(root, 'rust'), env: { ...process.env, CARGO_TARGET_DIR: target } })
await need(isWindows ? 'tools/pandoc/pandoc.exe' : 'tools/pandoc/pandoc', `packaging/${isWindows ? 'win' : 'mac'}/setup-pandoc.mjs`)
if (isWindows) await need('tools/webview2/MicrosoftEdgeWebview2Setup.exe', 'packaging/tauri/setup-webview2.mjs')
else await node('packaging/mac/setup-tex.mjs')
await node('node_modules/vite/bin/vite.js', ['build'], { ...process.env, BUILD_DESKTOP_APP: 'true' })

const output = config.directories.output
const app = isWindows ? join(output, 'win-unpacked') : join(output, 'mac-universal', `${name}.app`)
await rm(app, { recursive: true, force: true })
const resources = isWindows ? join(app, 'resources') : join(app, 'Contents', 'Resources')
await mkdir(resources, { recursive: true })
if (isWindows) {
  await cargo([])
  await copyFile(join(target, 'release', 'vietlatex-app.exe'), join(app, `${name}.exe`))
} else {
  const targets = ['x86_64-apple-darwin', 'aarch64-apple-darwin']
  await run('rustup', ['target', 'add', ...targets], { cwd: join(root, 'rust') })
  for (const arch of targets) await cargo(['--target', arch])
  const program = join(app, 'Contents', 'MacOS', name)
  await mkdir(join(app, 'Contents', 'MacOS'))
  await run('/usr/bin/lipo', ['-create', ...targets.map(arch => join(target, arch, 'release', 'vietlatex-app')), '-output', program])
  await chmod(program, 0o755)
  await copyFile(config.mac.icon, join(resources, 'app-icon.icns'))
  const entries = {
    CFBundleDevelopmentRegion: 'vi', CFBundleExecutable: name, CFBundleIconFile: 'app-icon.icns', CFBundleIdentifier: pkg.build.appId,
    CFBundleInfoDictionaryVersion: '6.0', CFBundleName: name, CFBundleDisplayName: name, CFBundlePackageType: 'APPL',
    CFBundleShortVersionString: pkg.version, CFBundleVersion: pkg.version, LSApplicationCategoryType: config.mac.category,
    LSMinimumSystemVersion: config.mac.minimumSystemVersion, NSPrincipalClass: 'NSApplication',
  }
  const text = Object.entries(entries).map(([key, value]) => `  <key>${key}</key><string>${value}</string>\n`).join('')
  await writeFile(join(app, 'Contents', 'Info.plist'), `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
${text}  <key>CFBundleLocalizations</key><array><string>vi</string><string>en</string></array>
  <key>NSHighResolutionCapable</key><true/>
</dict></plist>
`)
  // Relative links stay: absolute ones would point to the build machine.
  await cp(join(root, 'tools', 'tex'), join(resources, 'tex'), { recursive: true, verbatimSymlinks: true, filter: source => !source.includes('/tlpkg/backups/') })
}
await cp(join(root, 'dist'), join(resources, 'dist'), { recursive: true })
await cp(join(root, 'tools', 'pandoc'), join(resources, 'pandoc'), { recursive: true, filter: source => isWindows ? /^(pandoc(\.exe)?|COPYING.*|COPYRIGHT.*|provenance\.json)$/.test(basename(source)) : !source.endsWith('.exe') })
await writeFile(join(resources, 'third-party-rust.md'), await rustLicences(['vietlatex-app']))
if (!isWindows) await require('../mac/sign-mac.cjs')({ app, platform: 'darwin', identity: '-', optionsForFile: async () => ({ hardenedRuntime: true, entitlements: config.mac.entitlements }) })

if (isWindows && /vcruntime\d+\.dll/i.test(await readFile(join(app, `${name}.exe`), 'latin1'))) throw new Error('App cần thư viện C mà Windows mới cài không có.')
if (!process.argv.includes('--dir')) {
  await node('node_modules/electron-builder/cli.js', ['--config', join('packaging', 'tauri', 'electron-builder.config.cjs'), '--prepackaged', app, ...(isWindows ? ['--win', 'nsis', '--x64'] : ['--mac', 'dmg', '--universal']), '--publish', 'never'])
}
console.log(`Tauri package: ${output}`)
