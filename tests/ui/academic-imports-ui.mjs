import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import { zipSync, strToU8 } from 'fflate'
import { createTask, createProject } from '../../src/services/workspace/WorkspaceData.js'
import { useClassicUi } from '../support/classic-ui.mjs'

const archive = (cells, target = 'worksheets/sheet1.xml') => Buffer.from(zipSync({
  'xl/workbook.xml': strToU8('<workbook xmlns:r="urn:rel"><sheets><sheet name="Số liệu" r:id="r1"/><sheet name="Ẩn" state="hidden" r:id="r2"/><sheet name="Khác" r:id="r3"/></sheets></workbook>'),
  'xl/_rels/workbook.xml.rels': strToU8('<Relationships><Relationship Id="r1" Target="' + target + '"/><Relationship Id="r3" Target="/xl/worksheets/other.xml"/></Relationships>'),
  'xl/styles.xml': strToU8('<styleSheet><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="9"/></cellXfs></styleSheet>'),
  'xl/sharedStrings.xml': strToU8('<sst><si><r><t>Hà </t></r><r><t>Nội</t></r></si></sst>'),
  'xl/worksheets/sheet1.xml': strToU8('<worksheet><sheetData>' + cells + '</sheetData></worksheet>'),
  'xl/worksheets/other.xml': strToU8('<worksheet><sheetData><row><c t="inlineStr"><is><t>Khoản chi</t></is></c></row></sheetData></worksheet>'),
}))
const book = archive('<row r="2"><c r="B2" t="s"><v>0</v></c><c r="D2" s="1"><v>45292</v></c></row>' +
  '<row r="3" hidden="1"><c><v>999</v></c></row>' +
  '<row r="4"><c r="B4"><f>A1+A2</f><v>5</v></c><c r="C4" s="2"><v>0.12</v></c><c r="D4"><f>SUM(A1:A3)</f></c></row>')

const server = await createServer({ server: { host: '127.0.0.1', port: 5295, hmr: false, watch: null, strictPort: true } })
await server.listen()
let browser
try {
  browser = await chromium.launch()
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } })
  page.setDefaultTimeout(7000)
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  const project = createProject('Mẫu', createTask('Bản đầu'))
  await page.addInitScript(data => {
    localStorage.setItem('latex-workspace-v1', JSON.stringify(data))
    localStorage.setItem('latex-pdf-batch-mode', 'manual')
  }, { version: 1, projects: [project], activeProjectId: project.id, mode: 'write' })
  await useClassicUi(page)
  await page.goto('http://127.0.0.1:5295')
  const editor = page.locator('.tiptap').first()
  await editor.waitFor()
  const importBook = async buffer => {
    await page.getByRole('navigation', { name: 'Menu' }).getByRole('button', { name: 'Tệp', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Nhập', exact: true }).click()
    const chooser = page.waitForEvent('filechooser')
    await page.getByRole('menuitem', { name: /Nhập Excel/ }).click()
    await (await chooser).setFiles({ name: 'test.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer })
  }
  await importBook(book)
  await editor.locator('table').nth(1).waitFor()
  assert.deepEqual(await editor.locator('td').allTextContents(), ['Hà Nội', '', '2024-01-01', '5', '12%', '=SUM(A1:A3)', 'Khoản chi'])
  await importBook(archive('<row><c r="A1"><v>1</v></c><c r="XFD1"><v>2</v></c></row>'))
  await page.getByText(/Hãy tách bảng Excel/).first().waitFor()
  await importBook(archive('', 'https://example.org/other.xml'))
  await page.getByText(/Tệp có trang tính ngoài/).first().waitFor()
  assert.equal(await editor.locator('table').count(), 2)
  await page.evaluate(() => {
    globalThis.requests = []
    globalThis.desktopAPI = {
      onFlushBeforeClose: () => () => {}, saveWorkspace: async () => ({ saved: true }),
      searchZotero: async input => {
        globalThis.requests.push(input)
        if (globalThis.zoteroOffline) throw new Error('Zotero đang đóng')
        return {
          items: [{ type: 'book', title: 'Cơ sở xác suất', author: [{ family: 'Nguyễn' }], issued: { 'date-parts': [[2022]] }, DOI: '10.5555/probability', ISBN: '978-1-2345-6789-0', publisher: 'UIT Press' }],
          collections: [{ key: 'ABCD1234', name: 'Khóa luận', parentCollection: '' }], tags: ['Phương pháp'], next: null, previous: null,
        }
      },
      ai: {
        status: async () => ({ configured: false }), actions: async () => [],
        formulaImage: async img => { globalThis.requests.push(img); return 'x^2' },
      },
    }
  })
  const dialog = page.getByRole('dialog')
  await page.getByRole('button', { name: /Chèn công thức toán học/ }).first().click()
  await dialog.getByText('Nhận diện công thức từ ảnh').click()
  await dialog.locator('input[type=file]').setInputFiles({ name: 'x.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64') })
  await dialog.getByAltText('Ảnh công thức sẽ gửi').waitFor()
  assert.deepEqual(await page.evaluate(() => globalThis.requests), [])
  await dialog.getByRole('button', { name: 'Gửi ảnh tới Gemini' }).click()
  await dialog.getByRole('button', { name: 'Dùng kết quả trong ô công thức' }).click()
  assert.equal(await dialog.getByPlaceholder('\\frac{a}{b}').inputValue(), 'x^2')
  assert.equal(await page.evaluate(() => globalThis.requests[0].consent), true)
  await dialog.getByRole('button', { name: 'Đóng', exact: true }).click()
  await page.getByRole('button', { name: /Chèn trích dẫn/ }).first().click()
  await dialog.getByRole('button', { name: 'Thêm tài liệu' }).click()
  await dialog.getByText('Nhập từ Zotero trên máy').click()
  await dialog.getByLabel('Từ khóa Zotero').fill('xác suất')
  await dialog.getByRole('button', { name: 'Tìm trong Zotero' }).click()
  await dialog.getByRole('checkbox', { name: /Cơ sở xác suất/ }).waitFor()
  await dialog.getByLabel('Bộ sưu tập Zotero').selectOption('ABCD1234')
  await dialog.getByLabel('Nhãn Zotero').selectOption('Phương pháp')
  await dialog.getByRole('button', { name: 'Tìm trong Zotero' }).click()
  await dialog.getByRole('checkbox', { name: /Cơ sở xác suất/ }).check()
  await dialog.getByText('Metadata bổ sung khi nhập').click()
  await dialog.getByLabel('Nhập ISBN').uncheck()
  await page.evaluate(() => { globalThis.zoteroOffline = true })
  await dialog.getByRole('button', { name: 'Tìm trong Zotero' }).click()
  await dialog.getByText('Zotero chưa kết nối. Đang dùng kết quả đã lưu trên máy.').waitFor()
  await dialog.getByRole('checkbox', { name: /Cơ sở xác suất/ }).check()
  await dialog.getByRole('button', { name: /Nhập từ Zotero/ }).click()
  await dialog.getByText('Cơ sở xác suất', { exact: true }).first().waitFor()
  assert.deepEqual(await page.evaluate(() => globalThis.requests[2]), { query: 'xác suất', start: 0, collectionKey: 'ABCD1234', tag: 'Phương pháp', searchField: 'titleCreator' })
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('latex-zotero-cache-v1')).entries.length), 2)
  await dialog.getByRole('tab', { name: /Danh mục/ }).click()
  await dialog.getByRole('button', { name: /Sửa BibTeX trực tiếp/ }).click()
  const importedBibtex = await dialog.locator('textarea[aria-label="BibTeX"]').inputValue()
  assert.match(importedBibtex, /doi\s*=\s*\{10\.5555\/probability\}/i)
  assert.doesNotMatch(importedBibtex, /isbn\s*=/i)
  assert.deepEqual(errors, [])
  console.log('Excel import, OCR consent and Zotero picker passed with mocked desktop services.')
} finally { await browser?.close(); await server.close() }
