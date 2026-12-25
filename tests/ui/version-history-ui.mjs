/* global window, document, getComputedStyle */
// UI test for the per-document version history ("Lịch sử phiên bản").
// Part 1 mounts the dialog alone (tests/fixtures/version-history) with a fake
// desktopAPI and checks the edits, the comparison, restoring, dark theme and 390px.
// Part 2 opens the real app via Tệp → Lịch sử phiên bản with the same fake API.
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import { createProject, createTask } from '../../src/services/workspace/WorkspaceData.js'
import { openMenu } from '../support/sheet-ui.mjs'

const output = 'artifacts/version-history-ui'
await mkdir(output, { recursive: true })
const paragraph = text => ({ type: 'paragraph', content: [{ type: 'text', text }] })
const heading = text => ({ type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text }] })
const currentDocument = { type: 'doc', content: [heading('Đạo hàm'), paragraph('Phần chung không đổi.'), { type: 'paragraph', content: [{ type: 'text', text: 'Dòng mới thêm ' }, { type: 'inlineMath', attrs: { latex: 'x^2' } }] }] }
const olderDocument = { type: 'doc', content: [heading('Đạo hàm'), paragraph('Dòng đã xoá trong bản mới.'), paragraph('Phần chung không đổi.')] }
const editorDocument = { type: 'doc', content: [heading('Đạo hàm'), paragraph('Phần chung không đổi.'), paragraph('Dòng mới thêm')] }
const task = createTask('Đạo hàm & ứng dụng', currentDocument)
const project = createProject('Nghiên cứu', task)
const workspace = { version: 1, projects: [project], activeProjectId: project.id, mode: 'write', activeTab: 'write', pdfMode: 'manual' }
const olderTask = { ...structuredClone(task), document: olderDocument, sourceDraft: '\\section{Đạo hàm}\n$x^2$' }
const otherProject = createProject('Khác', createTask('Tài liệu khác'))
const backups = {
  'snapshot-2000-aaaa.json': { version: 1, projects: [{ ...structuredClone(project), tasks: [olderTask] }], activeProjectId: project.id },
  'snapshot-1000-bbbb.json': { version: 1, projects: [otherProject], activeProjectId: otherProject.id },
  'snapshot-0500-cccc.json': { version: 1, projects: [{ ...structuredClone(project), tasks: [{ ...olderTask, document: {type:'doc',content:[paragraph('Đối chiếu lịch sử')]}}] }], activeProjectId: project.id },
}

function installDesktopApi({ workspace, backups }) {
  Object.defineProperty(window.navigator, 'clipboard', { value: { writeText: async value => {
    if (window.__denyCopy) throw new Error('blocked')
    window.__copiedText = value
  } } })
  const now = Date.UTC(2026, 11, 10, 8, 30)
  window.__backupCalls = 0
  const pinned = new Set()
  window.desktopAPI = {
    platform: 'win32',
    loadWorkspace: async () => workspace,
    saveWorkspace: async () => ({ saved: true }),
    onFlushBeforeClose: () => () => {},
    completeClose: () => {},
    backupWorkspace: async () => { window.__backupCalls += 1 },
    listBackups: async () => Object.keys(backups).map((id, index) => ({ id, pinned: pinned.has(id), createdAt: now - index * 3_600_000, size: 2048 * (index + 1) })),
    pinBackup: async (id, value) => value ? pinned.add(id) : pinned.delete(id),
    readBackup: async id => { if (!backups[id]) throw new Error('missing'); return structuredClone(backups[id]) },
    compileLatex: async () => { throw new Error('Không biên dịch trong kiểm thử.') },
  }
}

const port = 5199
const server = await createServer({ server: { host: '127.0.0.1', port, strictPort: true } })
await server.listen()
let browser
try {
  browser = await chromium.launch({ headless: true })
  const errors = []
  const newPage = async (viewport, fixture) => {
    const page = await browser.newPage({ viewport })
    page.setDefaultTimeout(10000)
    page.on('pageerror', error => errors.push(error.message))
    await page.addInitScript(installDesktopApi, { workspace, backups })
    if (fixture) await page.addInitScript(value => { window.__versionFixture = value }, fixture)
    return page
  }
  const fixtureUrl = `http://127.0.0.1:${port}/tests/fixtures/version-history/index.html`

  // Part 1: the dialog on its own.
  const page = await newPage({ width: 1280, height: 900 }, { task, theme: 'light', editorDocument })
  await page.goto(fixtureUrl)
  const dialog = page.getByRole('dialog', { name: 'Lịch sử phiên bản' })
  await dialog.waitFor()
  const edits = dialog.getByRole('navigation', { name: 'Các lần sửa' })
  const older = edits.locator('[data-id="snapshot-2000-aaaa.json"]'), oldest = edits.locator('[data-id="snapshot-0500-cccc.json"]')
  await oldest.waitFor()
  assert.equal(await dialog.getByRole('slider').count(), 0, 'no version slider')
  assert.equal(await edits.getByRole('button').count(), 3, 'the current version and two backups; the one without this document is left out')
  assert.match(await older.innerText(), /Đạo hàm/u, 'an edit names the section it changed')
  assert.match(await oldest.innerText(), /Bản cũ nhất còn giữ/u)
  assert.ok(await older.locator('.history-strip i').count() > 0, 'an edit marks where in the document it is')

  // The current version opens first and shows what changed since the last backup.
  const compare = dialog.getByRole('region', { name: 'So sánh nội dung' })
  assert.deepEqual(await compare.locator('ins').allTextContents(), ['Thêm: Dòng mới thêm'], 'the comparison uses the open editor, not the last saved task')
  assert.deepEqual(await compare.locator('del').allTextContents(), ['Bỏ: Dòng đã xoá trong bản mới.'])
  assert.match(await dialog.locator('.version-stats').innerText(), /\+3\s+−6\s+từ, ở 1 mục/u)
  const boxes = await Promise.all(['del', 'ins'].map(tag => compare.locator(tag).first().boundingBox()))
  assert.ok(boxes[0].x + boxes[0].width <= boxes[1].x, 'before is on the left, after on the right')
  await dialog.getByRole('button', { name: 'Cách đối chiếu' }).click()
  const merged = await Promise.all(['del', 'ins'].map(tag => compare.locator(tag).first().boundingBox()))
  assert.ok(Math.abs(merged[0].x - merged[1].x) < 1, 'merged view is one column')
  assert.equal(await compare.locator('del').first().evaluate(node => getComputedStyle(node).textDecorationLine), 'line-through')
  await page.reload()
  await oldest.waitFor()
  assert.equal(await dialog.getByRole('button', { name: 'Cách đối chiếu' }).getAttribute('data-value'), 'merged', 'the layout is remembered')
  await dialog.getByRole('button', { name: 'Cách đối chiếu' }).click()
  assert.notEqual(await compare.locator('.history-cell[data-tone=add]').first().evaluate(node => getComputedStyle(node).backgroundColor), 'rgba(0, 0, 0, 0)', 'additions are highlighted')
  await page.screenshot({ path: `${output}/light.png` })

  // Take one section back from the older side: preview, apply, undo.
  await compare.getByRole('button', { name: 'Lấy lại mục này như trước' }).click()
  const partial = dialog.locator('.version-partial-restore'), partialPreview = partial.getByRole('region', { name: 'Bản xem trước phần khôi phục' })
  await partialPreview.waitFor()
  assert.match(await partialPreview.innerText(), /Dòng đã xoá trong bản mới/u)
  const editorJson = () => page.evaluate(() => window.__versionEditor.getJSON())
  assert.deepEqual(await editorJson(), editorDocument, 'preview leaves the editor unchanged')
  await partialPreview.getByRole('button', { name: 'Khôi phục phần này' }).click()
  await partial.getByText(/Đã khôi phục phần đã chọn/u).waitFor()
  assert.deepEqual((await editorJson()).content.slice(1).map(node => node.content[0].text), ['Dòng đã xoá trong bản mới.', 'Phần chung không đổi.'])
  await partial.getByRole('button', { name: 'Hoàn tác khôi phục phần' }).click()
  await partial.getByText('Đã hoàn tác khôi phục.').waitFor()
  assert.deepEqual(await editorJson(), editorDocument, 'undo restores the exact pre-restore document')
  await partial.getByLabel('Phạm vi khôi phục').selectOption('paragraph')
  await partial.getByLabel('Đoạn cần khôi phục').selectOption('0')
  await partial.getByRole('button', { name: 'Xem trước phần khôi phục' }).click()
  await partialPreview.getByRole('button', { name: 'Khôi phục phần này' }).click()
  await partial.getByText(/Đã khôi phục phần đã chọn/u).waitFor()
  assert.deepEqual((await editorJson()).content.slice(1).map(node => node.content[0].text), ['Dòng đã xoá trong bản mới.', 'Phần chung không đổi.', 'Dòng mới thêm'], 'a deleted paragraph returns without replacing its neighbour')
  await partial.getByRole('button', { name: 'Hoàn tác khôi phục phần' }).click()
  await partial.getByText('Đã hoàn tác khôi phục.').waitFor()
  await dialog.getByRole('button', { name: 'Về phần đối chiếu' }).click()
  await compare.waitFor()

  // Arrow keys walk the edits; the comparison can be with any other version.
  await edits.locator('[data-id=current]').focus()
  await page.keyboard.press('ArrowDown')
  assert.equal(await older.getAttribute('aria-pressed'), 'true')
  await compare.getByText('Đối chiếu lịch sử').waitFor()
  const against = dialog.getByLabel('Đối chiếu với')
  await against.selectOption('current')
  assert.match(await compare.locator('.history-sides').innerText(), /Trước · .*Sau · bản hiện tại/su, 'the older version stays on the left')
  assert.deepEqual(await compare.locator('del').allTextContents(), ['Bỏ: Dòng đã xoá trong bản mới.'])

  const more = async name => { await dialog.getByRole('button', { name: 'Thao tác khác với bản này' }).click(); if (name) await page.getByRole('menuitem', { name }).click() }
  await more('Ghim bản lưu')
  await older.getByRole('img', { name: 'Đã ghim' }).waitFor()
  await more('Bỏ ghim bản lưu')
  await older.getByRole('img', { name: 'Đã ghim' }).waitFor({ state: 'detached' })
  await more('Đặt tên bản này…')
  const name = dialog.getByLabel('Tên bản lưu')
  await name.fill('Trước khi gửi')
  await dialog.getByRole('button', { name: 'Lưu tên' }).click()
  await older.getByText('Trước khi gửi', { exact: true }).waitFor()
  await page.reload()
  await older.getByText('Trước khi gửi', { exact: true }).click()

  await more('Sao chép một phần…')
  const excerpt = dialog.getByLabel('Nội dung bản lưu để sao chép'), copy = dialog.getByRole('button', { name: 'Sao chép phần đã chọn' })
  await excerpt.waitFor()
  assert.equal(await excerpt.inputValue(), '# Đạo hàm\nDòng đã xoá trong bản mới.\nPhần chung không đổi.')
  await copy.click()
  await dialog.getByText(/Hãy chọn phần cần sao chép/).waitFor()
  assert.equal(await page.evaluate(() => window.__copiedText), undefined)
  await dialog.getByRole('checkbox', { name: /Chỉ hiện các dòng/ }).check()
  assert.equal(await excerpt.inputValue(), 'Dòng đã xoá trong bản mới.')
  await excerpt.evaluate(el => el.setSelectionRange(0, 11))
  await copy.click()
  assert.equal(await page.evaluate(() => window.__copiedText), 'Dòng đã xoá')
  await more('Đối chiếu mã LaTeX')
  assert.equal(await excerpt.inputValue(), olderTask.sourceDraft)
  await page.evaluate(() => { window.__denyCopy = true })
  await excerpt.selectText()
  await copy.click()
  await dialog.getByText(/Không truy cập được bộ nhớ tạm/).waitFor()
  await more('Đối chiếu bản thảo')
  await dialog.getByRole('button', { name: 'Về phần đối chiếu' }).click()

  assert.deepEqual(await page.evaluate(() => window.__restoredDocuments), [])
  await dialog.getByRole('button', { name: 'Khôi phục thành bản sao' }).click()
  await dialog.getByText(/Đã khôi phục .* thành bản sao/).waitFor()
  const restored = await page.evaluate(() => window.__restoredDocuments)
  assert.equal(restored.length, 1)
  assert.deepEqual(restored[0].document, olderDocument)

  // Backups of the whole workspace, including the one without this document.
  await dialog.getByRole('button', { name: 'Sao lưu toàn bộ' }).click()
  const rows = dialog.getByRole('list', { name: 'Bản lưu trên máy' }).getByRole('listitem')
  assert.equal(await rows.count(), 3)
  for (const label of ['Tải gói sao lưu .vls', 'Nhập gói sao lưu', 'Tạo bản lưu ngay']) assert.equal(await dialog.getByRole('button', { name: label }).count(), 1, label)
  await rows.nth(1).getByRole('button').click()
  await rows.nth(1).getByRole('button', { name: 'Khôi phục toàn bộ không gian làm việc' }).click()
  await dialog.getByText('Đã mở bản khôi phục thành thư mục mới.').waitFor()
  assert.deepEqual(await page.evaluate(() => window.__restoredWorkspaces), ['snapshot-1000-bbbb.json'])
  await dialog.getByRole('button', { name: 'Tạo bản lưu ngay' }).click()
  await dialog.getByText('Đã tạo bản lưu mới.').waitFor()
  assert.equal(await page.evaluate(() => window.__backupCalls), 1)
  await page.close()

  // Dark theme at phone width: readable colours and no horizontal page scroll.
  const phone = await newPage({ width: 390, height: 844 }, { task, theme: 'dark' })
  await phone.goto(fixtureUrl)
  const phoneDialog = phone.getByRole('dialog')
  await phoneDialog.locator('[data-id="snapshot-2000-aaaa.json"]').click()
  await phoneDialog.getByLabel('Đối chiếu với').selectOption('current')
  assert.equal(await phoneDialog.getByRole('button', { name: 'Cách đối chiếu' }).count(), 0, 'a narrow window always merges')
  assert.equal(await phoneDialog.locator('.history-cell del').first().evaluate(node => getComputedStyle(node).color), 'rgb(255, 179, 189)', 'dark theme uses the light red text')
  await phoneDialog.getByRole('button', { name: 'Thao tác khác với bản này' }).click()
  await phone.getByRole('menuitem', { name: 'Đặt tên bản này…' }).click()
  await phoneDialog.getByLabel('Tên bản lưu').fill('a'.repeat(80))
  await phoneDialog.getByRole('button', { name: 'Lưu tên' }).click()
  const overflow = await phone.evaluate(() => Math.max(...[document.documentElement, document.querySelector('.studio-manager-body')].map(node => node.scrollWidth - node.clientWidth)))
  assert.ok(overflow <= 0, `no horizontal scroll at 390px (overflow ${overflow})`)
  const dialogBox = await phoneDialog.boundingBox()
  assert.ok(dialogBox.x >= 0 && dialogBox.x + dialogBox.width <= 390, 'dialog fits the phone width')
  await phone.screenshot({ path: `${output}/dark-390.png` })
  await phone.close()

  // Without the desktop bridge there are no versions, but .vls packages still work.
  const web = await browser.newPage({ viewport: { width: 1000, height: 800 } })
  web.on('pageerror', error => errors.push(error.message))
  await web.addInitScript(value => { window.__versionFixture = value }, { task, theme: 'light' })
  await web.goto(fixtureUrl)
  await web.getByRole('button', { name: 'Tải gói sao lưu .vls' }).waitFor()
  assert.equal(await web.getByRole('button', { name: 'Nhập gói sao lưu' }).count(), 1)
  assert.equal(await web.getByRole('navigation', { name: 'Các lần sửa' }).count(), 0)
  await web.close()

  // Part 2: the real app opens the same dialog from Tệp → Lịch sử phiên bản.
  const app = await newPage({ width: 1440, height: 950 })
  await app.addInitScript(() => { localStorage.setItem('latex-theme', 'light'); localStorage.setItem('latex-theme-default-migrated', '1') })
  await app.goto(`http://127.0.0.1:${port}`)
  await app.locator('.tiptap').first().waitFor()
  await openMenu(app, 'file')
  await app.getByRole('menuitem', { name: /Lịch sử phiên bản/ }).click()
  const appDialog = app.getByRole('dialog', { name: 'Lịch sử phiên bản' })
  const appEdits = appDialog.getByRole('navigation', { name: 'Các lần sửa' })
  await appEdits.getByRole('button').nth(2).waitFor()
  await appEdits.getByRole('button').nth(1).click()
  await appDialog.getByLabel('Đối chiếu với').selectOption('current')
  await appDialog.getByRole('region', { name: 'So sánh nội dung' }).getByText('Dòng đã xoá trong bản mới.').waitFor()
  // Escape closes the menu first, then the dialog.
  await appDialog.getByRole('button', { name: 'Thao tác khác với bản này' }).click()
  await app.keyboard.press('Escape')
  await app.getByRole('menu').waitFor({ state: 'detached' })
  assert.equal(await appDialog.count(), 1)
  await app.screenshot({ path: `${output}/app.png` })
  await app.keyboard.press('Escape')
  await appDialog.waitFor({ state: 'detached' })
  // The side column opens the same window.
  await app.getByRole('button', { name: 'Lịch sử', exact: true }).click()
  await appEdits.waitFor()
  await app.close()

  assert.deepEqual(errors, [], 'no page errors')
  console.log('Version history UI test passed.')
} finally {
  await browser?.close()
  await server.close()
}
