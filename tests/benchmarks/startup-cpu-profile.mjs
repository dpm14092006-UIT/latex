// CPU profile of renderer startup (reload under the profiler) on a temporary profile:
//   node tests/benchmarks/startup-cpu-profile.mjs [--paragraphs=400]
import { _electron as electron } from 'playwright'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { createProject, createTask } from '../../src/services/workspace/WorkspaceData.js'

const paragraphs = Number(process.argv.find(arg => arg.startsWith('--paragraphs='))?.split('=')[1] ?? 400)
const words = 'Phương trình vi phân mô tả sự thay đổi của hệ theo thời gian và được dùng rộng rãi trong vật lý'.split(' ')
const document = { type: 'doc', content: Array.from({ length: paragraphs }, (_, index) => ({ type: 'paragraph', content: [{ type: 'text', text: Array.from({ length: 60 }, (_, word) => words[(index + word) % words.length]).join(' ') + ' ' }, { type: 'inlineMath', attrs: { latex: `x_${index}^2+1` } }] })) }
const userData = await mkdtemp(join(tmpdir(), 'vietlatex-cpu-'))
const task = createTask('Tài liệu dài'); task.document = document
const project = createProject('Hiệu năng', task)
await writeFile(join(userData, 'workspace-v1.json'), JSON.stringify({ version: 1, projects: [project], activeProjectId: project.id, mode: 'split', pdfMode: 'live' }))
const env = { ...process.env, VIETLATEX_USER_DATA: userData, VIETLATEX_TEST_PACKAGED_RENDERER: 'true', VIETLATEX_DISABLE_UPDATE_CHECK: 'true' }
delete env.ELECTRON_RUN_AS_NODE
const app = await electron.launch({ args: ['.'], env, timeout: 60_000 })
const child = app.process()
try {
  const page = await app.firstWindow()
  await page.locator('.tiptap').waitFor({ timeout: 60_000 })
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Profiler.enable')
  await cdp.send('Profiler.setSamplingInterval', { interval: 500 })
  await cdp.send('Profiler.start')
  await page.reload()
  await page.locator('.tiptap').waitFor({ timeout: 60_000 })
  await page.waitForTimeout(4000)
  const { profile } = await cdp.send('Profiler.stop')
  const self = new Map(), byId = new Map(profile.nodes.map(node => [node.id, node]))
  const deltas = profile.timeDeltas
  profile.samples.forEach((id, index) => {
    const node = byId.get(id), frame = node.callFrame
    const key = `${frame.functionName || '(anon)'} ${frame.url.split('/').pop()}:${frame.lineNumber}`
    self.set(key, (self.get(key) || 0) + (deltas[index] || 0) / 1000)
  })
  const byFile = new Map()
  for (const [key, ms] of self) { const file = key.split(' ').pop().split(':')[0] || '(native)'; byFile.set(file, (byFile.get(file) || 0) + ms) }
  console.log('BY FILE', [...byFile].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([k, v]) => `${k}=${Math.round(v)}ms`).join('  '))
  console.log('TOP SELF'); for (const [k, v] of [...self].sort((a, b) => b[1] - a[1]).slice(0, 30)) console.log(Math.round(v), k)
  await writeFile(join(tmpdir(), 'vietlatex-startup.cpuprofile'), JSON.stringify(profile))
} finally {
  await Promise.race([app.close().catch(() => {}), new Promise(resolve => setTimeout(resolve, 10_000))])
  if (process.platform === 'win32' && child.exitCode === null) { try { execFileSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' }) } catch { /* gone */ } }
  await rm(userData, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }).catch(() => {})
}
