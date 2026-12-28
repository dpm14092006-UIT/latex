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
import { makeDocumentContent } from './typing-desktop-bench.mjs'

const option = (name, fallback) => Number(process.argv.find(argument => argument.startsWith(`--${name}=`))?.split('=')[1] ?? fallback)
const size = option('size', 400), rounds = option('rounds', 3)
const text = 'Dữ liệu tiếng Việt được đo theo từng ký tự và giữ nguyên dấu.'
const median = values => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]

/** MiB of a program and everything it started. */
function memory(pid) {
  const script = `$all = Get-CimInstance Win32_Process; $ids = @(${pid}); do { $n = $ids.Count; $ids = @($all | ? { $ids -contains $_.ProcessId -or $ids -contains $_.ParentProcessId } | % ProcessId) } while ($ids.Count -gt $n); $p = Get-Process -Id $ids -ErrorAction SilentlyContinue; "$($ids.Count) $(($p | measure PrivateMemorySize64 -Sum).Sum / 1MB) $(($p | measure WorkingSet64 -Sum).Sum / 1MB)"`
  const [processes, own, workingSet] = execFileSync('powershell', ['-NoProfile', '-Command', script], { encoding: 'utf8' }).trim().replaceAll(',', '.').split(' ').map(Number)
  return { processes, privateMiB: Math.round(own), workingSetMiB: Math.round(workingSet) }
}

async function measure(kind) {
  const profile = await mkdtemp(join(tmpdir(), 'vietlatex-shells-'))
  const project = createProject('Đo', createTask('Bản thảo', { type: 'doc', content: makeDocumentContent(size, 'repeated-inline') }))
  await writeFile(join(profile, 'workspace-v1.json'), JSON.stringify({ version: 1, projects: [project], activeProjectId: project.id, mode: 'write' }))
  let page, pid, close
  const started = performance.now()
  try {
    if (kind === 'tauri') {
      const app = await launchTauri(profile, { program: 'rust/target/release/vietlatex-app.exe' })
      page = app.page
      pid = app.child.pid
      close = async () => { execFileSync('taskkill', ['/PID', String(pid)]); await app.exited }
    } else {
      const env = { ...process.env, VIETLATEX_USER_DATA: profile, VIETLATEX_DISABLE_UPDATE_CHECK: 'true', VIETLATEX_TEST_PACKAGED_RENDERER: 'true' }
      delete env.ELECTRON_RUN_AS_NODE
      const app = await electron.launch({ args: ['.'], env })
      page = await app.firstWindow()
      pid = app.process().pid
      close = () => app.close()
    }
    await page.waitForFunction(count => document.querySelectorAll('.tiptap > p').length >= count, size)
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
      // Until the letter is on the screen, not only in the document.
      new MutationObserver(() => {
        if (!begun) return
        const from = begun
        begun = 0
        const inDocument = performance.now() - from
        requestAnimationFrame(() => { const channel = new MessageChannel(); channel.port1.onmessage = () => globalThis.samples.push([inDocument, performance.now() - from]); channel.port2.postMessage(0) })
      }).observe(editor, { childList: true, characterData: true, subtree: true })
    })
    await page.keyboard.type(text, { delay: 40 })
    await wait(500)
    const samples = await page.evaluate(() => globalThis.samples)
    assert.ok((await page.locator('.tiptap').innerText()).includes(text))
    assert.ok(samples.length >= text.length * 0.9, `${samples.length} samples`)
    const result = { startMs, documentMs: median(samples.map(([ms]) => ms)), paintMs: median(samples.map(([, ms]) => ms)), slowMs: samples.map(([, ms]) => ms).sort((a, b) => b - a)[2], ...idle }
    await close()
    close = null
    return result
  } finally {
    await close?.().catch(() => {})
    await rm(profile, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 })
  }
}

const results = { tauri: [], electron: [] }
for (let round = 0; round < rounds; round++) {
  for (const kind of round % 2 ? ['electron', 'tauri'] : ['tauri', 'electron']) results[kind].push(await measure(kind))
}
for (const [kind, rows] of Object.entries(results)) {
  console.log(kind, Object.fromEntries(Object.keys(rows[0]).map(key => [key, Math.round(median(rows.map(row => row[key])) * 10) / 10])))
}
