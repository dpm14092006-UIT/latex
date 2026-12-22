// CVs: paste a master, split off a version, compare, and never lose the hand-written source.
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import { createProject, createTask } from '../../src/services/workspace/WorkspaceData.js'

const latex = String.raw`\documentclass{article}
\title{Resume}
\begin{document}
\section{Học vấn}
UIT, 2023 đến 2027
\section{Kinh nghiệm}
Thực tập sinh
\section{Sở thích}
Cờ vua
\end{document}`
const project = createProject('Luận văn', createTask('Bài viết', { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Đoạn mở đầu.' }] }] }))
const server = await createServer({ server: { host: '127.0.0.1', port: 0, watch: null, hmr: false } })
await server.listen()
let browser
try {
  browser = await chromium.launch()
  await Promise.all(['sheet', 'classic'].map(async ui => {
    const page = await browser.newPage({ viewport: { width: 1500, height: 900 } })
    page.setDefaultTimeout(20_000)
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.addInitScript(({ value, ui }) => {
      if (sessionStorage.getItem('seeded')) return
      sessionStorage.setItem('seeded', '1')
      localStorage.setItem('latex-ui', ui)
      localStorage.setItem('latex-workspace-v1', JSON.stringify({ version: 1, projects: [value], activeProjectId: value.id }))
      localStorage.setItem('latex-pdf-batch-mode', 'manual')
    }, { value: project, ui })
    await page.goto(server.resolvedUrls.local[0])
    await page.locator('.tiptap p').first().waitFor()
    const shot = async name => {
      if (!process.env.CV_SHOTS) return
      for (const theme of ['light', 'dark']) {
        await page.evaluate(theme => { globalThis.document.documentElement.dataset.theme = theme }, theme)
        await page.waitForTimeout(250)
        await page.screenshot({ path: `${process.env.CV_SHOTS}/cv-${ui}-${name}-${theme}.png` })
      }
    }
    const stored = async () => {
      await page.waitForTimeout(700)
      return page.evaluate(() => JSON.parse(localStorage.getItem('latex-workspace-v1')).projects.find(item => item.kind === 'cv').tasks)
    }
    const desk = page.getByRole('region', { name: 'Quản lý CV' })
    const openDesk = async () => { await page.getByRole('button', { name: 'Về màn hình chính' }).first().click(); if (!await desk.isVisible()) await page.getByTestId('stream-cv').click() }

    await openDesk()
    await desk.getByRole('button', { name: 'Tạo CV gốc' }).click()
    await desk.getByRole('alert').waitFor()
    await desk.getByLabel('Tên CV').fill('CV tiếng Việt')
    await desk.getByRole('textbox', { name: 'Code LaTeX' }).fill(latex)
    await shot('new')
    await desk.getByRole('button', { name: 'Tạo CV gốc' }).click()

    // The code opens beside the PDF; there is no draft that could replace it.
    await page.locator('.cm-content').waitFor()
    assert.equal(await page.getByTestId('kind-draft').count(), 0)
    await page.waitForTimeout(1500)
    assert.equal(await page.getByTestId('doc-title').inputValue(), 'CV tiếng Việt', 'the LaTeX \\title must not rename a CV')
    await shot('open')

    await openDesk()
    await desk.getByRole('button', { name: 'Tạo bản theo vị trí' }).click()
    await desk.getByLabel('Tên bản').fill('Công ty A, Backend')
    await desk.getByLabel('Sở thích').uncheck()
    await shot('version')
    await desk.getByRole('button', { name: 'Tạo bản', exact: true }).click()
    await page.waitForFunction(() => globalThis.document.querySelector('[data-testid="doc-title"]')?.value === 'Công ty A, Backend')
    let tasks = await stored()
    assert.equal(tasks[0].sourceDraft, latex)
    assert.ok(tasks[1].cvBase === tasks[0].id && tasks[1].sourceDraft.includes('%[ẩn] Cờ vua'))
    assert.ok(tasks.every(task => task.sourceEdited))

    // Editing a version leaves its master alone.
    await page.locator('.cm-line', { hasText: 'Thực tập sinh' }).click()
    await page.keyboard.press('End')
    await page.keyboard.type(' Go')
    await openDesk()
    const act = async name => { await desk.getByRole('button', { name: 'Thao tác với Công ty A, Backend' }).click(); await page.getByRole('menuitem', { name, exact: true }).click() }
    await act('So với CV gốc')
    assert.deepEqual(await desk.locator('.cv-diff li').allInnerTexts().then(rows => rows.map(row => row.replace(/\s+/gu, ' ').trim()).sort()), ['Bỏ Cờ vua', 'Bỏ Thực tập sinh', 'Bỏ \\section{Sở thích}', 'Thêm Thực tập sinh Go'].sort())
    await shot('compare')
    await act('Chọn mục hiện hoặc ẩn')
    await desk.getByLabel('Sở thích').check()
    await desk.getByRole('button', { name: 'Lưu', exact: true }).click()
    tasks = await stored()
    assert.equal(tasks[1].sourceDraft, latex.replace('Thực tập sinh', 'Thực tập sinh Go'))
    assert.equal(tasks[0].sourceDraft, latex)

    // The two shelves stay apart, and a normal document still opens as a draft.
    await desk.getByRole('button', { name: 'Tài liệu', exact: true }).click()
    const home = page.getByRole('region', { name: 'Màn hình chính' })
    await home.waitFor()
    assert.equal(await home.getByText('Công ty A, Backend').count(), 0)
    await shot('home')
    await home.getByRole('button', { name: 'Bài viết' }).first().click()
    await page.locator('.tiptap p', { hasText: 'Đoạn mở đầu.' }).waitFor({ state: 'visible' })
    assert.deepEqual(errors, [])
  }))
  console.log('CV area passed')
} finally { await browser?.close(); await server.close() }
