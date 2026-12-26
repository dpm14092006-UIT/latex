// Opening and saving in the real app, on a temporary profile with the shape of
// a real one: 10 documents, 32 pictures, 15 MB.
//   node scripts/build-desktop.mjs; node tests/benchmarks/workspace-desktop-bench.mjs [--app=<other checkout>] [--edits=20] [--blocks=<in the open document>] [--documents=10]
import { _electron as electron } from 'playwright'
import { execFileSync, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createProject, createTask } from '../../src/services/workspace/WorkspaceData.js'

const option = (name, fallback) => process.argv.find(item => item.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback
const application = resolve(option('app', '.')), edits = Number(option('edits', 20))
const median = list => list.toSorted((a, b) => a - b)[Math.floor(list.length / 2)]
const round = value => Math.round(value * 10) / 10
const words = 'Phương trình vi phân mô tả sự thay đổi của hệ theo thời gian và được dùng rộng rãi trong vật lý'.split(' ')
const paragraph = index => ({ type: 'paragraph', content: [{ type: 'text', text: Array.from({ length: 60 }, (_, word) => words[(index * 7 + word) % words.length]).join(' ') }] })
// Real PNG headers, so the store takes them out as pictures.
const picture = () => ({ type: 'imageBlock', attrs: { src: `data:image/png;base64,${Buffer.concat([Buffer.from('89504e470d0a1a0a0000000d49484452000002000000010008020000', 'hex'), randomBytes(345_000)]).toString('base64')}`, caption: 'Hình đo' } })
const tasks = Array.from({ length: Number(option('documents', 10)) }, (_, number) => {
  const task = createTask(`Tài liệu ${number + 1}`)
  const pictures = number === 0 ? 4 : number < 5 ? 4 : number < 9 ? 3 : 0
  task.document = { type: 'doc', content: [...Array.from({ length: number === 0 ? Number(option('blocks', 120)) : 120 }, (_, index) => paragraph(index)), ...Array.from({ length: pictures }, picture)] }
  return task
})
const project = createProject('Đo lưu', tasks[0])
project.tasks = tasks
project.activeTaskId = tasks[0].id

// Bytes written and memory of the main process and the programs it started.
function processes(pid) {
  if (process.platform !== 'win32') return []
  const command = `Get-CimInstance Win32_Process -Filter "ProcessId=${pid} or ParentProcessId=${pid}" | Select-Object ProcessId,Name,CommandLine,WriteTransferCount,PrivatePageCount,WorkingSetSize | ConvertTo-Json`
  return JSON.parse(execFileSync('powershell', ['-NoProfile', '-Command', command], { encoding: 'utf8' })).map(item => ({
    role: item.Name.startsWith('vietlatex-store') ? 'store' : item.ProcessId === pid ? 'main' : /--type=renderer/.test(item.CommandLine) ? 'page' : 'other',
    written: item.WriteTransferCount, privateMB: round(item.PrivatePageCount / 1048576), residentMB: round(item.WorkingSetSize / 1048576),
  }))
}

const userData = await mkdtemp(join(tmpdir(), 'vietlatex-save-bench-'))
const env = { ...process.env, VIETLATEX_USER_DATA: userData, VIETLATEX_TEST_PACKAGED_RENDERER: 'true', VIETLATEX_TEST_HIDE_WINDOW: 'true', VIETLATEX_DISABLE_UPDATE_CHECK: 'true' }
delete env.ELECTRON_RUN_AS_NODE
let running
// Playwright starts Electron through another process, so ending that one alone
// leaves the app open. A stuck run ends itself: killed from outside, this
// script could not close anything.
function stop() {
  if (!running || running.exitCode !== null) return
  if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(running.pid), '/T', '/F'], { windowsHide: true })
  else running.kill('SIGKILL')
}
const watchdog = setTimeout(() => { console.error('Quá thời gian, đóng app.'); stop(); process.exit(1) }, Number(option('limit', 90)) * 1000)
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { stop(); process.exit(1) })
const launch = async () => {
  const started = performance.now()
  const app = await electron.launch({ args: [application], cwd: application, env, timeout: 60_000 })
  running = app.process()
  await app.evaluate(({ app }) => app.on('render-process-gone', (_event, _contents, details) => console.error('page gone', details)))
  running.stderr.on('data', text => { if (/page gone/.test(text)) console.error(String(text)) })
  const page = await app.firstWindow()
  await page.locator('.tiptap').waitFor({ timeout: 60_000 })
  return { app, page, openedMs: Math.round(performance.now() - started) }
}
const close = async app => {
  const child = app.process(), started = performance.now()
  const gone = new Promise(done => child.once('exit', done))
  await app.evaluate(({ app }) => app.quit()).catch(() => {})
  await gone
  return Math.round(performance.now() - started)
}
try {
  await writeFile(join(userData, 'workspace-v1.json'), JSON.stringify({ version: 1, projects: [project], activeProjectId: project.id, mode: 'write', savedAt: new Date(0).toISOString() }))
  const first = await launch()
  await first.page.waitForTimeout(4000)
  await close(first.app)
  const { app, page, openedMs } = await launch()
  await page.waitForTimeout(4000)
  await app.evaluate(() => {
    const { monitorEventLoopDelay } = process.getBuiltinModule('node:perf_hooks')
    globalThis.delays = monitorEventLoopDelay({ resolution: 1 })
    globalThis.delays.enable()
  })
  await page.evaluate(() => {
    window.longest = 0
    let last = performance.now()
    setInterval(() => { const now = performance.now(); window.longest = Math.max(window.longest, now - last); last = now }, 4)
  })
  await page.locator('.tiptap p').first().click()
  await page.waitForTimeout(1500)
  const pid = await app.evaluate(() => process.pid)
  const before = processes(pid), saveMs = [], pageMs = [], mainMs = []
  for (let index = 0; index < edits; index++) {
    // From the page noticing the edit to the confirmed save. This includes the
    // 300 ms the page waits for more typing, in every version.
    const waiting = page.evaluate(() => new Promise((done, fail) => {
      const element = [...document.querySelectorAll('[role=status]')].find(item => /lưu/i.test(item.textContent))
      const deadline = performance.now() + 5000
      let start = 0
      const timer = setInterval(() => {
        const now = performance.now(), saved = /Đã lưu/.test(element.textContent)
        // The key itself redraws the page, which is not part of saving.
        if (!saved && !start) { start = now; setTimeout(() => { window.longest = 0 }, 150) }
        if (saved && start) { clearInterval(timer); done({ save: now - start, longest: window.longest }) }
        if (now > deadline) { clearInterval(timer); fail(new Error(`save not seen: ${element.textContent}`)) }
      }, 2)
    }))
    await page.keyboard.type('a')
    await app.evaluate(() => globalThis.delays.reset())
    const { save, longest } = await waiting
    saveMs.push(save)
    pageMs.push(longest)
    mainMs.push(await app.evaluate(() => globalThis.delays.max / 1e6))
    await page.waitForTimeout(400)
  }
  const after = processes(pid)
  const written = after.filter(item => item.role === 'main' || item.role === 'store').reduce((sum, item) => sum + item.written - (before.find(other => other.role === item.role)?.written ?? 0), 0)
  const memory = Object.fromEntries(after.filter(item => ['main', 'page', 'store'].includes(item.role)).map(item => [item.role, { privateMB: item.privateMB, residentMB: item.residentMB }]))
  // Last, because its garbage would count as memory above.
  const loadMs = await page.evaluate(async () => {
    const times = []
    for (let index = 0; index < 5; index++) { const start = performance.now(); const { json } = await window.desktopAPI.loadWorkspace(); if (json) JSON.parse(new TextDecoder().decode(json)); times.push(performance.now() - start) }
    return times
  })
  const quitMs = await close(app)
  console.log(JSON.stringify({
    app: application === resolve('.') ? 'this' : 'other', openedMs, loadMs: round(median(loadMs)),
    savedAfterTypingMs: round(median(saveMs)), pageStallMs: round(median(pageMs)), mainStallMs: round(median(mainMs)),
    writtenPerSaveKB: Math.round(written / edits / 1024), memory, quitMs, files: (await readdir(userData)).filter(name => /studio|workspace/.test(name)),
  }))
} catch (error) { console.error(error); process.exitCode = 1 } finally {
  clearTimeout(watchdog)
  stop()
  await rm(userData, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {})
}
