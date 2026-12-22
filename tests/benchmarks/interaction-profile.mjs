// Interaction latency of the desktop renderer on a long document, temporary profile:
//   node tests/benchmarks/interaction-profile.mjs [--paragraphs=400] [--profile]
// Reports Event Timing durations (input to next paint) and long tasks for typing,
// Enter, Backspace, scrolling, layout switches and menus. --profile adds a CPU
// profile of the typing burst.
import { _electron as electron } from 'playwright'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { createProject, createTask } from '../../src/services/workspace/WorkspaceData.js'
import { useClassicUi } from '../support/classic-ui.mjs'

const paragraphs = Number(process.argv.find(arg => arg.startsWith('--paragraphs='))?.split('=')[1] ?? 400)
const profileArg = process.argv.find(arg => arg.startsWith('--profile'))
const profilePhase = profileArg ? (profileArg.split('=')[1] || 'Gõ') : null
const watchFreeze = process.argv.includes('--watch-freeze')
const foreground = process.argv.includes('--foreground')
const tracePhase = process.argv.find(arg => arg.startsWith('--trace='))?.split('=')[1] ?? null
const words = 'Phương trình vi phân mô tả sự thay đổi của hệ theo thời gian và được dùng rộng rãi trong vật lý'.split(' ')
const document = { type: 'doc', content: Array.from({ length: paragraphs }, (_, index) => index % 25 === 0
  ? { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: `Phần ${index / 25 + 1}` }] }
  : { type: 'paragraph', content: [{ type: 'text', text: Array.from({ length: 60 }, (_, word) => words[(index + word) % words.length]).join(' ') + ' ' }, { type: 'inlineMath', attrs: { latex: `x_${index}^2+1` } }] }) }
const userData = await mkdtemp(join(tmpdir(), 'vietlatex-interaction-'))
const task = createTask('Tài liệu dài'); task.document = document
const other = createTask('Tài liệu ngắn'); other.document = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Ngắn' }] }] }
const project = createProject('Hiệu năng', task)
project.tasks.push(other)
await writeFile(join(userData, 'workspace-v1.json'), JSON.stringify({ version: 1, projects: [project], activeProjectId: project.id, mode: 'split' }))
const env = { ...process.env, VIETLATEX_USER_DATA: userData, VIETLATEX_TEST_PACKAGED_RENDERER: 'true', VIETLATEX_DISABLE_UPDATE_CHECK: 'true' }
delete env.ELECTRON_RUN_AS_NODE
const app = await electron.launch({ args: ['.'], env, timeout: 60_000 })
const child = app.process()
const summary = values => {
  if (!values.length) return 'không có'
  const sorted = [...values].sort((a, b) => a - b)
  const pick = q => Math.round(sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))])
  return `n=${values.length} trung vị=${pick(0.5)}ms p90=${pick(0.9)}ms max=${Math.round(sorted.at(-1))}ms`
}
const reportFreeze = async (cdp, label = "RENDERER", minimum = 1_000_000) => {
  const { profile } = await cdp.send('Profiler.stop')
  const byId = new Map(profile.nodes.map(node => [node.id, node]))
  const parent = new Map(); for (const node of profile.nodes) for (const c of node.children || []) parent.set(c, node.id)
  const name = node => `${node.callFrame.functionName || '(anon)'} ${node.callFrame.url.split('/').pop()}:${node.callFrame.lineNumber}`
  // Busy stretches: consecutive non-idle samples; report the longest with its hottest stacks.
  let time = profile.startTime, run = null, longest = []
  profile.samples.forEach((id, index) => {
    time += profile.timeDeltas[index] || 0
    const name = byId.get(id).callFrame.functionName
    const idle = name === '(idle)'
    if (!idle) { if (!run) run = { start: time, samples: [] }; run.samples.push(id); run.end = time }
    else if (run) { if (run.end - run.start > minimum) longest.push(run); run = null }
  })
  if (run && run.end - run.start > minimum) longest.push(run)
  console.log(label, 'ĐOẠN BẬN > 1 giây:', longest.length)
  for (const busy of longest.sort((a, b) => (b.end - b.start) - (a.end - a.start)).slice(0, 3)) {
    console.log(`  ${Math.round((busy.end - busy.start) / 1000)}ms`)
    const self = new Map(), total = new Map()
    for (const id of busy.samples) {
      self.set(name(byId.get(id)), (self.get(name(byId.get(id))) || 0) + 1)
      const seen = new Set(); for (let cur = id; cur != null; cur = parent.get(cur)) { const k = name(byId.get(cur)); if (!seen.has(k)) { seen.add(k); total.set(k, (total.get(k) || 0) + 1) } }
    }
    console.log('    self:', [...self].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, v]) => `${v} ${k}`).join(' | '))
    console.log('    total:', [...total].filter(([k]) => !/^\(root/.test(k)).sort((a, b) => b[1] - a[1]).slice(0, 14).map(([k, v]) => `${v} ${k}`).join(' | '))
  }
}
const reportProfile = async cdp => {
  const { profile } = await cdp.send('Profiler.stop')
    const self = new Map(), total = new Map(), byId = new Map(profile.nodes.map(node => [node.id, node]))
  const parent = new Map(); for (const node of profile.nodes) for (const c of node.children || []) parent.set(c, node.id)
  profile.samples.forEach((id, index) => {
    const ms = (profile.timeDeltas[index] || 0) / 1000
    const label = node => `${node.callFrame.functionName || '(anon)'} ${node.callFrame.url.split('/').pop()}:${node.callFrame.lineNumber}`
    self.set(label(byId.get(id)), (self.get(label(byId.get(id))) || 0) + ms)
    const seen = new Set()
    for (let cur = id; cur != null; cur = parent.get(cur)) { const key = label(byId.get(cur)); if (!seen.has(key)) { seen.add(key); total.set(key, (total.get(key) || 0) + ms) } }
  })
  console.log('TOP SELF'); for (const [k, v] of [...self].filter(([k]) => !/^\((idle|program|garbage)/.test(k)).sort((a, b) => b[1] - a[1]).slice(0, 25)) console.log(' ', Math.round(v), k)
  console.log('TOP TOTAL'); for (const [k, v] of [...total].filter(([k]) => !/^\((root|idle|program)/.test(k)).sort((a, b) => b[1] - a[1]).slice(0, 35)) console.log(' ', Math.round(v), k)
  await writeFile(join(tmpdir(), 'vietlatex-interaction.cpuprofile'), JSON.stringify(profile))
}
try {
  const page = await app.firstWindow()
  await useClassicUi(page)
  await page.setViewportSize?.({ width: 1500, height: 950 }).catch(() => {})
  await page.locator('.tiptap').waitFor({ timeout: 60_000 })
  if (foreground) await app.evaluate(({ BrowserWindow }) => { const win = BrowserWindow.getAllWindows()[0]; win.setAlwaysOnTop(true, 'screen-saver'); win.show(); win.focus(); win.moveTop() })
  await page.waitForTimeout(2500)
  await page.evaluate(() => {
    globalThis.__events = []; globalThis.__long = []
    new PerformanceObserver(list => { for (const entry of list.getEntries()) globalThis.__events.push({ name: entry.name, duration: entry.duration, processing: entry.processingEnd - entry.processingStart, t: entry.startTime }) }).observe({ type: 'event', durationThreshold: 16, buffered: false })
    new PerformanceObserver(list => { for (const entry of list.getEntries()) globalThis.__long.push({ duration: entry.duration, t: entry.startTime }) }).observe({ type: 'longtask', buffered: false })
  })
  const phase = async (label, action) => {
    const profiling = profilePhase && label.startsWith(profilePhase)
    const cdp = profiling ? await page.context().newCDPSession(page) : null
    if (cdp) { await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval: 200 }); await cdp.send('Profiler.start') }
    const tracing = tracePhase && label.startsWith(tracePhase) ? await page.context().newCDPSession(page) : null
    const traceEvents = []
    if (tracing) {
      tracing.on('Tracing.dataCollected', data => traceEvents.push(...data.value))
      await tracing.send('Tracing.start', { transferMode: 'ReportEvents', traceConfig: { includedCategories: ['devtools.timeline', 'disabled-by-default-devtools.timeline', 'disabled-by-default-devtools.timeline.invalidationTracking'] } })
    }
    const start = await page.evaluate(() => performance.now())
    let failure = null
    try { await action() } catch (error) { failure = error }
    if (cdp) await reportProfile(cdp)
    if (failure) { console.log(`${label}: LỖI ${failure.message.split('\n')[0]}`); throw failure }
    if (tracing) {
      const done = new Promise(resolve => tracing.once('Tracing.tracingComplete', resolve))
      await tracing.send('Tracing.end'); await done
      const work = new Map()
      for (const event of traceEvents) if (event.ph === 'X' && event.dur > 2000 && /^(Layout|UpdateLayoutTree|Paint|PrePaint|Layerize|Commit|RasterTask|ParseHTML|ScheduleStyleRecalculation|HitTest|IntersectionObserverController::computeIntersections|UpdateLayer)$/.test(event.name)) {
        const entry = work.get(event.name) || { count: 0, total: 0, max: 0 }
        entry.count++; entry.total += event.dur / 1000; entry.max = Math.max(entry.max, event.dur / 1000); work.set(event.name, entry)
      }
      console.log('TRACE', [...work].sort((a, b) => b[1].total - a[1].total).map(([name, e]) => `${name} ${e.count}x tổng ${Math.round(e.total)}ms max ${Math.round(e.max)}ms`).join(' | '))
      for (const event of traceEvents) if (event.ph === 'X' && (event.name === 'UpdateLayoutTree' || event.name === 'Layout') && event.dur > 30000) console.log('   lâu:', event.name, Math.round(event.dur / 1000) + 'ms', 'phần tử', event.args?.elementCount ?? event.args?.beginData?.dirtyObjects ?? '', (event.args?.beginData?.stackTrace || []).slice(0, 3).map(f => `${f.functionName || 'anon'}@${f.url.split('/').pop()}:${f.lineNumber}:${f.columnNumber}`).join(' < '))
      const reasons = new Map()
      for (const event of traceEvents) if (/InvalidationTracking/.test(event.name)) { const d = event.args?.data || {}; const key = `${event.name.replace('InvalidationTracking', '')}: ${d.reason || ''} ${d.invalidatedSelectorId || d.changedClass || d.changedAttribute || d.changedPseudo || ''} ${d.nodeName || ''}`.trim(); reasons.set(key, (reasons.get(key) || 0) + 1) }
      for (const [key, count] of [...reasons].sort((a, b) => b[1] - a[1]).slice(0, 15)) console.log('  ', count, key)
    }
    await page.waitForTimeout(600)
    const { events, long } = await page.evaluate(since => ({ events: globalThis.__events.filter(e => e.t >= since), long: globalThis.__long.filter(e => e.t >= since) }), start)
    const keyish = events.filter(e => /key|input|pointer|click|wheel|beforeinput/.test(e.name))
    console.log(`${label.padEnd(26)} sự kiện: ${summary(keyish.map(e => e.duration))} | xử lý JS: ${summary(keyish.map(e => e.processing))} | long task: ${long.length} (tổng ${Math.round(long.reduce((s, e) => s + e.duration, 0))}ms, max ${Math.round(Math.max(0, ...long.map(e => e.duration)))}ms)`)
  }
  if (watchFreeze) await app.evaluate(({ ipcMain }) => {
    const inspector = process.mainModule.require('node:inspector')
    globalThis.__mainSession = new inspector.Session(); globalThis.__mainSession.connect()
    globalThis.__mainSession.post('Profiler.enable', () => globalThis.__mainSession.post('Profiler.setSamplingInterval', { interval: 1000 }, () => globalThis.__mainSession.post('Profiler.start')))
    globalThis.__lag = []; let last = Date.now()
    setInterval(() => { const now = Date.now(); if (now - last > 150) globalThis.__lag.push({ at: now, lag: now - last - 50 }); last = now }, 50)
    globalThis.__ipc = []
    for (const [channel, handler] of ipcMain._invokeHandlers ?? []) {
      ipcMain._invokeHandlers.set(channel, async (...args) => {
        const start = Date.now(); let sync = 0
        try { const pending = handler(...args); sync = Date.now() - start; return await pending } finally { const total = Date.now() - start; if (total > 100 || sync > 30) globalThis.__ipc.push({ channel, at: start, sync, total }) }
      })
    }
  })
  const sessionCdp = watchFreeze ? await page.context().newCDPSession(page) : null
  if (sessionCdp) { await sessionCdp.send('Profiler.enable'); await sessionCdp.send('Profiler.setSamplingInterval', { interval: 1000 }); await sessionCdp.send('Profiler.start') }
  const middle = page.locator('.tiptap p').nth(Math.floor(paragraphs / 2))
  await middle.scrollIntoViewIfNeeded()
  await middle.click()
  await page.keyboard.press('End')
  await phase('Gõ 60 ký tự (giữa bài)', () => page.keyboard.type(' thử gõ tiếng Việt có dấu để đo độ trễ khi soạn thảo dài', { delay: 35 }))
  await phase('Enter x5', async () => { for (let i = 0; i < 5; i++) await page.keyboard.press('Enter', { delay: 60 }) })
  await phase('Backspace x10', async () => { for (let i = 0; i < 10; i++) await page.keyboard.press('Backspace', { delay: 40 }) })
  await phase('Cuộn bản thảo', async () => { await page.mouse.move(500, 500); for (let i = 0; i < 12; i++) { await page.mouse.wheel(0, 700); await page.waitForTimeout(40) } })
  await phase('Chỉ soạn ↔ Chia đôi', async () => { await page.getByTestId('layout-write').click(); await page.waitForTimeout(300); await page.getByTestId('layout-split').click() })
  await phase('Mở menu Chèn', async () => { await page.getByTestId('menu-insert').click(); await page.waitForTimeout(200); await page.keyboard.press('Escape') })
  await phase('Mã LaTeX ↔ Bản thảo', async () => { await page.getByTestId('kind-source').click(); await page.waitForTimeout(500); await page.getByTestId('kind-draft').click() })
  await phase('Đổi sang tài liệu khác', async () => { await page.locator('.mono-tree').getByText('Tài liệu ngắn').click(); await page.waitForTimeout(400); await page.locator('.mono-tree').getByText('Tài liệu dài').click(); await page.locator('.tiptap p').nth(5).waitFor() })
  await phase('Đổi nền sáng/tối', async () => { await page.getByTestId('theme-toggle').first().click(); await page.waitForTimeout(300); await page.getByTestId('theme-toggle').first().click() })
  if (sessionCdp) await reportFreeze(sessionCdp)
  if (watchFreeze) {
    const main = await app.evaluate(() => ({ lag: globalThis.__lag, ipc: globalThis.__ipc }))
    const mainProfile = await app.evaluate(() => new Promise(resolve => globalThis.__mainSession.post('Profiler.stop', (error, result) => resolve(error ? null : result.profile))))
    if (mainProfile) await reportFreeze({ send: async () => ({ profile: mainProfile }) }, 'MAIN', 80_000)
    const t0 = Math.min(...main.lag.map(e => e.at), ...main.ipc.map(e => e.at))
    console.log('MAIN LAG > 100ms:', main.lag.map(e => `+${e.at - t0}ms:${e.lag}ms`).join(' '))
    console.log('IPC CHẬM:', main.ipc.map(e => `+${e.at - t0}ms ${e.channel} sync ${e.sync}ms tổng ${e.total}ms`).join(' | '))
  }
} finally {
  await Promise.race([app.close().catch(() => {}), new Promise(resolve => setTimeout(resolve, 10_000))])
  if (process.platform === 'win32' && child.exitCode === null) { try { execFileSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' }) } catch { /* gone */ } }
  await rm(userData, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }).catch(() => {})
}
