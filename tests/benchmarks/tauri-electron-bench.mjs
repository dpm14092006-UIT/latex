// Opens one document in the Tauri app and in the Electron app, in turns, and
// compares start, typing and memory. Windows only. Build both first:
// node scripts/build-desktop.mjs && cd rust && cargo build --release -p vietlatex-app
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { _electron as electron } from 'playwright'
import { createProject, createTask } from '../../src/services/workspace/WorkspaceData.js'
import { launchTauri } from '../support/tauri-app.mjs'
import { makeDocumentContent, scenarios } from './typing-desktop-bench.mjs'
import { median, typingStats } from './typing-stats.mjs'

const option = (name, fallback) => Number(process.argv.find(argument => argument.startsWith(`--${name}=`))?.split('=')[1] ?? fallback)
const size = option('size', 400), rounds = option('rounds', 3)
const tauriOnly = process.argv.includes('--tauri-only')
const profileCpu = process.argv.includes('--profile')
const scenario = process.argv.find(arg => arg.startsWith('--scenario='))?.slice(11) ?? 'repeated-inline'
assert.ok(Number.isSafeInteger(rounds) && rounds > 0, 'Expected positive integer rounds')
assert.ok(['math', 'text'].includes(scenarios[scenario]?.kind), 'Expected a text or math scenario')
const content = makeDocumentContent(size, scenario)
const text = 'Dữ liệu tiếng Việt được đo theo từng ký tự và giữ nguyên dấu.'

/** MiB of a program and everything it started. */
function memory(pid) {
  const script = `$all = Get-CimInstance Win32_Process; $ids = @(${pid}); do { $n = $ids.Count; $ids = @($all | ? { $ids -contains $_.ProcessId -or $ids -contains $_.ParentProcessId } | % ProcessId) } while ($ids.Count -gt $n); $p = Get-Process -Id $ids -ErrorAction SilentlyContinue; "$($ids.Count) $(($p | measure PrivateMemorySize64 -Sum).Sum / 1MB) $(($p | measure WorkingSet64 -Sum).Sum / 1MB)"`
  const [processes, own, workingSet] = execFileSync('powershell', ['-NoProfile', '-Command', script], { encoding: 'utf8' }).trim().replaceAll(',', '.').split(' ').map(Number)
  return { processes, privateMiB: Math.round(own), workingSetMiB: Math.round(workingSet) }
}

async function measure(kind) {
  const profile = await mkdtemp(join(tmpdir(), 'vietlatex-shells-'))
  const project = createProject('Đo', createTask('Bản thảo', { type: 'doc', content }))
  await writeFile(join(profile, 'workspace-v1.json'), JSON.stringify({ version: 1, projects: [project], activeProjectId: project.id, mode: 'write' }))
  let page, pid, close
  const started = performance.now()
  try {
    if (kind === 'tauri') {
      const app = await launchTauri(profile, { program: 'rust/target/release/vietlatex-app.exe' })
      page = app.page
      pid = app.child.pid
      close = async () => {
        execFileSync('taskkill', ['/PID', String(pid)])
        const timeout = setTimeout(() => app.child.kill(), 30000)
        try { assert.equal(await app.exited, 0, 'the benchmark app must close cleanly') }
        finally { clearTimeout(timeout) }
      }
    } else {
      const env = { ...process.env, VIETLATEX_USER_DATA: profile, VIETLATEX_DISABLE_UPDATE_CHECK: 'true', VIETLATEX_TEST_PACKAGED_RENDERER: 'true' }
      delete env.ELECTRON_RUN_AS_NODE
      const app = await electron.launch({ args: ['.'], env })
      page = await app.firstWindow()
      pid = app.process().pid
      close = () => app.close()
    }
    await page.waitForFunction(count => document.querySelectorAll('.tiptap > p').length >= count, size, { timeout: 150000 })
    const readyMs = performance.now() - started
    await page.waitForFunction(() => performance.getEntriesByName('first-contentful-paint').length, null, { timeout: 150000 })
    await page.waitForTimeout(3000)
    // From the page itself, since the tools that drive the two apps connect differently.
    const openedAt = performance.timeOrigin + started
    const startMs = await page.evaluate(() => performance.timeOrigin + performance.getEntriesByName('first-contentful-paint')[0]?.startTime) - openedAt
    assert.ok(startMs > 0, 'the page reports when it was first painted')
    const idle = memory(pid)
    await page.locator('.tiptap').focus()
    await page.keyboard.press('Control+Home')
    await page.evaluate(() => {
      globalThis.samples = []
      let begun
      const editor = document.querySelector('.tiptap')
      editor.addEventListener('beforeinput', () => { begun = performance.now() }, true)
      // The task after rAF approximates paint, not physical display time.
      new MutationObserver(() => {
        if (!begun) return
        const from = begun
        begun = 0
        const inDocument = performance.now() - from
        requestAnimationFrame(() => { const channel = new MessageChannel(); channel.port1.onmessage = () => globalThis.samples.push([inDocument, performance.now() - from]); channel.port2.postMessage(0) })
      }).observe(editor, { childList: true, characterData: true, subtree: true })
    })
    const session = (profileCpu || tauriOnly) && await page.context().newCDPSession(page)
    const metrics = async () => Object.fromEntries((await session.send('Performance.getMetrics')).metrics.map(({ name, value }) => [name, value]))
    if (tauriOnly) await session.send('Performance.enable')
    const before = tauriOnly && await metrics()
    if (profileCpu) {
      await session.send('Profiler.enable')
      await session.send('Profiler.start')
    }
    const typingStart = performance.now()
    await page.keyboard.type(text, { delay: 40 })
    const typingMs = performance.now() - typingStart
    await wait(500)
    const after = tauriOnly && await metrics()
    if (profileCpu) {
      const { profile } = await session.send('Profiler.stop')
      await writeFile(join(tmpdir(), `vietlatex-${kind}-${scenario}-${size}-${pid}.cpuprofile`), JSON.stringify(profile))
    }
    const samples = await page.evaluate(() => globalThis.samples)
    assert.ok(await page.locator('.tiptap').evaluate((editor, typed) => editor.textContent.includes(typed), text))
    assert.ok(samples.length >= text.length * 0.9, `${samples.length} samples`)
    const paint = typingStats(samples.map(([, ms]) => ms))
    const result = {
      startMs, readyMs, typingMs, documentMs: median(samples.map(([ms]) => ms)), paintMs: paint.medianMs,
      afterTypingMiB: memory(pid).privateMiB,
      paintP95Ms: paint.p95Ms, slowMs: paint.slowMs, ...idle,
    }
    if (tauriOnly) {
      result.layoutMs = (after.LayoutDuration - before.LayoutDuration) * 1000
      result.scriptMs = (after.ScriptDuration - before.ScriptDuration) * 1000
      result.heapBeforeMiB = before.JSHeapUsedSize / 1048576
      result.heapAfterMiB = after.JSHeapUsedSize / 1048576
      await wait(5000)
      result.settledMiB = memory(pid).privateMiB
      result.heapSettledMiB = (await metrics()).JSHeapUsedSize / 1048576
    }
    if (session) await session.detach()
    await close()
    close = null
    return result
  } finally {
    await close?.().catch(() => {})
    await rm(profile, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 })
  }
}

const results = tauriOnly ? { tauri: [] } : { tauri: [], electron: [] }
console.log({ scenario, size, rounds, tauriOnly, profileCpu })
for (let round = 0; round < rounds; round++) {
  const kinds = Object.keys(results)
  for (const kind of round % 2 ? kinds.reverse() : kinds) {
    const row = await measure(kind)
    results[kind].push(row)
    if (tauriOnly) console.log(JSON.stringify({ round: round + 1, ...row }))
  }
}
for (const [kind, rows] of Object.entries(results)) {
  console.log(kind, Object.fromEntries(Object.keys(rows[0]).map(key => [key, Math.round(median(rows.map(row => row[key])) * 10) / 10])))
}
