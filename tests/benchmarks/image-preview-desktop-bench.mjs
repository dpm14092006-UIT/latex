// Run after `node scripts/build-desktop.mjs`. Compares full-size image decoding
// with on-demand thumbnails in foreground Electron under an identical profile.
/* global document, window */
import assert from 'node:assert/strict'
import { createCanvas } from '@napi-rs/canvas'
import { _electron as electron } from 'playwright'
import { spawnSync } from 'node:child_process'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { cpus, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { createProject, createTask } from '../../src/services/workspace/WorkspaceData.js'

const round = value => Math.round(value * 100) / 100
const count = 30
const settleMs = 350
const warmupMs = 2500
const DATA_URL_CHAR_LIMIT = 650 * 1024
const args = process.argv.slice(2)
const repetitions = Number(args.find(argument => argument.startsWith('--runs='))?.slice('--runs='.length) || 5)
if (!Number.isSafeInteger(repetitions) || repetitions < 1) throw new Error('--runs must be a positive integer')
const edgeOption = args.find(argument => argument.startsWith('--edge='))
const imageWidth = Number(edgeOption?.slice('--edge='.length) || 1800)
if (!Number.isSafeInteger(imageWidth) || imageWidth <= 0) throw new Error('--edge must be a positive integer')
const imageHeight = Math.round(imageWidth * 2 / 3)
const outputArgument = args.find(argument => !argument.startsWith('--'))
const output = resolve(outputArgument || (imageWidth > 1800 ? 'tests/benchmarks/results/perf06-image-preview-large-controlled.json' : 'tests/benchmarks/results/perf06-image-preview-controlled-clean.json'))

function imageSources() {
  return Array.from({ length: count }, (_, index) => {
    const canvas = createCanvas(imageWidth, imageHeight)
    const context = canvas.getContext('2d')
    context.fillStyle = `hsl(${index * 23} 62% 44%)`
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.fillStyle = '#ffffff'
    context.font = 'bold 130px sans-serif'
    context.fillText(`Image ${index + 1}`, 90, 200)
    context.beginPath()
    context.arc(imageWidth / 2 + index * 4, imageHeight / 2, Math.round(imageHeight * 0.22), 0, Math.PI * 2)
    context.fillStyle = `hsl(${(index * 23 + 150) % 360} 72% 56%)`
    context.fill()
    return `data:image/jpeg;base64,${canvas.toBuffer('image/jpeg', { quality: 0.84 }).toString('base64')}`
  })
}

const sources = imageSources()
if (sources.some(source => source.length > DATA_URL_CHAR_LIMIT)) throw new Error(`Fixture source exceeds the ${DATA_URL_CHAR_LIMIT} character preview limit`)
const content = []
for (let index = 0; index < count; index++) {
  content.push({ type: 'paragraph', content: [{ type: 'text', text: `Figure ${index + 1}.` }] })
  content.push({ type: 'imageBlock', attrs: { src: sources[index], alt: `Original image ${index + 1}`, filename: `image-${index + 1}.jpg`, caption: '' } })
}
const project = createProject('Ảnh hiệu năng', createTask('Bộ ảnh', { type: 'doc', content }))

async function writeProgress(samples) {
  await mkdir(dirname(output), { recursive: true })
  await writeFile(output, JSON.stringify({
    measuredAt: new Date().toISOString(),
    platform: process.platform,
    logicalCpus: cpus().length,
    imageCount: count,
    repetitions,
    accessibilityEnabled: false,
    foreground: true,
    warmupMs,
    settleMs,
    imageDimensions: `${imageWidth}x${imageHeight} JPEG; identical 30 source URLs per run`,
    dataUrlChars: { min: Math.min(...sources.map(source => source.length)), max: Math.max(...sources.map(source => source.length)) },
    sampleCount: samples.length,
    samples,
  }, null, 2))
}

async function run(mode, pair) {
  const runStartedAt = new Date().toISOString()
  const userData = await mkdtemp(join(tmpdir(), 'vietlatex-image-preview-controlled-'))
  const workspaceFile = join(userData, 'workspace-v1.json')
  const env = {
    ...process.env,
    VIETLATEX_USER_DATA: userData,
    VIETLATEX_DISABLE_UPDATE_CHECK: 'true',
    VIETLATEX_TEST_PACKAGED_RENDERER: 'true',
    VIETLATEX_TEST_IMAGE_PREVIEW_MODE: mode,
    VIETLATEX_WARM_TEX: '0',
  }
  delete env.ELECTRON_RUN_AS_NODE
  delete env.VIETLATEX_TEST_HIDE_WINDOW
  await writeFile(join(userData, 'accessibility.json'), JSON.stringify({ version: 1, enabled: false }))
  await writeFile(workspaceFile, JSON.stringify({ version: 1, projects: [project], activeProjectId: project.id, mode: 'write', pdfMode: 'manual' }))

  let instance
  let sampling = false
  let sampleTimer
  const memorySamples = []
  const sampleMetrics = async () => {
    if (!instance || sampling) return
    sampling = true
    try {
      const metrics = await instance.evaluate(({ app }) => app.getAppMetrics().map(({ type, cpu, memory }) => ({
        type,
        cpuPercent: cpu.percentCPUUsage,
        workingSetMiB: memory.workingSetSize / 1024,
      })))
      const summary = {
        t: round(performance.now()),
        electronMiB: round(metrics.reduce((sum, metric) => sum + metric.workingSetMiB, 0)),
        rendererMiB: round(metrics.filter(metric => metric.type === 'Tab').reduce((sum, metric) => sum + metric.workingSetMiB, 0)),
        cpuPercent: round(metrics.reduce((sum, metric) => sum + metric.cpuPercent, 0)),
      }
      memorySamples.push(summary)
    } finally { sampling = false }
  }

  try {
    const startedAt = Date.now()
    instance = await electron.launch({ args: ['.'], env, timeout: 60000 })
    await instance.evaluate(({ BrowserWindow }) => {
      for (const win of BrowserWindow.getAllWindows()) {
        win.webContents.setBackgroundThrottling(false)
        win.setAlwaysOnTop(true, 'screen-saver')
        win.show()
        win.focus()
        win.moveTop()
      }
    })
    sampleTimer = setInterval(() => { void sampleMetrics() }, 500)
    const page = await instance.firstWindow()
    const appVersion = await instance.evaluate(({ app }) => app.getVersion())
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    const stage = page.locator('.studio-paper-stage').first()
    const draft = page.locator('.tiptap').first()
    await draft.waitFor({ timeout: 60000 })
    await page.waitForFunction(n => document.querySelectorAll('.latex-image-figure img').length === n, count, { timeout: 60000 })
    await page.waitForFunction(() => {
      const stageNode = document.querySelector('.studio-paper-stage')
      const box = stageNode?.getBoundingClientRect()
      const image = [...(stageNode?.querySelectorAll('.latex-image-figure img') || [])].find(item => {
        const rect = item.getBoundingClientRect()
        return rect.top < box.bottom && rect.bottom > box.top
      })
      return image?.complete && image.naturalWidth > 0
    }, null, { timeout: 30000 })
    const accessibility = await page.evaluate(() => window.desktopAPI?.accessibilityEnabled)
    const previewMode = await page.evaluate(() => window.desktopAPI?.testImagePreviewMode)
    assert.equal(accessibility, false, 'all runs must use the same accessibility setting')
    assert.equal(previewMode, mode, 'electron preload must expose the selected test-only image policy')
    const firstVisibleImage = await page.locator('.latex-image-figure img').evaluateAll(images => images.find(image => {
      const stageNode = document.querySelector('.studio-paper-stage')
      const box = stageNode.getBoundingClientRect()
      const rect = image.getBoundingClientRect()
      return rect.top < box.bottom && rect.bottom > box.top
    })?.naturalWidth)
    assert.equal(firstVisibleImage, mode === 'thumbnail' ? 640 : imageWidth)
    const startupMs = Date.now() - startedAt

    await page.evaluate(() => document.querySelector('.studio-paper-stage').scrollTo({ top: 0, behavior: 'instant' }))
    await wait(warmupMs)
    await sampleMetrics()
    const baselineMemorySamples = [...memorySamples]
    const scanStart = Date.now()
    const steps = 30
    const stepRecords = []
    const cacheSamples = []
    for (let step = 0; step <= steps; step++) {
      const position = step / steps
      await stage.evaluate((node, pos) => node.scrollTo({ top: (node.scrollHeight - node.clientHeight) * pos, behavior: 'instant' }), position)
      const settledImages = await page.waitForFunction(() => {
        const stageNode = document.querySelector('.studio-paper-stage')
        if (!stageNode) return false
        const box = stageNode.getBoundingClientRect()
        const visible = [...stageNode.querySelectorAll('.latex-image-figure img')].filter(image => {
          const rect = image.getBoundingClientRect()
          return rect.top < box.bottom && rect.bottom > box.top
        })
        if (!visible.every(image => image.complete && image.naturalWidth > 0)) return false
        return { count: visible.length }
      }, null, { timeout: 15000 })
      await wait(settleMs)
      await sampleMetrics()
      const visibleImageState = await stage.evaluate(node => {
        const box = node.getBoundingClientRect()
        const visible = [...node.querySelectorAll('.latex-image-figure img')].filter(image => {
          const rect = image.getBoundingClientRect()
          return rect.top < box.bottom && rect.bottom > box.top
        })
        return {
          visible: visible.length,
          decoded: visible.filter(image => image.complete && image.naturalWidth > 0).length,
          decodedInDocument: [...node.querySelectorAll('.latex-image-figure img')].filter(image => image.complete && image.naturalWidth > 0).length,
        }
      })
      assert.equal(visibleImageState.decoded, visibleImageState.visible)
      const cacheState = await page.evaluate(() => globalThis.__vietlatexTestImagePreviewCacheStats?.() || null)
      if (cacheState) cacheSamples.push(cacheState)
      stepRecords.push({ step, position, visibleImages: (await settledImages.jsonValue()).count, ...visibleImageState, cache: cacheState })
    }
    const scrollMs = Date.now() - scanStart
    await wait(1000)
    await sampleMetrics()
    const documentState = await draft.evaluate((element, expectedSources) => {
      const images = [...element.querySelectorAll('.latex-image-figure img')]
      const originals = []
      element.editor.state.doc.descendants(node => { if (node.type.name === 'imageBlock') originals.push(node.attrs.src) })
      return {
        images: images.length,
        blobSources: images.filter(image => image.getAttribute('src')?.startsWith('blob:')).length,
        originalSourcesInDom: images.filter(image => image.getAttribute('src')?.startsWith('data:image/')).length,
        unloadedSources: images.filter(image => !image.hasAttribute('src')).length,
        decodedImages: images.filter(image => image.complete && image.naturalWidth > 0).length,
        maxDecodedEdge: Math.max(0, ...images.map(image => Math.max(image.naturalWidth, image.naturalHeight))),
        retainedOriginals: originals.length === expectedSources.length && originals.every((src, index) => src === expectedSources[index]),
        height: document.querySelector('.studio-paper-stage')?.scrollHeight || 0,
      }
    }, sources)
    assert.equal(documentState.images, count)
    assert.ok(documentState.retainedOriginals, 'all source data must remain in the document')
    assert.deepEqual(errors, [])
    const finalCache = await page.evaluate(() => globalThis.__vietlatexTestImagePreviewCacheStats?.() || null)
    const cache = finalCache ? {
      final: finalCache,
      peakBytes: Math.max(...cacheSamples.map(sample => sample.bytes), finalCache.bytes),
      peakEntries: Math.max(...cacheSamples.map(sample => sample.entries), finalCache.entries),
    } : null
    const postWarmupSamples = memorySamples.slice(baselineMemorySamples.length)
    const baseline = baselineMemorySamples.at(-1) || memorySamples[0]
    const deltas = postWarmupSamples.map(sample => ({
      t: sample.t,
      electronMiB: round(sample.electronMiB - baseline.electronMiB),
      rendererMiB: round(sample.rendererMiB - baseline.rendererMiB),
      cpuPercent: sample.cpuPercent,
    }))
    return {
      pair,
      mode,
      runStartedAt,
      runCompletedAt: new Date().toISOString(),
      appVersion,
      startupMs,
      scrollMs,
      accessibilityEnabled: accessibility,
      foreground: true,
      warmupMs,
      settleMs,
      documentState,
      cache,
      memory: {
        absoluteMedian: {
          electronMiB: round(median(postWarmupSamples.map(sample => sample.electronMiB))),
          rendererMiB: round(median(postWarmupSamples.map(sample => sample.rendererMiB))),
        },
        absolutePeak: {
          electronMiB: round(Math.max(...postWarmupSamples.map(sample => sample.electronMiB))),
          rendererMiB: round(Math.max(...postWarmupSamples.map(sample => sample.rendererMiB))),
        },
        deltaMedian: {
          electronMiB: round(median(deltas.map(sample => sample.electronMiB))),
          rendererMiB: round(median(deltas.map(sample => sample.rendererMiB))),
        },
        deltaPeak: {
          electronMiB: round(Math.max(...deltas.map(sample => sample.electronMiB))),
          rendererMiB: round(Math.max(...deltas.map(sample => sample.rendererMiB))),
        },
        cpuPeakPercent: round(Math.max(...postWarmupSamples.map(sample => sample.cpuPercent))),
        samples: postWarmupSamples,
      },
      scrollSteps: stepRecords,
    }
  } finally {
    clearInterval(sampleTimer)
    if (instance) {
      const appProcess = instance.process()
      await Promise.race([instance.close().catch(() => {}), wait(5000)])
      if (appProcess.exitCode === null && appProcess.pid) {
        await Promise.race([new Promise(resolve => appProcess.once('exit', resolve)), wait(2000)])
      }
      if (appProcess.exitCode === null && appProcess.pid) {
        if (process.platform === 'win32') {
          const result = spawnSync('taskkill.exe', ['/PID', String(appProcess.pid), '/T', '/F'], { encoding: 'utf8', windowsHide: true })
          if (result.status !== 0 && appProcess.exitCode === null) console.error(`Could not cleanly stop benchmark Electron tree (${appProcess.pid}): ${result.stderr || result.error || result.status}`)
        } else appProcess.kill('SIGTERM')
        await Promise.race([new Promise(resolve => appProcess.once('exit', resolve)), wait(5000)])
      }
    }
    await rm(userData, { recursive: true, force: true, maxRetries: 5 })
  }
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

const results = []
for (let pair = 1; pair <= repetitions; pair++) {
  const modes = pair % 2 ? ['original', 'thumbnail'] : ['thumbnail', 'original']
  for (const mode of modes) {
    const sample = await run(mode, pair)
    results.push(sample)
    await writeProgress(results)
    console.log(`Pair ${pair}/${repetitions} ${mode} complete`, {
      startupMs: sample.startupMs,
      scrollMs: sample.scrollMs,
      rendererPeakMiB: sample.memory.absolutePeak.rendererMiB,
      electronPeakMiB: sample.memory.absolutePeak.electronMiB,
      decodedImages: sample.documentState.decodedImages,
      cache: sample.cache,
    })
  }
}

assert.equal(results.filter(sample => sample.mode === 'original').length, repetitions)
assert.equal(results.filter(sample => sample.mode === 'thumbnail').length, repetitions)

function summarize(mode) {
  const samples = results.filter(sample => sample.mode === mode)
  const statistics = selector => {
    const values = samples.map(selector)
    return { min: round(Math.min(...values)), median: round(median(values)), max: round(Math.max(...values)) }
  }
  return {
    mode,
    runs: samples.length,
    startupMs: statistics(sample => sample.startupMs),
    scrollMs: statistics(sample => sample.scrollMs),
    electronMedianMiB: statistics(sample => sample.memory.absoluteMedian.electronMiB),
    electronPeakMiB: statistics(sample => sample.memory.absolutePeak.electronMiB),
    rendererMedianMiB: statistics(sample => sample.memory.absoluteMedian.rendererMiB),
    rendererPeakMiB: statistics(sample => sample.memory.absolutePeak.rendererMiB),
    deltaElectronPeakMiB: statistics(sample => sample.memory.deltaPeak.electronMiB),
    deltaRendererPeakMiB: statistics(sample => sample.memory.deltaPeak.rendererMiB),
    cpuPeakPercent: statistics(sample => sample.memory.cpuPeakPercent),
    decodedImagesAfterSweep: statistics(sample => sample.documentState.decodedImages),
    maxDecodedEdge: statistics(sample => sample.documentState.maxDecodedEdge),
    cacheBytesPeak: statistics(sample => sample.cache?.peakBytes || 0),
    cacheEntriesPeak: statistics(sample => sample.cache?.peakEntries || 0),
    maxConcurrentDecodedImages: statistics(sample => Math.max(...sample.scrollSteps.map(step => step.decodedInDocument))),
  }
}

const summary = {
  original: summarize('original'),
  thumbnail: summarize('thumbnail'),
}
await writeProgress(results)
const report = JSON.parse(await readFile(output, 'utf8'))
report.summary = summary
report.notes = `Five paired foreground runs in alternating mode order. Both use accessibility=false, the same 30 ${imageWidth}x${imageHeight} JPEG data URLs below the ${DATA_URL_CHAR_LIMIT} character source cap, same profile shape, same 2.5 s warmup, 31 scroll positions and 350 ms settle per position. Memory samples are sampled every 500 ms plus each scroll step; peak is sampled working set and may miss brief spikes. Electron working set sums app metrics, renderer is process type Tab. Startup ends when the initial visible image is decoded. Scroll timing includes wait for visible images to decode and fixed settle time. Original/thumbnail selection is forced by a test-only CLI flag; no app UI preference changes. Cache stats and source retention are captured.`
await writeFile(output, JSON.stringify(report, null, 2))
console.log('Controlled PERF-06 summary:', summary)
console.log('Saved controlled image benchmark results to', output)
