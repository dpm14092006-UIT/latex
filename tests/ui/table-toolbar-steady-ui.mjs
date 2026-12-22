// Leaving a table hides the table toolbar above the page. The click that
// leaves it must still land where it was aimed, and the text must not jump.
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import { createProject, createTask } from '../../src/services/workspace/WorkspaceData.js'
import { useClassicUi } from '../support/classic-ui.mjs'

const paragraph = text => ({ type: 'paragraph', content: [{ type: 'text', text }] })
const cell = text => ({ type: 'tableCell', content: [paragraph(text)] })
const table = { type: 'table', content: [1, 2, 3].map(row => ({ type: 'tableRow', content: [cell(`A${row}`), cell(`B${row}`)] })) }
const doc = { type: 'doc', content: [
  paragraph('Target near the top'),
  ...Array.from({ length: 30 }, (_, index) => paragraph(`Filler paragraph ${index + 1}`)),
  table,
  paragraph('Target after the table'),
  ...Array.from({ length: 10 }, (_, index) => paragraph(`Closing paragraph ${index + 1}`)),
] }
const project = createProject('Toolbar', createTask('Steady', doc))
const server = await createServer({ server: { host: '127.0.0.1', port: 0 } })
await server.listen()
let browser
try {
  browser = await chromium.launch()
  const page = await browser.newPage({ viewport: { width: 1200, height: 900 } })
  page.setDefaultTimeout(10000)
  await page.addInitScript(project => {
    if (!localStorage.getItem('latex-workspace-v1')) localStorage.setItem('latex-workspace-v1', JSON.stringify({ projects: [project], activeProjectId: project.id, mode: 'write' }))
    localStorage.setItem('latex-pdf-batch-mode', 'manual')
  }, project)
  await useClassicUi(page)
  await page.goto(server.resolvedUrls.local[0])
  const draft = page.locator('.tiptap')
  const toolbar = page.getByRole('toolbar', { name: 'Công cụ bảng' })
  const selectedText = () => draft.evaluate(element => {
    const { state } = element.editor
    return state.selection.$from.parent.textContent
  })
  const enterTable = async () => {
    await draft.getByText('B2', { exact: true }).click()
    await toolbar.waitFor()
  }

  // Scrolled document: the text under the pointer keeps its place.
  await draft.getByText('B2', { exact: true }).scrollIntoViewIfNeeded()
  await enterTable()
  const target = draft.getByText('Target after the table', { exact: true })
  await target.scrollIntoViewIfNeeded()
  const before = (await target.boundingBox()).y
  await target.click()
  await toolbar.waitFor({ state: 'detached' })
  assert.equal(await selectedText(), 'Target after the table')
  const after = (await target.boundingBox()).y
  assert.ok(Math.abs(after - before) <= 1, `text after the table stays in place when the toolbar closes (${before} -> ${after})`)

  // Top of the document: there is no room to scroll, but the click still lands.
  await enterTable()
  await page.locator('.studio-paper-stage').evaluate(stage => { stage.scrollTop = 0 })
  await draft.getByText('Target near the top', { exact: true }).click()
  await toolbar.waitFor({ state: 'detached' })
  assert.equal(await selectedText(), 'Target near the top')

  // One row of tools; row, column and delete commands live in the "Thêm" menu.
  await enterTable()
  const tops = await toolbar.evaluate(element => [...element.children].map(child => child.getBoundingClientRect().top))
  assert.ok(Math.max(...tops) - Math.min(...tops) < 10, `table tools fit on one row at 1200 px (${tops.join(', ')})`)
  const rowCount = () => draft.locator('table tr').count()
  const rowsBefore = await rowCount()
  await toolbar.getByRole('button', { name: 'Thêm lệnh bảng', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Thêm hàng phía dưới', exact: true }).click()
  assert.equal(await rowCount(), rowsBefore + 1)
  await toolbar.waitFor()
  console.log('Table toolbar steady UI passed')
} finally {
  await browser?.close()
  await server.close()
}
