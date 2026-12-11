// Measures desktop startup on an isolated temporary profile:
//   node scripts/startup-profile.mjs [--runs=3] [--paragraphs=400]
// Reports launch → window → editor visible, renderer long tasks (main-thread
// stalls that freeze the cursor) and CPU used by backend/XeLaTeX children.
import { _electron as electron } from 'playwright'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { createProject, createTask } from '../src/services/WorkspaceData.js'

const option = (name, fallback) => Number(process.argv.find(arg => arg.startsWith(`--${name}=`))?.split('=')[1] ?? fallback)
const runs = option('runs', 3), paragraphs = option('paragraphs', 400)
const words = 'Phương trình vi phân mô tả sự thay đổi của hệ theo thời gian và được dùng rộng rãi trong vật lý'.split(' ')
const paragraph = index => ({ type: 'paragraph', content: [{ type: 'text', text: Array.from({ length: 60 }, (_, word) => words[(index + word) % words.length]).join(' ') + ' ' }, { type: 'inlineMath', attrs: { latex: `x_${index}^2+1` } }] })
const document = { type: 'doc', content: Array.from({ length: paragraphs }, (_, index) => index % 25 === 0 ? { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: `Mục ${index / 25 + 1}` }] } : paragraph(index)) }

function treeCpu(rootPid) {
  if (process.platform !== 'win32') return null
  const script = `$all = Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name; $ids = @(${rootPid}); do { $added = $all | Where-Object { $ids -contains $_.ParentProcessId -and $ids -notcontains $_.ProcessId }; $ids += $added.ProcessId } while ($added); $cmd = @{}; $all2 = Get-CimInstance Win32_Process; foreach ($p in $all2) { $cmd[[int]$p.ProcessId] = $p.CommandLine }; Get-Process -Id $ids -ErrorAction SilentlyContinue | ForEach-Object { $t = if ($cmd[$_.Id] -match '--type=([a-z-]+)') { $matches[1] } elseif ($cmd[$_.Id] -match '--utility-sub-type=([a-zA-Z.]+)') { $matches[1] } else { 'main' }; "$($_.ProcessName)[$t]=$([math]::Round($_.TotalProcessorTime.TotalSeconds,2))" }`
  try { return execFileSync('powershell', ['-NoProfile', '-Command', script], { encoding: 'utf8' }).trim().split(/\r?\n/).filter(Boolean) } catch { return null }
}

const results = []
for (let run = 0; run < runs; run++) {
  const userData = await mkdtemp(join(tmpdir(), 'vietlatex-startup-'))
  const task = createTask('Tài liệu dài'); task.document = document
  const project = createProject('Hiệu năng', task)
  await writeFile(join(userData, 'workspace-v1.json'), JSON.stringify({ version: 1, projects: [project], activeProjectId: project.id, mode: 'split', pdfMode: 'live' }))
  const env = { ...process.env, VIETLATEX_USER_DATA: userData, VIETLATEX_TEST_PACKAGED_RENDERER: 'true', VIETLATEX_DISABLE_UPDATE_CHECK: 'true', VIETLATEX_STARTUP_TRACE: '1' }
  delete env.ELECTRON_RUN_AS_NODE
  const started = performance.now()
  const app = await electron.launch({ args: ['.'], env, timeout: 60_000 })
  const child = app.process()
  const trace = []
  child.stdout?.on('data', chunk => { for (const line of String(chunk).split(/\r?\n/)) if (line.startsWith('[startup]') || line.startsWith('[compile]')) trace.push(line) })
  try {
    if (process.env.PROFILE_MAIN) await app.evaluate(async () => { const inspector = process.mainModule.require('inspector'); const session = new inspector.Session(); session.connect(); globalThis.__profSession = session; await new Promise(r => session.post('Profiler.enable', () => session.post('Profiler.start', r))) })
    const page = await app.firstWindow()
    const windowAt = performance.now() - started
    await page.evaluate(() => {
      globalThis.__longTasks = []
      new PerformanceObserver(list => { for (const entry of list.getEntries()) globalThis.__longTasks.push([Math.round(entry.startTime), Math.round(entry.duration)]) }).observe({ type: 'longtask', buffered: true })
    })
    await page.locator('.tiptap').waitFor({ timeout: 60_000 })
    const editorAt = performance.now() - started
    // Opening no longer compiles by default; ask for the PDF like a user would.
    const update = page.getByRole('button', { name: 'Cập nhật PDF ngay', exact: true })
    if (await update.count()) await update.click().catch(() => {})
    await page.locator('.studio-pdf-page canvas').first().waitFor({ timeout: 120_000 }).catch(() => {})
    const pdfAt = performance.now() - started
    await page.waitForTimeout(3000)
    const renderer = await page.evaluate(() => ({ nav: performance.getEntriesByType('navigation')[0]?.domContentLoadedEventEnd, longTasks: globalThis.__longTasks }))
    const cpu = treeCpu(child.pid)
    if (process.env.PROFILE_MAIN) { const profile = await app.evaluate(() => new Promise(resolve => globalThis.__profSession.post('Profiler.stop', (error, result) => resolve(JSON.stringify(result.profile))))); await writeFile(process.env.PROFILE_MAIN, profile) }
    const blocked = renderer.longTasks.reduce((sum, [, duration]) => sum + duration, 0)
    const worst = renderer.longTasks.toSorted((a, b) => b[1] - a[1]).slice(0, 6)
    results.push({ run, windowMs: Math.round(windowAt), editorMs: Math.round(editorAt), pdfMs: Math.round(pdfAt), domContentLoadedMs: Math.round(renderer.nav || 0), longTaskCount: renderer.longTasks.length, mainThreadBlockedMs: blocked, worstLongTasks: worst, cpuSeconds: cpu, main: trace })
    console.log(JSON.stringify(results.at(-1)))
  } finally {
    await Promise.race([app.close().catch(() => {}), new Promise(resolve => setTimeout(resolve, 10_000))])
    if (process.platform === 'win32' && child.exitCode === null) { try { execFileSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' }) } catch { /* already gone */ } }
    await rm(userData, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }).catch(() => {})
  }
}
