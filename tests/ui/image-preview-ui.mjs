/* global document, window */
import assert from 'node:assert/strict'
import { createCanvas } from '@napi-rs/canvas'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import { createProject, createTask } from '../../src/services/workspace/WorkspaceData.js'

const count = 30
const mode = process.env.VIETLATEX_IMAGE_PREVIEW_MODE === 'original' ? 'original-fallback' : 'thumbnail'
const originalFallback = mode === 'original-fallback'
const sources = Array.from({ length: count }, (_, index) => {
  const width = index === 1 ? 1800 : 2400
  const height = index === 1 ? 1200 : 1600
  const canvas = createCanvas(width, height)
  const context = canvas.getContext('2d')
  context.fillStyle = `hsl(${index * 23} 64% 42%)`
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.fillStyle = '#ffffff'
  context.font = 'bold 120px sans-serif'
  context.fillText(`Image ${index + 1}`, 90, 190)
  context.beginPath()
  context.arc(width / 2 + index * 3, height / 2, Math.min(width, height) * 0.2, 0, Math.PI * 2)
  context.fillStyle = `hsl(${(index * 23 + 150) % 360} 72% 56%)`
  context.fill()
  return `data:image/jpeg;base64,${canvas.toBuffer('image/jpeg', { quality: 0.84 }).toString('base64')}`
})
const content = []
for (let index = 0; index < count; index++) {
  content.push({ type: 'paragraph', content: [{ type: 'text', text: `Figure ${index + 1}` }] })
  content.push({ type: 'imageBlock', attrs: { src: sources[index], alt: `Original ${index + 1}`, filename: `image-${index + 1}.jpg`, caption: '' } })
}
const project = createProject('Ảnh dung lượng lớn', createTask('Ảnh', { type: 'doc', content }))
const server = await createServer({ server: { host: '127.0.0.1', port: 0, watch: null, hmr: false } })
await server.listen()
let browser
try {
  browser = await chromium.launch()
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 } })
  page.setDefaultTimeout(25000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => { if (message.type() === 'error') console.log('Browser console error:', message.text()) })
  await page.addInitScript(({ project, originalFallback }) => {
    if (originalFallback) Object.defineProperty(window, 'desktopAPI', { configurable: true, value: { accessibilityEnabled: true, onFlushBeforeClose: () => () => {} } })
    localStorage.setItem('latex-workspace-v1', JSON.stringify({ version: 1, projects: [project], activeProjectId: project.id, mode: 'write' }))
    localStorage.setItem('latex-pdf-batch-mode', 'manual')
  }, { project, originalFallback })
  await page.goto(server.resolvedUrls.local[0])
  const stage = page.locator('.studio-paper-stage').first()
  try { await stage.waitFor() } catch (error) {
    console.log('Page after studio did not load:', await page.locator('body').innerText().catch(() => ''), errors)
    throw error
  }
  const images = page.locator('.latex-image-figure img')
  await images.nth(count - 1).waitFor({ state: 'attached' })
  try { await page.waitForFunction(originalFallback => {
    const image = document.querySelector('.latex-image-figure img')
    return originalFallback
      ? image?.src.startsWith('data:image/jpeg') && image.naturalWidth === 2400
      : image?.src.startsWith('blob:') && image.naturalWidth === 640
  }, originalFallback) } catch (error) {
    console.log('First image did not reach the expected source:', await page.evaluate(() => {
      const image = document.querySelector('.latex-image-figure img')
      return { desktopAPI: window.desktopAPI, srcPrefix: image?.getAttribute('src')?.slice(0, 40), naturalWidth: image?.naturalWidth, complete: image?.complete }
    }), errors)
    throw error
  }
  // The page settles just after opening; a slow machine can still be laying it out when the first image arrives.
  await stage.evaluate(async node => {
    let height = 0, since = performance.now()
    while (performance.now() - since < 750) {
      if (node.scrollHeight !== height) { height = node.scrollHeight; since = performance.now() }
      await new Promise(resolve => setTimeout(resolve, 50))
    }
  })
  const scanStarted = await page.evaluate(() => performance.now())
  const initialState = await stage.evaluate(node => ({
    height: node.scrollHeight,
    images: [...node.querySelectorAll('.latex-image-figure img')].map(image => ({ src: image.getAttribute('src') || '', width: image.naturalWidth, height: image.naturalHeight })),
  }))
  assert.equal(initialState.images.length, count)
  if (originalFallback) {
    assert.ok(initialState.images.every(image => image.src.startsWith('data:image/jpeg')))
  } else {
    assert.ok(initialState.images.filter(image => image.src.startsWith('blob:')).length > 0)
    assert.ok(initialState.images.filter(image => image.src.startsWith('blob:')).length < count, 'offscreen image sources should stay unloaded')
    assert.ok(initialState.images.filter(image => image.src.startsWith('blob:')).every(image => image.width <= 640 && image.height <= 640))
    assert.ok(initialState.images[1].src.startsWith('data:image/jpeg'), 'images at or below the decode threshold should keep their original source')
  }
  const previewStats = await page.evaluate(async () => (await import('/src/services/images/ImagePreviewCache.js')).imagePreviewCacheStats())
  assert.ok(previewStats.bytes <= 8 * 1024 * 1024)
  assert.ok(previewStats.entries <= 48)
  assert.ok(previewStats.activeDecodes <= 2)

  const firstImage = images.first()
  const firstPreviewUrl = await firstImage.getAttribute('src')
  const firstCaption = page.locator('.latex-image-caption').first()
  await firstCaption.fill('Preview must not replace source')
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('latex-workspace-v1')).projects[0].tasks[0].document.content.some(node => node.type === 'imageBlock' && node.attrs.caption === 'Preview must not replace source'))
  assert.equal(await firstImage.getAttribute('src'), firstPreviewUrl, 'caption edits should keep the loaded thumbnail')
  const storedOriginal = await page.evaluate(() => JSON.parse(localStorage.getItem('latex-workspace-v1')).projects[0].tasks[0].document.content.find(node => node.type === 'imageBlock')?.attrs.src)
  assert.equal(storedOriginal, sources[0], 'the document must keep original image bytes')

  await stage.evaluate(node => node.scrollTo({ top: node.scrollHeight, behavior: 'instant' }))
  if (originalFallback) {
    assert.ok((await firstImage.getAttribute('src'))?.startsWith('data:image/jpeg'))
  } else await page.waitForFunction(() => !document.querySelector('.latex-image-figure img')?.hasAttribute('src'))
  await page.waitForFunction(originalFallback => {
    const image = [...document.querySelectorAll('.latex-image-figure img')].at(-1)
    return originalFallback
      ? image?.src.startsWith('data:image/jpeg') && image.naturalWidth === 2400
      : image?.src.startsWith('blob:') && image.naturalWidth === 640
  }, originalFallback)
  const bottomHeight = await stage.evaluate(node => node.scrollHeight)
  assert.equal(bottomHeight, initialState.height, 'reserving image dimensions should keep document height stable')

  await stage.evaluate(node => node.scrollTo({ top: 0, behavior: 'instant' }))
  await page.waitForFunction(originalFallback => {
    const image = document.querySelector('.latex-image-figure img')
    return originalFallback
      ? image?.src.startsWith('data:image/jpeg') && image.naturalWidth === 2400
      : image?.src.startsWith('blob:') && image.naturalWidth === 640
  }, originalFallback)
  assert.equal(await firstImage.getAttribute('src'), firstPreviewUrl, 'cached preview should be reused after scrolling back')
  assert.deepEqual(errors, [])
  const scanMs = Math.round((await page.evaluate(() => performance.now())) - scanStarted)
  const heap = await page.evaluate(() => performance.memory?.usedJSHeapSize || null)
  console.log('Thirty-image source mode, cache and scroll layout passed.', { mode, stageHeight: initialState.height, scanMs, rendererJsHeapBytes: heap, ...previewStats })
} finally {
  await browser?.close()
  await server.close()
}

