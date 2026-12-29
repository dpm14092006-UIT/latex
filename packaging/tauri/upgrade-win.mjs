// Installs the released version, the Tauri app over it, the Electron app of this
// tree over that, and the Tauri app again; then removes it. The documents stay.
// An older Tauri app also updates itself to what is released. The Electron app
// and that older one take part only when they were built.
// It uses the data folder and the registry of the user, so only for CI.
/* global window */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readdirSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { tellCi } from '../../tests/support/ci-error.mjs'
import { launchTauri } from '../../tests/support/tauri-app.mjs'
import { OLDER } from './older.mjs'

if (process.platform !== 'win32' || process.env.CI !== 'true') throw new Error('Chỉ chạy trên máy Windows của CI: bài thử này cài và gỡ app thật.')
const pkg = createRequire(import.meta.url)('../../package.json')
const root = fileURLToPath(new URL('../..', import.meta.url))
const name = pkg.build.productName, file = `Viet-Latex-Studio-${pkg.version}-Setup.exe`
const profile = join(process.env.APPDATA, pkg.name)
const powershell = command => {
  const env = { ...process.env }
  delete env.PSModulePath
  return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], { encoding: 'utf8', env }).trim()
}
const list = text => text ? [JSON.parse(text)].flat() : []
// A new Windows does not have the key yet.
const entries = () => list(powershell(`$key = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall'; if (Test-Path $key) { Get-ItemProperty $key\\* | Where-Object DisplayName -like '${name}*' | Select-Object DisplayName, DisplayVersion, UninstallString | ConvertTo-Json -Compress }`))
const running = () => list(powershell(`Get-CimInstance Win32_Process -Filter "Name='${name}.exe'" | Select-Object ProcessId, ParentProcessId, ExecutablePath | ConvertTo-Json -Compress`))
const until = async (what, find, seconds = 60) => {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await wait(500)) {
    const found = await find()
    if (found) return found
  }
  throw new Error(`${what}: quá ${seconds} giây`)
}
const folder = () => /^"(.+)\\[^\\]+"/.exec(entries()[0].UninstallString)[1]
const close = async () => {
  const ids = running()
  const main = ids.find(one => !ids.some(other => other.ProcessId === one.ParentProcessId))
  execFileSync('taskkill', ['/PID', String(main.ProcessId)])
  await until('đóng app', () => running().length === 0, 30)
  // The engine ends after the app; one still there would serve the next start with its old arguments.
  await until('đóng WebView2', () => !powershell('Get-Process msedgewebview2 -ErrorAction Ignore | Select-Object -First 1 Id; exit 0'), 60)
}

/** Runs an installer as the updater does; it must start the app again. */
async function install(path, isTauri, version = pkg.version) {
  const started = Date.now()
  execFileSync(path, ['/S', '--updated', '--force-run'], { timeout: 240_000 })
  const [entry, ...others] = entries()
  assert.deepEqual(others, [], 'chỉ một mục gỡ cài')
  assert.equal(entry.DisplayVersion, version)
  const files = readdirSync(folder())
  assert.equal(files.includes('ffmpeg.dll'), !isTauri, files.join(', '))
  assert.equal(existsSync(join(folder(), 'resources', 'app.asar')), !isTauri)
  assert.equal(existsSync(join(folder(), 'resources', 'dist', 'index.html')), isTauri)
  assert.ok(files.includes(`Uninstall ${name}.exe`))
  await until('mở lại app', () => running().some(({ ExecutablePath: program }) => program.toLowerCase() === join(folder(), `${name}.exe`).toLowerCase()))
  console.log(`${isTauri ? 'Tauri' : 'Electron'}: cài trong ${Math.round((Date.now() - started) / 1000)} giây vào ${folder()}`)
  // Until it shows its window, asking it to close does nothing.
  await wait(8000)
  await close()
}
/** Checks what was written before and writes some more. */
async function visit(before, add, leave) {
  const app = await launchTauri(profile, { program: join(folder(), `${name}.exe`), env: { VIETLATEX_DISABLE_UPDATE_CHECK: 'true' } })
  const { page } = app
  try {
    const editor = page.locator('.tiptap')
    await editor.waitFor()
    if (before) await editor.filter({ hasText: before }).waitFor()
    await editor.press('Control+End')
    await page.keyboard.type(add)
    const environment = await page.evaluate(() => window.desktopAPI.environment())
    assert.equal(environment.word.available, true, JSON.stringify(environment))
    assert.equal(environment.version, entries()[0].DisplayVersion)
    if (leave) await leave(app)
    await close()
  } finally { if (app.child.exitCode === null) app.child.kill() }
}

/** Presses the buttons of the app: check, download, install. It ends, and the new version starts. */
async function updateItself({ page, exited, output }) {
  // Machines of CI share an address, and GitHub limits how often one may ask.
  const found = await until('tìm thấy bản phát hành', async () => {
    const status = await page.evaluate(() => window.desktopAPI.updates.check())
    console.log(status.status, status.version ?? status.error ?? '')
    return status.status === 'available' ? status : wait(20_000)
  }, 600)
  assert.ok(found.canInstall && found.downloadable, JSON.stringify(found))
  const ready = await page.evaluate(() => window.desktopAPI.updates.download())
  assert.equal(ready.status, 'ready')
  await page.evaluate(() => { void window.desktopAPI.updates.install() })
  assert.equal(await exited, 0, output())
  await until('cài bản mới', () => entries()[0]?.DisplayVersion === found.version, 180)
  await until('mở bản mới', () => running().length, 60)
  console.log(`App tự cập nhật từ ${OLDER} lên ${found.version}.`)
  await wait(8000)
}

try {
  assert.ok(!existsSync(profile) && !entries().length, 'máy thử phải chưa từng cài app')
  const downloads = join(root, 'artifacts', 'released')
  await mkdir(downloads, { recursive: true })
  const from = `https://github.com/dpm14092006-UIT/latex/releases/download/v0.10.0/Viet-Latex-Studio-0.10.0-Setup.exe`
  const [bytes, sum] = await Promise.all([fetch(from).then(answer => answer.arrayBuffer()), fetch(`${from}.sha256`).then(answer => answer.text())])
  assert.equal(createHash('sha256').update(new Uint8Array(bytes)).digest('hex'), sum.slice(0, 64))
  const released = join(downloads, 'released.exe')
  await writeFile(released, new Uint8Array(bytes))
  const tauri = join(root, 'artifacts', 'tauri-package', file), electron = join(root, 'artifacts', 'win-package', file)
  const older = join(root, 'artifacts', 'tauri-package', `Viet-Latex-Studio-${OLDER}-Setup.exe`)

  await install(released, false, '0.10.0')
  await visit('', 'Bản đã phát hành ế.')
  const place = folder()
  await install(tauri, true)
  await visit('Bản đã phát hành ế.', ' Tauri ộ.')
  if (existsSync(electron)) {
    await install(electron, false)
    await visit('Bản đã phát hành ế. Tauri ộ.', ' Quay lại ữ.')
    await install(tauri, true)
    await visit('Bản đã phát hành ế. Tauri ộ. Quay lại ữ.', '')
  } else console.log('Bỏ qua lượt quay lại Electron: chưa dựng.')
  if (existsSync(older)) {
    await install(older, true, OLDER)
    await visit('Tauri ộ.', ' Tự cập nhật ự.', updateItself)
    assert.notEqual(entries()[0].DisplayVersion, OLDER)
    await visit('Tự cập nhật ự.', '')
    await install(tauri, true)
    await visit('Tự cập nhật ự.', '')
  } else console.log('Bỏ qua lượt tự cập nhật: chưa dựng bản cũ hơn.')
  assert.equal(folder(), place, 'cùng một thư mục cài')

  const link = join(process.env.APPDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs', `${name}.lnk`)
  assert.ok(existsSync(link))
  execFileSync(join(place, `Uninstall ${name}.exe`), ['/S', '/currentuser'])
  await until('gỡ app', () => !entries().length && !existsSync(join(place, `${name}.exe`)) && !existsSync(link))
  assert.ok(existsSync(profile), 'gỡ app không xóa tài liệu')
  console.log('Nâng cấp Windows đạt: bản đã phát hành → Tauri → Electron → Tauri → gỡ; tài liệu còn nguyên.')
} catch (error) {
  tellCi(error)
  throw error
}
