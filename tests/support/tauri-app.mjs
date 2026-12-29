import { execFileSync, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createServer } from 'node:net'
import { basename } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

const root = fileURLToPath(new URL('../..', import.meta.url))
const ending = process.platform === 'win32' ? '.exe' : ''
export const appProgram = process.env.VIETLATEX_TEST_APP_EXE || `${root}rust/target/debug/vietlatex-app${ending}`

async function freePort() {
  const server = createServer()
  await new Promise(done => server.listen(0, '127.0.0.1', done))
  const { port } = server.address()
  await new Promise(done => server.close(done))
  return port
}

/** With the rights of an administrator, which CI has, WebView2 takes the port only from a policy. */
export function allowPort(program, port) {
  if (process.env.CI === 'true') execFileSync('reg', ['add', 'HKLM\\SOFTWARE\\Policies\\Microsoft\\Edge\\WebView2\\AdditionalBrowserArguments', '/v', basename(program), '/d', `--remote-debugging-port=${port}`, '/f'])
}

/** Starts the app of rust/app with its own data folder and connects to its page (Windows only). */
export async function launchTauri(profile, { env = {}, program = appProgram } = {}) {
  if (!existsSync(program)) throw new Error(`Build the app first: cargo build -p vietlatex-app (${program})`)
  const port = await freePort()
  allowPort(program, port)
  const started = performance.now()
  // The Electron app takes the port as an argument.
  const child = spawn(program, [`--remote-debugging-port=${port}`], {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, VIETLATEX_APP_PATH: root, VIETLATEX_USER_DATA: profile, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}`, ...env },
  })
  let output = ''
  for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { output += chunk })
  const exited = new Promise(done => child.once('exit', code => done(code)))
  // Connecting while the first page is still being opened can wait forever.
  const address = `http://127.0.0.1:${port}`
  let listed = 'nothing answers on the port'
  const isListed = () => fetch(`${address}/json/list`).then(list => list.text()).then(list => { listed = list; return list.includes('"title": "VietLaTeX Studio"') }, () => false)
  while (!await isListed()) {
    if (child.exitCode !== null) throw new Error(`The app ended (${child.exitCode}): ${output}`)
    // The first start on a new machine of CI can take long; one that never ends is a fault of the app.
    if (performance.now() - started > 90_000) { child.kill(); throw new Error(`No page after 90 s: ${output} ${listed}`) }
    await new Promise(done => setTimeout(done, 25))
  }
  if (performance.now() - started > 15_000) console.log(`Slow start: ${Math.round((performance.now() - started) / 1000)} s.`)
  const browser = await chromium.connectOverCDP(address, { timeout: 15_000 }).catch(error => { child.kill(); throw error })
  const context = browser.contexts()[0]
  const isPage = page => page.url().includes('/index.html')
  const page = context.pages().find(isPage) ?? await context.waitForEvent('page', isPage)
  return { child, browser, context, page, started, exited, output: () => output }
}
