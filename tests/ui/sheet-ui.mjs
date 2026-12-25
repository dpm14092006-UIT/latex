// The default interface: side column, block margin, the LaTeX lens, layers, start screen.
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { openMenu } from '../support/sheet-ui.mjs'
import { createServer } from 'vite'
import { createProject, createTask } from '../../src/services/workspace/WorkspaceData.js'

const text = value => ({ type: 'paragraph', content: [{ type: 'text', text: value }] })
const heading = (level, value) => ({ type: 'heading', attrs: { level }, content: [{ type: 'text', text: value }] })
const cell = value => ({ type: 'tableCell', content: [text(value)] })
const filler = 'Kết quả ổn định khi số mẫu tăng và sai số giảm dần. '.repeat(4)
const document = { type: 'doc', content: [
  heading(1, 'Giới thiệu'), text('Đoạn mở đầu.'), heading(2, 'Mô hình'), text(filler),
  { type: 'table', content: [{ type: 'tableRow', content: [cell('Một'), cell('Hai')] }] },
  ...Array.from({ length: 12 }, (_, index) => text(`Mục ${index + 1}. ${filler}`)), { type: 'blockquote', content: [heading(3, 'Tiêu đề trong trích dẫn')] }, heading(1, 'Kết luận'), text('Đoạn kết.'),
] }
const project = createProject('Luận văn', {
  ...createTask('Ước lượng sai số', document),
  notes: [{ id: 'n1', text: 'Nêu rõ cỡ mẫu', todo: false, done: false, anchor: { quote: 'Đoạn mở đầu.', before: '', after: '' } }],
})
project.tasks.push(createTask('Chương hai', { type: 'doc', content: [text('Nội dung khác.')] }))

const server = await createServer({ server: { host: '127.0.0.1', port: 0, watch: null, hmr: false } })
await server.listen()
let browser
try {
  browser = await chromium.launch()
  const page = await browser.newPage({ viewport: { width: 1500, height: 900 } })
  page.setDefaultTimeout(15_000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.addInitScript(value => {
    if (sessionStorage.getItem('seeded')) return
    sessionStorage.setItem('seeded', '1')
    localStorage.setItem('latex-workspace-v1', JSON.stringify({ version: 1, projects: [value], activeProjectId: value.id }))
    localStorage.setItem('latex-pdf-batch-mode', 'manual')
  }, project)
  await page.goto(server.resolvedUrls.local[0])
  await page.locator('.tiptap').waitFor()

  // White in light, black in dark.
  const surface = () => page.locator('.studio-app').evaluate(node => globalThis.getComputedStyle(node).backgroundColor)
  const toggleTheme = async () => { await openMenu(page, 'view'); await page.getByRole('menuitem', { name: /^Nền (sáng|tối)$/ }).click() }
  if (await page.locator('html').getAttribute('data-theme') === 'dark') await toggleTheme()
  assert.equal(await surface(), 'rgb(255, 255, 255)')
  await toggleTheme()
  assert.equal(await surface(), 'rgb(0, 0, 0)')
  await toggleTheme()

  // The side column folds away, stays folded after a reload, and comes back.
  await page.getByTestId('side-hide').click()
  assert.equal(await page.locator('.mono-shell .sheet-side').count(), 0)
  await page.reload()
  await page.getByTestId('side-show').click()
  await page.locator('.mono-shell .sheet-side').waitFor()

  // The margin follows the selected block.
  const card = page.locator('.block-card')
  await page.getByTestId('rail-spell').getByText('Chính tả', { exact: true }).waitFor()
  await page.locator('.sheet-side').getByRole('button', { name: '1 ghi chú' }).click()
  await page.getByRole('complementary', { name: 'Ghi chú và việc cần làm' }).getByText('Nêu rõ cỡ mẫu').waitFor()
  await page.getByRole('button', { name: 'Đóng ngăn ghi chú' }).click()
  await page.locator('.tiptap p', { hasText: 'Đoạn mở đầu.' }).click()
  await card.getByText('Nêu rõ cỡ mẫu').waitFor()
  await page.locator('#editor-paragraph-style').selectOption({ label: 'Tiêu đề 2' })
  assert.equal(await page.locator('.tiptap h2').count(), 2)
  await page.locator('#editor-paragraph-style').selectOption({ label: 'Đoạn văn' })
  assert.equal(await page.locator('.tiptap h2').count(), 1)
  await card.getByRole('button', { name: 'Đã giải quyết' }).click()
  await card.getByText('Nêu rõ cỡ mẫu').waitFor({ state: 'detached' })
  // With nothing left to say about the paragraph, the card gets out of the way.
  await card.waitFor({ state: 'detached' })
  await page.locator('.tiptap td').first().click()
  await card.getByRole('button', { name: 'Thêm hàng dưới' }).click()
  assert.equal(await page.locator('.tiptap tr').count(), 2)
  await page.keyboard.press('Control+z')

  // The lens keeps the LaTeX of the selected block level with it.
  // On a slow computer the layer once measured the page before the draft was ready and stayed invisible.
  const session = await page.context().newCDPSession(page)
  await session.send('Emulation.setCPUThrottlingRate', { rate: 6 })
  await page.locator('.tiptap h2', { hasText: 'Mô hình' }).click()
  await openMenu(page, 'view')
  await page.getByRole('menuitem', { name: /^Soi mã LaTeX/ }).click()
  const slider = page.getByRole('slider', { name: 'Vị trí thanh soi' })
  await slider.waitFor()
  await session.send('Emulation.setCPUThrottlingRate', { rate: 1 })
  const gap = () => page.evaluate(() => {
    const line = [...globalThis.document.querySelectorAll('.lens .cm-line')].find(node => node.textContent.includes('{Mô hình}'))
    return line ? Math.abs(line.getBoundingClientRect().top - globalThis.document.querySelector('.is-current-block').getBoundingClientRect().top) : Infinity
  })
  const level = async message => {
    for (let attempt = 0; attempt < 40; attempt += 1) { if (await gap() < 3) return; await page.waitForTimeout(100) }
    assert.fail(`${message}: ${await gap()} px`)
  }
  await level('the code is level with the block')
  await page.mouse.move(950, 500)
  await page.mouse.wheel(0, -120)
  await level('and stays level while scrolling')
  const before = Number(await slider.getAttribute('aria-valuenow'))
  await slider.press('ArrowLeft')
  assert.ok(Number(await slider.getAttribute('aria-valuenow')) < before)
  await page.locator('.lens .cm-line', { hasText: 'Mục 1.' }).first().click()
  await page.waitForFunction(() => globalThis.document.querySelector('.is-current-block')?.textContent.startsWith('Mục 1.'))
  await page.getByRole('button', { name: 'Đóng Soi' }).click()

  // The place is kept between the draft and the code.
  await page.getByTestId('kind-source').click()
  await page.locator('.cm-line', { hasText: 'Mục 3.' }).first().click()
  await page.getByTestId('kind-draft').click()
  await page.waitForFunction(() => globalThis.document.querySelector('.is-current-block')?.textContent.startsWith('Mục 3.'))

  // Outline (a heading inside a quote is not part of it), menus and export dialog.
  const side = page.locator('.sheet-side')
  await side.getByRole('button', { name: 'Kết luận' }).click()
  await page.waitForFunction(() => globalThis.document.querySelector('.is-current-block')?.textContent === 'Kết luận')
  const lastHeading = page.locator('.tiptap h1').last()
  await lastHeading.selectText()
  await page.getByRole('button', { name: 'Số mục', exact: true }).click()
  await page.locator('#heading-number').fill('3.1')
  await page.locator('#heading-number').press('Enter')
  await side.getByText('3.1 Kết luận', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Sửa số mục 3.1' }).click()
  await page.locator('#heading-number').fill('3')
  await page.locator('#heading-number').press('Enter')
  await side.getByText('3 Kết luận', { exact: true }).waitFor()
  // A line opened above the title leaves the number, hidden in the text, with its title.
  const above = await page.locator('.tiptap p').count()
  await lastHeading.click()
  await page.keyboard.press('Home')
  await page.keyboard.press('Enter')
  await page.waitForFunction(count => globalThis.document.querySelectorAll('.tiptap p').length === count + 1, above)
  assert.equal(await lastHeading.textContent(), '3 Kết luận')
  await page.keyboard.press('Control+z')
  await page.getByRole('button', { name: 'Sửa số mục 3' }).click()
  await page.getByRole('button', { name: 'Bỏ số' }).click()
  await side.getByText('Kết luận', { exact: true }).waitFor()
  await page.getByTestId('sheet-menu').click()
  await page.getByTestId('menu-insert').click()
  await page.getByText('Ngắt trang').waitFor()
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await page.getByTestId('export-pdf').click()
  await page.getByRole('dialog', { name: 'Xuất PDF' }).getByRole('button', { name: 'Letter' }).click()
  await page.keyboard.press('Escape')
  await page.getByRole('dialog').waitFor({ state: 'detached' })

  // Nothing leaves the window at any supported width.
  for (const width of [1920, 1366, 1100, 760]) {
    await page.setViewportSize({ width, height: 760 })
    const controlsOutside = () => page.evaluate(() => [...globalThis.document.querySelectorAll('.sheet-top :is(button,input), .block-card, .card-open, .sheet-side')]
      .filter(node => node.getClientRects().length).filter(node => { const box = node.getBoundingClientRect(); return box.right > globalThis.innerWidth + 1 || box.left < 0 }).map(node => node.className))
    await page.waitForTimeout(150)
    let outside = await controlsOutside()
    for (let attempt = 0; outside.length && attempt < 30; attempt += 1) { await page.waitForTimeout(100); outside = await controlsOutside() }
    assert.deepEqual(outside, [], `controls outside a ${width}px window`)
  }
  // A drawer stands beside the lines of the draft, not over their ends.
  await openMenu(page, 'tools')
  await page.getByRole('menuitem', { name: /^Ghi chú và việc/ }).click()
  const drawer = page.getByRole('complementary', { name: 'Ghi chú và việc cần làm' })
  for (const width of [900, 1260, 1500]) {
    await page.setViewportSize({ width, height: 760 })
    await page.waitForFunction(() => {
      const line = globalThis.document.querySelector('.tiptap p').getBoundingClientRect()
      return line.right <= globalThis.document.querySelector('.tool-drawer').getBoundingClientRect().left
    }, null, { timeout: 5000 }).catch(() => { throw new Error(`the drawer covers the draft in a ${width}px window`) })
  }
  await drawer.getByRole('button', { name: /^Đóng/ }).click()
  await page.setViewportSize({ width: 1500, height: 900 })

  // Start screen: open another document, then name a new one.
  await page.getByRole('button', { name: 'Về màn hình chính' }).click()
  await page.getByRole('button', { name: 'Chương hai', exact: true }).click()
  assert.equal(await page.getByTestId('doc-title').inputValue(), 'Chương hai')
  await page.getByRole('button', { name: 'Về màn hình chính' }).click()
  // Several documents can be chosen, copied and deleted together.
  const covers = page.locator('.cover')
  const count = await covers.count()
  await page.getByTestId('home-select').click()
  await covers.nth(0).locator('.cover-open').click()
  await covers.nth(1).locator('.cover-open').click()
  const bar = page.getByRole('toolbar', { name: 'Thao tác với các tài liệu đã chọn' })
  await bar.getByText('Đã chọn 2').waitFor()
  await bar.getByRole('button', { name: 'Tạo bản sao' }).click()
  await bar.waitFor({ state: 'detached' })
  assert.equal(await covers.count(), count + 2)
  const copies = page.locator('.cover-open', { hasText: 'bản sao' })
  await copies.nth(0).click({ modifiers: ['ControlOrMeta'] })
  await copies.nth(1).click()
  await bar.getByRole('button', { name: 'Xóa', exact: true }).click()
  assert.equal(await covers.count(), count + 2, 'deleting asks first')
  await bar.getByRole('button', { name: 'Xóa 2 tài liệu' }).click()
  await page.waitForFunction(value => globalThis.document.querySelectorAll('.cover').length === value, count)
  assert.equal(await copies.count(), 0)
  await page.getByTestId('home-select').click()
  await page.keyboard.press('Escape')
  await bar.waitFor({ state: 'detached' })
  assert.equal(await page.locator('.sheet-home').count(), 1, 'Escape leaves the selection before the start screen')

  for (const title of ['Ước lượng sai số', 'Chương hai']) {
    await page.getByRole('button', { name: 'Thao tác với ' + title }).click()
    await page.getByRole('menuitem', { name: 'Xóa tài liệu' }).click()
    await page.locator('.popover-menu-confirm').getByText('Xóa tài liệu', { exact: true }).click()
    await page.getByRole('button', { name: title, exact: true }).waitFor({ state: 'detached' })
  }
  await page.getByText('Thư mục này chưa có tài liệu.').waitFor()
  await page.reload()
  await page.locator('.tiptap').waitFor()
  await page.getByRole('button', { name: 'Về màn hình chính' }).click()
  await page.getByText('Thư mục này chưa có tài liệu.').waitFor()

  await page.getByLabel('Tên tài liệu mới').fill('Báo cáo tháng')
  await page.getByRole('button', { name: 'Bắt đầu viết' }).click()
  await page.waitForFunction(() => globalThis.document.querySelector('[data-testid="doc-title"]')?.value === 'Báo cáo tháng')
  await page.keyboard.type('Viết ngay')
  await page.locator('.tiptap', { hasText: 'Viết ngay' }).waitFor()

  assert.deepEqual(errors, [])
  console.log('Sheet interface passed')
} finally { await browser?.close(); await server.close() }
