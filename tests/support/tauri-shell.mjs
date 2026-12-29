// Runs a desktop test written for Electron against the app of rust/app (Windows):
//   node --import ./tests/support/tauri-shell.mjs tests/desktop/<name>.mjs
// `_electron.launch` starts that app instead, and what a test does in the main
// process of Electron is done here, as far as the tests need it.
import child_process, { execFileSync } from 'node:child_process'
import { copyFile, mkdir, mkdtemp, readdir, stat } from 'node:fs/promises'
import { syncBuiltinESMExports } from 'node:module'
import { join } from 'node:path'
import { _electron } from 'playwright'
import { allowPort, appProgram, launchTauri } from './tauri-app.mjs'
import { isAppPage } from './app-page.mjs'
import packageJson from '../../package.json' with { type: 'json' }

process.env.VIETLATEX_TEST_SHELL = 'tauri'
process.env.SHORTCUTS_DESKTOP_EXE = appProgram

// Tests that start a program themselves tell it the port as Electron takes it.
const { spawn } = child_process
child_process.spawn = (program, args, options) => {
  const port = Array.isArray(args) && args.find(argument => argument.startsWith?.('--remote-debugging-port='))
  if (!port || options.env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS) return spawn(program, args, options)
  const { VIETLATEX_TEST_HIDE_WINDOW: _hidden, ...env } = options.env
  allowPort(appProgram, port.split('=')[1])
  return spawn(appProgram, [], { ...options, windowsHide: false, env: { ...env, VIETLATEX_APP_PATH: process.cwd(), WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: args.filter(argument => argument.startsWith('--')).join(' ') } })
}
syncBuiltinESMExports()

_electron.launch = async ({ env }) => {
  const profile = env.VIETLATEX_USER_DATA
  await mkdir(profile, { recursive: true })
  const saves = await mkdtemp(join(profile, 'saves-'))
  // An engine that shows nothing does not draw either, so the window is shown.
  const { VIETLATEX_TEST_HIDE_WINDOW: _hidden, ...rest } = env
  const { child, browser, context, page, exited } = await launchTauri(profile, { env: { ...rest, VIETLATEX_TEST_SAVE_FOLDER: saves } })
  const quit = () => { if (child.exitCode === null) execFileSync('taskkill', ['/PID', String(child.pid)], { stdio: 'ignore' }) }
  // The Electron app prints each compile; here the request itself is seen.
  page.on('request', request => { if (request.postDataBuffer()?.subarray(0, 64).includes('"latex:compile"')) child.stdout.emit('data', '[compile]\n') })

  // Files the app wrote go where the test wants them.
  const downloads = new Set(), seen = new Map()
  const dialog = {}
  const watch = setInterval(async () => {
    for (const name of await readdir(saves).catch(() => [])) {
      const path = join(saves, name), file = await stat(path).catch(() => null)
      if (!file || seen.get(name) === file.mtimeMs) continue
      seen.set(name, file.mtimeMs)
      if (name.endsWith('.pdf') && dialog.showSaveDialog) { await copyFile(path, (await dialog.showSaveDialog()).filePath); continue }
      for (const told of downloads) {
        let target
        const done = []
        told(null, { getFilename: () => name, setSavePath: to => { target = to }, once: (_event, callback) => done.push(callback) })
        await copyFile(path, target)
        for (const callback of done) callback(null, 'completed')
      }
    }
  }, 50)
  void exited.then(() => clearInterval(watch))

  const window = { hide() {}, close: quit, getTitle: () => `VietLaTeX Studio ${packageJson.version}`, webContents: { setBackgroundThrottling() {}, getURL: () => page.url() } }
  const electron = {
    app: { quit, getPath: () => profile, getVersion: () => packageJson.version },
    BrowserWindow: { getAllWindows: () => [window] },
    session: { defaultSession: { on: (_event, callback) => downloads.add(callback) } },
    dialog,
  }
  return {
    firstWindow: async () => page,
    windows: () => context.pages().filter(isAppPage),
    process: () => child,
    evaluate: async (work, argument) => work(electron, argument),
    close: async () => { quit(); await exited; await browser.close().catch(() => {}) },
  }
}
