import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import { strToU8, zipSync } from 'fflate'

let server
let browser
let page

function workbook({ sheets, relationships, worksheets, workbookProperties = '' }) {
  const files = {
    'xl/workbook.xml': strToU8(`<workbook xmlns:r="urn:relationships"><workbookPr ${workbookProperties}/><sheets>${sheets}</sheets></workbook>`),
    'xl/_rels/workbook.xml.rels': strToU8(`<Relationships>${relationships}</Relationships>`),
    'xl/styles.xml': strToU8('<styleSheet><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>'),
  }
  for (const [path, xml] of Object.entries(worksheets)) files[`xl/worksheets/${path}`] = strToU8(xml)
  return Buffer.from(zipSync(files))
}

async function readExcel(bytes) {
  return page.evaluate(async base64 => {
    const binary = atob(base64)
    const bytes = Uint8Array.from(binary, character => character.charCodeAt(0))
    const { readExcel: read } = await import('/src/services/exchange/ExcelDocument.js')
    return read(new File([bytes], 'fixture.xlsx'))
  }, bytes.toString('base64'))
}

function tableTexts(table) {
  return table.content.map(row => row.content.map(cell => cell.content
    .flatMap(paragraph => paragraph.content || [])
    .map(node => node.type === 'text' ? node.text : '\n')
    .join('')))
}

before(async () => {
  server = await createServer({
    server: { host: '127.0.0.1', port: 0, hmr: false, watch: null },
  })
  await server.listen()
  const { port } = server.httpServer.address()
  browser = await chromium.launch()
  page = await browser.newPage()
  await page.goto(`http://127.0.0.1:${port}/`)
})

after(async () => {
  await browser?.close()
  await server?.close()
})

test('Excel import preserves visible sheet order, skips hidden columns and formats 1904 dates', async () => {
  const bytes = workbook({
    workbookProperties: 'date1904="1"',
    sheets: '<sheet name="Dữ liệu" r:id="r1"/><sheet name="Ẩn" state="veryHidden" r:id="r2"/><sheet name="Ngày" r:id="r3"/>',
    relationships: '<Relationship Id="r1" Target="worksheets/data.xml"/><Relationship Id="r2" Target="worksheets/hidden.xml"/><Relationship Id="r3" Target="/xl/worksheets/date.xml"/>',
    worksheets: {
      'data.xml': '<worksheet><cols><col min="1" max="1" hidden="true"/></cols><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>ẩn</t></is></c><c r="B1" t="inlineStr"><is><t>Tiêu đề</t></is></c><c r="C1"><f>1+2</f><v>3</v></c></row></sheetData></worksheet>',
      'hidden.xml': '<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Không nhập</t></is></c></row></sheetData></worksheet>',
      'date.xml': '<worksheet><sheetData><row r="1"><c r="A1" s="1"><v>1</v></c></row></sheetData></worksheet>',
    },
  })

  const result = await readExcel(bytes)
  const headings = result.document.content.filter(node => node.type === 'heading')
    .map(node => node.content.map(part => part.text || '').join(''))
  const tables = result.document.content.filter(node => node.type === 'table')

  assert.equal(result.sheets, 2)
  assert.deepEqual(headings, ['Dữ liệu', 'Ngày'])
  assert.deepEqual(tableTexts(tables[0]), [['Tiêu đề', '3']])
  assert.deepEqual(tableTexts(tables[1]), [['1904-01-02']])
  assert.ok(result.warnings.some(warning => /trang tính ẩn/u.test(warning)))
  assert.ok(result.warnings.some(warning => /hàng hoặc cột ẩn/u.test(warning)))
  assert.ok(result.warnings.some(warning => /Công thức Excel/u.test(warning)))
})

test('Excel limits the visible rectangle even when hidden columns separate the data', async () => {
  const sheet = (lastColumn, lastRow, hidden = '') => workbook({
    sheets: '<sheet name="Data" r:id="r1"/>',
    relationships: '<Relationship Id="r1" Target="worksheets/data.xml"/>',
    worksheets: {
      'data.xml': `<worksheet>${hidden}<sheetData>
        <row r="1"><c r="${lastColumn}1"><v>10</v></c></row>
        <row r="${lastRow}"><c r="A${lastRow}"><v>20</v></c></row>
      </sheetData></worksheet>`,
    },
  })
  const hidden = '<cols><col min="2" max="256" hidden="1"/></cols>'
  const result = await readExcel(sheet('IW', 2, hidden))
  assert.deepEqual(tableTexts(result.document.content[1]), [['', '10'], ['20', '']])
  await assert.rejects(readExcel(sheet('IW', 2)), /256 cột/)
  await assert.rejects(readExcel(sheet('IW', 5001, hidden)), /10.000 ô/)
})

test('Excel import rejects sheet traversal paths and inconsistent cell row references', async () => {
  const unsafeSheet = workbook({
    sheets: '<sheet name="Sai đường dẫn" r:id="r1"/>',
    relationships: '<Relationship Id="r1" Target="../outside.xml"/>',
    worksheets: {},
  })
  await assert.rejects(readExcel(unsafeSheet), /trang tính ngoài/u)

  const mismatchedCell = workbook({
    sheets: '<sheet name="Sai ô" r:id="r1"/>',
    relationships: '<Relationship Id="r1" Target="worksheets/data.xml"/>',
    worksheets: {
      'data.xml': '<worksheet><sheetData><row r="1"><c r="A2"><v>1</v></c></row></sheetData></worksheet>',
    },
  })
  await assert.rejects(readExcel(mismatchedCell), /Địa chỉ ô Excel không hợp lệ/u)
})
