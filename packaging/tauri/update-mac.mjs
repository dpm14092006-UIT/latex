// An older Tauri app on macOS updates itself to what is released: it checks,
// downloads, replaces itself and starts the new version. Only for CI.
import assert from 'node:assert/strict'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { copyFile, mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { tellCi } from '../../tests/support/ci-error.mjs'
import { OLDER } from './older.mjs'

if (process.platform !== 'darwin' || process.env.CI !== 'true') throw new Error('Chỉ chạy trên máy macOS của CI: bài thử này mở app bằng hồ sơ thật.')
const pkg = createRequire(import.meta.url)('../../package.json')
const root = fileURLToPath(new URL('../..', import.meta.url)), name = pkg.build.productName

// What the page does; it tells of each step through a file the app saves.
const script = `;(async () => {
  if (window.top !== window) return
  const wait = time => new Promise(done => setTimeout(done, time))
  const tell = text => Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([text])), download: 'step ' + performance.now().toFixed(0) + '.txt' }).click()
  while (!document.querySelector('.tiptap')) await wait(200)
  const { updates } = window.desktopAPI
  try {
    let found
    for (let i = 0; i < 30; i++) {
      found = await updates.check()
      if (found.status === 'available') break
      tell(JSON.stringify(found))
      await wait(20000)
    }
    tell(JSON.stringify(found))
    tell(JSON.stringify(await updates.download()))
    tell(JSON.stringify(await updates.install()))
  } catch (error) { tell('failed: ' + error.message) }
})()`
try {
  const applications = await mkdtemp(join(tmpdir(), 'vietlatex-self-')), place = join(applications, `${name}.app`)
  execFileSync('/usr/bin/ditto', [join(root, 'artifacts/tauri-package/mac-universal', `${name}.app`), place])
  const contents = join(place, 'Contents'), program = join(contents, 'MacOS', name), plist = join(contents, 'Info.plist')
  const version = () => execFileSync('/usr/libexec/PlistBuddy', ['-c', 'Print :CFBundleShortVersionString', plist], { encoding: 'utf8' }).trim()
  await copyFile(join(root, 'rust/target/debug/vietlatex-app'), program)
  execFileSync('/usr/libexec/PlistBuddy', ['-c', `Set :CFBundleShortVersionString ${OLDER}`, plist])
  execFileSync('/usr/bin/codesign', ['--force', '--sign', '-', place])
  execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', place])
  const profile = await mkdtemp(join(tmpdir(), 'vietlatex-self-data-')), saves = join(profile, 'saves'), file = join(profile, 'script.js')
  await mkdir(saves)
  await writeFile(file, script)
  const app = spawn(program, [], { stdio: 'inherit', env: { ...process.env, VIETLATEX_USER_DATA: profile, VIETLATEX_TEST_SCRIPT: file, VIETLATEX_TEST_SAVE_FOLDER: saves, VIETLATEX_DISABLE_UPDATE_CHECK: 'true' } })
  const steps = async () => Promise.all((await readdir(saves)).sort((a, b) => parseInt(a.slice(5)) - parseInt(b.slice(5))).map(step => readFile(join(saves, step), 'utf8')))
  let code
  app.once('exit', (number, signal) => { code = number ?? signal })
  const started = Date.now()
  let told = []
  const seconds = () => Math.round((Date.now() - started) / 1000), times = []
  while (code === undefined && Date.now() - started < 25 * 60_000 && !told.some(step => step.startsWith('failed'))) {
    await wait(2000)
    const all = await steps()
    for (const step of all.slice(told.length)) times.push(`${seconds()} s: ${step.slice(0, 300)}`)
    told = all
  }
  times.push(`${seconds()} s: ${code ?? 'still open'}`)
  console.log(`::notice::${times.join(' | ').replaceAll('%', '%25').replace(/\s*\n\s*/g, ' ')}`)
  if (code !== 0) app.kill()
  assert.equal(code, 0, 'the app ends by itself')
  let running
  for (let i = 0; i < 240 && !running; i++) {
    await wait(500)
    running = version() !== OLDER && spawnSync('/usr/bin/pgrep', ['-f', program], { encoding: 'utf8' }).stdout.trim()
  }
  console.log(await readFile(join(profile, 'updates', 'install.log'), 'utf8'))
  assert.ok(running, `the new version runs: ${version()}`)
  execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', place])
  assert.deepEqual(await readdir(applications), [`${name}.app`], 'nothing of the update stays')
  const backups = join(homedir(), 'Library/Application Support/VietLatex Upgrade Backups')
  assert.ok((await readdir(backups)).some(entry => entry.endsWith(`-auto-${OLDER}`)), 'the replaced app is kept')
  await wait(5000)
  process.kill(Number(running.split('\n')[0]), 'SIGTERM')
  console.log(`App tự cập nhật từ ${OLDER} lên ${version()}.`)
} catch (error) {
  tellCi(error)
  throw error
}
