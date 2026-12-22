// The usage meter counts real clicks, menus, shortcuts and palette commands once each.
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import { createProject, createTask } from '../../src/services/workspace/WorkspaceData.js'

// Both titles match a feature name, and must not be counted when opened.
const project = createProject('Lịch sử', createTask('Thư viện mẫu', { type: 'doc', content: [{ type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'Trích dẫn' }] }, { type: 'paragraph', content: [{ type: 'text', text: 'Đoạn mở đầu.' }] }] }))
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
    await page.locator('.tiptap p').first().click()
    const counts = () => page.evaluate(() => Object.fromEntries(Object.entries(JSON.parse(localStorage.getItem('latex-usage-v1') || '{}').features || {}).map(([id, entry]) => [id, entry.count])))
    const openMenu = async (menu, item) => {
      await page.getByRole('button', { name: menu, exact: true }).click()
      if (item) await page.getByRole('menuitem', { name: item, exact: true }).click()
    }
    const before = await counts()
    const added = async () => Object.fromEntries(Object.entries(await counts()).map(([id, count]) => [id, count - (before[id] || 0)]).filter(([, count]) => count))

    // A shortcut in the draft, and the same feature from the palette with Enter.
    await page.keyboard.press('Control+b')
    assert.deepEqual(await added(), { emphasis: 1 }, ui)
    await page.keyboard.press('Control+k')
    await page.getByRole('textbox', { name: 'Tìm lệnh' }).fill('Tài liệu tham khảo')
    const labels = await page.locator('.mono-command-results button').allTextContents()
    assert.equal(new Set(labels.map(label => label.split(' · ')[0])).size, labels.length, `no command twice: ${labels}`)
    await page.keyboard.press('Enter')
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('latex-usage-v1')).features.references)
    assert.deepEqual(await added(), { emphasis: 1, commands: 1, references: 1 }, ui)
    const references = page.getByRole('dialog', { name: 'Tài liệu tham khảo' })
    await references.waitFor()
    await page.keyboard.press('Escape')
    await references.waitFor({ state: 'detached' })

    // Headings and documents named like a feature are not features.
    await page.getByRole('navigation', { name: 'Mục lục bản thảo' }).getByRole('button', { name: 'Trích dẫn' }).click()
    if (ui === 'sheet') {
      await openMenu('Tài liệu trong thư mục Lịch sử', 'Thư viện mẫu')
      assert.deepEqual(await added(), { emphasis: 1, commands: 1, references: 1 })
      await page.getByTestId('lens').click()
      assert.equal((await added()).lens, 1)
      await page.getByTestId('lens').click()
    } else await page.locator('.mono-doc-item').first().click()
    const expected = ui === 'sheet' ? { emphasis: 1, commands: 1, references: 1, lens: 1 } : { emphasis: 1, commands: 1, references: 1 }
    assert.deepEqual(await added(), expected, ui)

    // The numbers, from the Help menu.
    if (ui === 'sheet') await openMenu('Menu tài liệu', 'Trợ giúp')
    else await openMenu('Trợ giúp')
    await page.getByRole('menuitem', { name: 'Mức sử dụng tính năng' }).click()
    const panel = page.getByRole('region', { name: 'Mức sử dụng tính năng' })
    await panel.getByText('In đậm, in nghiêng, gạch chân').waitFor()
    assert.equal(await panel.locator('.studio-manager-row').count(), Object.keys(expected).length)
    for (const theme of ['light', 'dark']) {
      await page.evaluate(theme => { globalThis.document.documentElement.dataset.theme = theme }, theme)
      if (process.env.USAGE_SHOTS) await page.screenshot({ path: `${process.env.USAGE_SHOTS}/usage-${ui}-${theme}.png` })
    }
    await panel.getByRole('button', { name: 'Danh sách tính năng' }).click()
    await panel.getByText('Chèn công thức', { exact: false }).first().waitFor()
    assert.ok(await panel.locator('.studio-manager-row').count() > 60)
    await panel.getByRole('button', { name: 'Đếm lại từ đầu' }).click()
    await panel.getByRole('button', { name: 'Xóa và đếm lại' }).click()
    assert.deepEqual(await counts(), {})
    assert.deepEqual(errors, [])
  }))
  console.log('Usage meter passed')
} finally { await browser?.close(); await server.close() }
