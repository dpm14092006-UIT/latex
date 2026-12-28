// The updater of the Electron app replaces an installed app with the Tauri one
// from its DMG, as on the machine of a user. The new app then starts, saves and
// ends. It uses the data folder of the user, so only for CI.
import assert from 'node:assert/strict'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readdirSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

if (process.platform !== 'darwin' || process.env.CI !== 'true') throw new Error('Chỉ chạy trên máy macOS của CI: bài thử này mở app bằng hồ sơ thật.')
const require = createRequire(import.meta.url)
const pkg = require('../../package.json')
const root = fileURLToPath(new URL('../..', import.meta.url))
const name = pkg.build.productName, file = `Viet-Latex-Studio-${pkg.version}-universal.dmg`
const image = join(root, 'artifacts', 'tauri-package', file)
const old = '0.0.1'

if (process.argv[2] === 'update') {
  // In the place of the Electron app, which must end before it is replaced.
  const [place, directory] = process.argv.slice(3)
  const { createUpdater } = require('../../electron/app/updater.cjs')
  const bytes = await readFile(image)
  const address = `https://github.com/dpm14092006-UIT/latex/releases/download/v${pkg.version}/${file}`
  const release = { tag_name: `v${pkg.version}`, assets: [{ name: file, size: bytes.length, browser_download_url: address }, { name: `${file}.sha256`, browser_download_url: `${address}.sha256` }] }
  let quit
  const updater = createUpdater({
    directory, currentVersion: old, requestQuit: () => quit(), onQuit: callback => { quit = callback; return () => {} },
    app: { isPackaged: true, getPath: kind => kind === 'exe' ? join(place, 'Contents', 'MacOS', name) : join(homedir(), 'Library', 'Application Support') },
    fetch: async url => new Response(url === address ? bytes : url.startsWith(address) ? `${createHash('sha256').update(bytes).digest('hex')}  ${file}\n` : JSON.stringify(release)),
  })
  await updater.check({ manual: true })
  await updater.download()
  await updater.install()
  process.exit()
}

const running = place => spawnSync('/usr/bin/pgrep', ['-f', join(place, 'Contents', 'MacOS', name)], { encoding: 'utf8' }).stdout.trim().split('\n').filter(Boolean).map(Number)
const until = async (what, find, seconds = 90) => {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await wait(500)) {
    const found = await find()
    if (found) return found
  }
  throw new Error(`${what}: quá ${seconds} giây`)
}
try {
  const applications = await mkdtemp(join(tmpdir(), 'vietlatex-apps-')), place = join(applications, `${name}.app`)
  await mkdir(join(place, 'Contents', 'MacOS'), { recursive: true })
  await writeFile(join(place, 'Contents', 'Info.plist'), `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>${pkg.build.appId}</string><key>CFBundleShortVersionString</key><string>${old}</string></dict></plist>`)
  const directory = await mkdtemp(join(tmpdir(), 'vietlatex-updates-'))
  const profile = join(homedir(), 'Library', 'Application Support', pkg.name)
  assert.ok(!existsSync(profile), 'máy thử phải chưa từng mở app')
  const update = spawn(process.execPath, [fileURLToPath(import.meta.url), 'update', place, directory], { stdio: 'inherit' })
  assert.equal(await new Promise(done => update.once('exit', done)), 0)

  const [id] = await until('mở app mới', () => { const ids = running(place); return ids.length && ids })
  console.log(await readFile(join(directory, 'install.log'), 'utf8'))
  const contents = join(place, 'Contents'), program = join(contents, 'MacOS', name)
  const read = key => execFileSync('/usr/libexec/PlistBuddy', ['-c', `Print :${key}`, join(contents, 'Info.plist')], { encoding: 'utf8' }).trim()
  assert.deepEqual(['CFBundleIdentifier', 'CFBundleShortVersionString', 'LSMinimumSystemVersion'].map(read), [pkg.build.appId, pkg.version, '26.0'])
  execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', place])
  for (const binary of [program, join(contents, 'Resources/pandoc/pandoc'), join(contents, 'Resources/tex/bin/universal-darwin/xetex')]) {
    for (const arch of ['x86_64', 'arm64']) execFileSync('/usr/bin/lipo', [binary, '-verify_arch', arch])
  }
  // Only a page that runs writes the documents.
  await until('app ghi dữ liệu', () => existsSync(profile) && readdirSync(profile).some(entry => entry.endsWith('.db')))
  await wait(3000)
  process.kill(id, 'SIGTERM')
  await until('app thoát', () => !running(place).length, 30)
  console.log(readdirSync(profile).join(', '))
  const logs = join(profile, 'logs')
  for (const entry of existsSync(logs) ? readdirSync(logs) : []) {
    const text = await readFile(join(logs, entry), 'utf8')
    assert.equal(text.trim(), '', `nhật ký có lỗi: ${text}`)
  }
  assert.deepEqual(readdirSync(applications), [`${name}.app`], 'không còn bản tạm')
  console.log('Cập nhật macOS đạt: bộ cập nhật Electron thay app bằng bản Tauri, app mới mở, ghi dữ liệu và thoát.')
} catch (error) {
  // Readable without signing in to GitHub.
  console.log(`::error::${String(error?.stack ?? error).replaceAll('%', '%25').replaceAll('\n', '%0A').slice(0, 3000)}`)
  throw error
}
