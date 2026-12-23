import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import { createProject, createTask } from '../../src/services/workspace/WorkspaceData.js'

const paragraphs = [
  'CPU must be introduced before it is used.',
  'Central Processing Unit (CPU) handles instructions. CPU is used again.',
  'Graphics Processing Unit (GPU) processes images.',
  'General Purpose Unit (GPU) has another meaning.',
].map(text => ({ type: 'paragraph', content: [{ type: 'text', text }] }))
const project = createProject('Kiểm thử danh mục', createTask('Bản thảo', { type: 'doc', content: paragraphs }))
const server = await createServer({ server: { host: '127.0.0.1', port: 0, watch: null, hmr: false } })
await server.listen()
let browser
try {
  browser = await chromium.launch()
  const page = await browser.newPage({ acceptDownloads: true })
  page.setDefaultTimeout(15_000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.addInitScript(value => {
    localStorage.setItem('latex-workspace-v1', JSON.stringify({ version: 1, projects: [value], activeProjectId: value.id, mode: 'write' }))
    localStorage.setItem('latex-pdf-batch-mode', 'manual')
  }, project)
  await page.goto(server.resolvedUrls.local[0])
  await page.locator('.tiptap').waitFor()
  await page.keyboard.press('Control+k')
  await page.getByRole('combobox', { name: 'Tìm lệnh' }).fill('kiem tra du an')
  await page.getByRole('option', { name: /Kiểm tra dự án trước/ }).click()
  const dialog = page.locator('.mono-command')
  await dialog.getByText('Danh mục từ viết tắt · 2').waitFor()
  await dialog.getByText(/CPU.*Dùng trước định nghĩa 1 lần/).waitFor()
  await dialog.getByText(/GPU.*Định nghĩa không nhất quán/).waitFor()
  const downloadPromise = page.waitForEvent('download')
  await dialog.getByRole('button', { name: 'Tải danh mục LaTeX' }).click()
  const download = await downloadPromise
  const path = await download.path()
  const contents = await readFile(path, 'utf8')
  assert.match(contents, /\\section\*\{List of Abbreviations\}/)
  assert.match(contents, /\\item\[CPU\] Central Processing Unit/)
  assert.doesNotMatch(contents, /\\item\[GPU\]/)
  assert.deepEqual(errors, [])
  console.log('Abbreviation review and LaTeX export passed')
} finally {
  await browser?.close()
  await server.close()
}
