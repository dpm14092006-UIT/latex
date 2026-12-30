import assert from 'node:assert/strict'
import test, { after } from 'node:test'
import { mkdtemp, readFile, writeFile, rm, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { zipSync, strToU8, unzipSync, strFromU8 } from 'fflate'
import { createTask, createProject, editWorkspace, mergeWorkspace, sanitizeWorkspace } from '../../src/services/workspace/WorkspaceData.js'
import { builtInDocumentTemplates, toLatex, normalizeDocumentDelimiters } from '../../src/services/latex/DocumentSerializer.js'
import { validateAssets, safeAssetPath, bytesToBase64 } from '../../src/services/workspace/ProjectAssets.js'
import { exportLatexProject, importWorkspace, importLatexProject, readZip } from '../../src/services/workspace/ArchiveService.js'
import { toWordAst, importWordAst } from '../../src/services/exchange/WordDocument.js'
import { startBackendForTests } from '../support/backend-test-client.mjs'
import { bibtexForCompile, citationLabel, citationNumbers, parseBibtex } from '../../src/services/citations/Bibliography.js'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { unicodeScriptFormulas } from '../../src/services/math/MathInput.js'
import { getSchema } from '@tiptap/core'
import { manuscriptExtensions } from '../../src/editor/ManuscriptExtensions.js'
import { numberReferences } from '../../src/editor/ReferenceNumbers.js'
import { isValidDocument } from '../../src/services/document/DocumentData.js'
const require = createRequire(import.meta.url)
const backend = await startBackendForTests()
after(() => backend.close())
const { createWorkspaceStore } = require('../../electron/storage/workspace-store.cjs')
const sample = () => ({ version: 1, projects: [createProject('Dự án thử', createTask('Công thức'))] })
const text = value => ({ type: 'text', text: value })
const paragraph = value => ({ type: 'paragraph', content: [text(value)] })
async function pdfPages(bytes) {
  const loading = getDocument({ data: new Uint8Array(bytes), useSystemFonts: true })
  const pdf = await loading.promise
  try {
    const pages = []
    for (let number = 1; number <= pdf.numPages; number++) pages.push((await (await pdf.getPage(number)).getTextContent()).items.map(item => item.str).join(' '))
    return pages
  } finally { await loading.destroy() }
}

async function pdfText(bytes) {
  return (await pdfPages(bytes)).join(' ').replace(/\s+/g, ' ')
}

test('automatically recognized Unicode chemical formulas compile with scripts in a real PDF', async () => {
  const content = unicodeScriptFormulas('NO₂ CO₂ H₂O SO₄²⁻ m² xₜ').flatMap(formula => [
    { type: 'inlineMath', attrs: { latex: formula.latex } }, text(' '),
  ])
  const { latex } = toLatex({ type: 'doc', content: [{ type: 'paragraph', content }] }, 'Recognized chemistry')
  assert.match(latex, /\$\\mathrm\{NO\}_\{2\}\$/)
  const bytes = await backend.compileLatex(latex, [], { fresh: true })
  const printed = (await pdfText(bytes)).replace(/\s+/gu, '')
  assert.ok(printed.includes('NO2CO2H2O'), printed)
  // Math-mode extraction may emit the raised charge before the lower index.
  assert.match(printed, /SO(?:42[-−]|2[-−]4)/u)
  assert.ok(printed.includes('m2xt'), printed)
  assert.doesNotMatch(printed, /[\ufffd\uffff]/u)
})

test('typed Unicode scripts retain their glyphs and baseline positions in a real PDF', async () => {
  const document = { type: 'doc', content: [paragraph('NO₂ CO₂ H₂O SO₄²⁻ m² xₜ ¹⁴C')] }
  const { latex } = toLatex(document, 'Unicode scripts')
  const bytes = await backend.compileLatex(latex, [], { fresh: true })
  const loading = getDocument({ data: new Uint8Array(bytes), useSystemFonts: true })
  try {
    const pdf = await loading.promise
    const items = (await (await pdf.getPage(1)).getTextContent()).items
    const combined = items.map(item => item.str).join('').replace(/\s+/gu, '')
    assert.ok(combined.includes('NO2CO2H2OSO42-m2xt14C'), combined)
    assert.doesNotMatch(combined, /[\ufffd\uffff]/u)
    const no = items.findIndex(item => item.str === 'NO')
    assert.equal(items[no + 1]?.str, '2')
    assert.ok(items[no + 1].transform[5] < items[no].transform[5], 'NO₂ must place 2 below the baseline')
    assert.ok(items[no + 1].height < items[no].height, 'NO₂ must reduce the script size')
    const meters = items.findIndex(item => item.str === 'm')
    assert.equal(items[meters + 1]?.str, '2')
    assert.ok(items[meters + 1].transform[5] > items[meters].transform[5], 'm² must place 2 above the baseline')
  } finally { await loading.destroy() }
})

test('workspace CRUD, merge and restored settings retain independent documents', () => {
  const source = sample(); source.activeProjectId = source.projects[0].id
  source.projects[0].tasks[0].sourceDraft = '\\documentclass{article}'
  source.projects[0].tasks[0].sourceDraftBackup = true
  source.projects[0].tasks[0].settings.author = 'Nguyễn Văn A'
  assert.equal(sanitizeWorkspace(source).projects[0].tasks[0].sourceDraftBackup, true)
  const duplicate = editWorkspace(source, 'duplicate-task', source.activeProjectId, source.projects[0].tasks[0].id)
  assert.equal(duplicate.projects[0].tasks.length, 2)
  duplicate.projects[0].tasks[1].settings.author = 'B'
  assert.equal(source.projects[0].tasks[0].settings.author, 'Nguyễn Văn A')
  const incoming = mergeWorkspace(source, source)
  assert.equal(incoming.projects.length, 2)
  assert.notEqual(incoming.projects[0].id, incoming.projects[1].id)
  assert.equal(incoming.projects[1].tasks[0].sourceTrusted, false)
  const removed = editWorkspace(source, 'delete-project', source.activeProjectId)
  assert.equal(removed.projects.length, 1)
  assert.ok(sanitizeWorkspace(removed))
})

test('atomic workspace snapshots recover corrupted primary without overwriting it', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'vietlatex-store-test-'))
  try {
    const store = createWorkspaceStore({ getPath: () => directory })
    const first = sample()
    await store.save(first)
    await store.backup()
    const second = structuredClone(first); second.projects[0].name = 'Bản mới'
    await store.save(second)
    assert.equal((await store.load()).projects[0].name, 'Bản mới')
    await writeFile(join(directory, 'workspace-v1.json'), '{broken')
    const recovered = await store.load()
    assert.equal(recovered.projects[0].name, 'Dự án thử')
    assert.match(recovered.recoveryMessage, /khôi phục/)
    await store.save(recovered)
    assert.ok(JSON.parse(await readFile(join(directory, 'workspace-v1.json'), 'utf8')))
    await assert.rejects(store.readBackup('../../bad'), /không hợp lệ/)
  } finally { await rm(directory, { recursive: true, force: true }) }
})

test('project archives reject traversal, resource collisions and excessive inflation', async () => {
  for (const path of ['../secret.tex', '/absolute.tex', 'C:/secret.tex', 'a\\b.tex', 'CON.tex', 'document.tex']) assert.equal(safeAssetPath(path), false, path)
  assert.throws(() => validateAssets([{ filename: 'A.bib', data: '' }, { filename: 'a.bib', data: '' }]), /trùng/)
  const bad = new File([zipSync({ '../escape.tex': strToU8('bad') })], 'bad.zip')
  await assert.rejects(readZip(bad), /không an toàn/)
  await assert.rejects(readZip(new File([zipSync({ 'huge.tex': new Uint8Array(1024 * 1024) })], 'bomb.zip'), 10000), /dung lượng/)
  const good = new File([zipSync({ 'main.tex': strToU8('\\documentclass{article}\\begin{document}Hello\\end{document}'), 'figures/test.txt': strToU8('data') })], 'paper.zip')
  const result = await importLatexProject(good)
  assert.equal(result.assets[0].filename, 'figures/test.txt')
  const raw = { ...sample(), format: 'vietlatex-workspace' }
  const restored = await importWorkspace(new File([zipSync({ 'workspace.json': strToU8(JSON.stringify(raw)) })], 'sample.vls'))
  assert.equal(restored.projects[0].tasks[0].title, 'Công thức')
})

test('project archive import reports supported resources outside the main source folder', async () => {
  const archive = new File([zipSync({
    'src/main.tex': strToU8('\\documentclass{article}\\begin{document}\\includegraphics{../figures/chart.png}\\end{document}'),
    'figures/chart.png': new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
  })], 'split-assets.zip')
  await assert.rejects(importLatexProject(archive), /Tài nguyên nằm ngoài thư mục của tệp chính/)
})

test('project archive byte budget includes the source separately from the asset allowance', async () => {
  const source = strToU8('\\documentclass{article}\\begin{document}Hello\\end{document}')
  const assetBytes = [10, 10, 4].map(size => new Uint8Array(size * 1024 * 1024))
  const file = new File([zipSync({ 'main.tex': source, 'large-a.txt': assetBytes[0], 'large-b.txt': assetBytes[1], 'large-c.txt': assetBytes[2] })], 'max-assets.zip')
  const imported = await importLatexProject(file)
  assert.equal(imported.assets.reduce((sum, asset) => sum + Buffer.from(asset.data, 'base64').length, 0), 24 * 1024 * 1024)
})

test('LaTeX project export validates image bytes and rejects name collisions', async () => {
  const png = { filename: 'image-1.png', data: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).toString('base64') }
  await assert.rejects(exportLatexProject('\\documentclass{article}', [{ ...png, data: '/9j/4AAQ' }], [], 'test'), /không khớp/)
  await assert.rejects(exportLatexProject('\\documentclass{article}', [png], [{ filename: 'image-1.png', data: '' }], 'test'), /trùng tài nguyên/)
})

test('LaTeX ZIP export stays within the same combined resource limits as import', async () => {
  const pngSignature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).toString('base64')
  const image = { filename: 'image-1.png', data: pngSignature }
  const assets = [10, 10, 4].map((size, index) => ({
    filename: `asset-${index}.txt`,
    data: Buffer.alloc(size * 1024 * 1024).toString('base64'),
  }))
  await assert.rejects(exportLatexProject('\\documentclass{article}', [image], assets, 'test'), /ảnh và tài nguyên.*24 MB/)

  const manyAssets = Array.from({ length: 93 }, (_, index) => ({ filename: `asset-${index}.txt`, data: '' }))
  await assert.rejects(exportLatexProject('\\documentclass{article}', Array.from({ length: 8 }, (_, index) => ({ filename: `image-${index + 1}.png`, data: pngSignature })), manyAssets, 'test'), /tối đa 100 tệp/)
})

test('inline conversion preserves existing math, links, marks and literal code', () => {
  const document = { type: 'doc', content: [{ type: 'paragraph', content: [
    { type: 'inlineMath', attrs: { latex: 'a^2' } }, { type: 'text', text: ' bold $b^2$', marks: [{ type: 'bold' }] }, { type: 'text', text: '$literal$', marks: [{ type: 'code' }] },
  ] }] }
  const result = normalizeDocumentDelimiters(document)
  assert.deepEqual(result.content[0].content[0], document.content[0].content[0])
  assert.equal(result.content[0].content[1].marks[0].type, 'bold')
  assert.equal(result.content[0].content[2].attrs.latex, 'b^2')
  assert.equal(result.content[0].content[3].text, '$literal$')
})

test('real XeLaTeX compiles Vietnamese, links, code, tables, equation references and BibTeX', async () => {
  const document = { type: 'doc', content: [
    { type: 'heading', attrs: { level: 1, label: 'sec:one' }, content: [text('Tiếng Việt và công thức')] },
    { type: 'paragraph', content: [{ type: 'text', text: 'Nguồn tham khảo', marks: [{ type: 'link', attrs: { href: 'https://example.com?q=1&x=2' } }, { type: 'underline' }] }, text(' '), { type: 'citation', attrs: { key: 'sample' } }] },
    { type: 'blockMath', attrs: { latex: 'x^2+y^2=z^2', label: 'eq:one' } },
    { type: 'paragraph', content: [text('Xem công thức '), { type: 'crossReference', attrs: { target: 'eq:one' } }] },
    { type: 'codeBlock', content: [text('const a_b = 1;\n  line two')] },
    { type: 'table', content: [{ type: 'tableRow', content: [{ type: 'tableHeader', content: [paragraph('Tên')] }, { type: 'tableHeader', content: [paragraph('Giá trị')] }] }, { type: 'tableRow', content: [{ type: 'tableCell', content: [paragraph('A')] }, { type: 'tableCell', content: [paragraph('B')] }] }] },
  ] }
  const bibliography = '@article{sample, author={Nguyen, A}, title={Example}, journal={Journal}, year={2026}}'
  const { latex } = toLatex(document, 'Bản kiểm tra', undefined, { author: 'Nguyễn Văn A', tableOfContents: true, bibliography })
  assert.doesNotMatch(latex, /Author Name|tikz-cd|\{\{content\}\}/)
  assert.match(latex, /\\label\{eq:one\}/)
  const pdf = await backend.compileLatex(latex, [], { assets: [{ filename: 'references.bib', data: bytesToBase64(strToU8(bibliography)) }] })
  assert.equal(pdf.subarray(0, 5).toString(), '%PDF-')
})

test('Word roundtrip preserves editable OMML math, links and a table', async () => {
  const document = { type: 'doc', content: [
    paragraph('Tài liệu tiếng Việt'),
    { type: 'paragraph', content: [{ type: 'inlineMath', attrs: { latex: '\\frac{a}{b}' } }, text(' kết quả')] },
    { type: 'blockMath', attrs: { latex: '\\int_0^1 x^2\\,dx' } },
    { type: 'table', attrs: { caption: 'Kết quả so sánh mô hình', label: 'tab:models' }, content: [{ type: 'tableRow', content: [{ type: 'tableHeader', content: [paragraph('Cột 1')] }, { type: 'tableHeader', content: [paragraph('Cột 2')] }] }, { type: 'tableRow', content: [{ type: 'tableCell', content: [paragraph('A')] }, { type: 'tableCell', content: [paragraph('B')] }] }] },
  ] }
  const exported = await backend.convertWord('export', toWordAst(document, 'Word test', { abstractEnabled: true, abstract: 'Abstract content preserved in Word.' }))
  const xml = strFromU8(unzipSync(exported.bytes)['word/document.xml'])
  assert.match(xml, /m:oMath/)
  assert.match(xml, /w:tbl/)
  assert.match(xml.replace(/<[^>]+>/g, ''), /Kết quả so sánh mô hình/)
  assert.match(xml, /w:tblHeader/)
  const wordText = xml.replace(/<[^>]+>/g, '')
  assert.ok(wordText.indexOf('Abstract content preserved in Word.') < wordText.indexOf('Tài liệu tiếng Việt'))
  const imported = await backend.convertWord('import', exported.bytes)
  const value = await importWordAst(imported.ast)
  const serialized = JSON.stringify(value.document)
  assert.match(serialized, /inlineMath/)
  assert.match(serialized, /blockMath/)
  assert.match(serialized, /table/)
  assert.match(serialized, /Kết quả so sánh mô hình/)
})

test('Word binary roundtrip preserves nested lists, ordered-list start, links and marks', async () => {
  const document = { type: 'doc', content: [{
    type: 'orderedList', attrs: { start: 4 }, content: [
      { type: 'listItem', content: [
        { type: 'paragraph', content: [
          { type: 'text', text: 'Đầu mục', marks: [{ type: 'bold' }] },
          { type: 'text', text: ' liên kết', marks: [{ type: 'link', attrs: { href: 'https://example.test/path?q=a&x=2' } }] },
        ] },
        { type: 'bulletList', content: [
          { type: 'listItem', content: [paragraph('Mục con thứ nhất')] },
          { type: 'listItem', content: [paragraph('Mục con thứ hai')] },
        ] },
      ] },
      { type: 'listItem', content: [paragraph('Mục cuối')] },
    ],
  }] }
  const exported = await backend.convertWord('export', toWordAst(document, 'Nested list test'))
  const imported = await backend.convertWord('import', exported.bytes)
  const { document: restored } = await importWordAst(imported.ast)
  const list = restored.content[0]

  assert.equal(list.type, 'orderedList')
  assert.equal(list.attrs.start, 4)
  assert.equal(list.content.length, 2)
  assert.equal(list.content[0].content[0].content.filter(node => node.marks?.some(mark => mark.type === 'bold')).map(node => node.text).join(''), 'Đầu mục')
  assert.ok(list.content[0].content[0].content[0].marks.some(mark => mark.type === 'bold'))
  const link = list.content[0].content[0].content.find(node => node.marks?.some(mark => mark.type === 'link'))
  assert.equal(link.marks.find(mark => mark.type === 'link').attrs.href, 'https://example.test/path?q=a&x=2')
  const nested = list.content[0].content[1]
  assert.equal(nested.type, 'bulletList')
  assert.deepEqual(nested.content.map(item => item.content[0].content.map(node => node.text).join('')), ['Mục con thứ nhất', 'Mục con thứ hai'])
  assert.equal(list.content[1].content[0].content.map(node => node.text).join(''), 'Mục cuối')
})

test('real PDF places a centered Abstract between title metadata and Introduction', async () => {
  const document = { type: 'doc', content: [{ type: 'heading', attrs: { level: 1 }, content: [text('Introduction')] }, paragraph('Main manuscript body.')] }
  const { latex } = toLatex(document, 'Frame title', undefined, { author: 'Group 1 Research Proposal', date: 'October 2026', abstractEnabled: true, abstract: 'Forecasting abstract content. ' + 'This study examines visual styles and forecasting methods across multiple seasons. '.repeat(8) })
  const bytes = await backend.compileLatex(latex, [], { fresh: true })
  const loading = getDocument({ data: new Uint8Array(bytes), useSystemFonts: true })
  const pdf = await loading.promise
  try {
    const page = await pdf.getPage(1)
    const items = (await page.getTextContent()).items
    const find = value => items.find(item => item.str.includes(value))
    const heading = find('Abstract')
    assert.ok(heading)
    assert.ok(Math.abs(heading.transform[4] + heading.width / 2 - page.getViewport({ scale: 1 }).width / 2) < 1, 'Abstract heading is physically centered on the page')
    const title = find('Frame title'), date = find('October 2026'), abstract = find('Forecasting abstract content'), intro = find('Introduction')
    assert.ok(title.transform[5] > date.transform[5] && date.transform[5] > heading.transform[5] && heading.transform[5] > abstract.transform[5] && abstract.transform[5] > intro.transform[5], 'title, metadata, Abstract and Introduction retain their order')
  } finally { await loading.destroy() }
})

test('APA same-year labels and BibTeX string expansion agree across editor, PDF and Word', async () => {
  const bibliography = '@string{house="Example " # "Press"}\n@book{beta,author={Smith, John},title={Beta forecasting},publisher=house,year={2025}}\n@book{alpha,author={Smith, John},title={Alpha forecasting},publisher=house,year={2025}}'
  const entries = parseBibtex(bibliography)
  const numbers = citationNumbers([['beta', 'alpha']], entries, 'apa')
  const byKey = new Map(entries.map(entry => [entry.key, entry]))
  assert.equal(citationLabel(['alpha'], numbers, byKey, 'apa'), '(Smith, 2025a)')
  assert.equal(citationLabel(['beta'], numbers, byKey, 'apa'), '(Smith, 2025b)')
  const document = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'citation', attrs: { key: 'beta,alpha' } }] }] }
  const { latex } = toLatex(document, 'Year suffix', undefined, { bibliography, citationStyle: 'apa' })
  const pdf = await backend.compileLatex(latex, [], { assets: [{ filename: 'references.bib', data: bytesToBase64(strToU8(bibtexForCompile(bibliography, 'apa'))) }], fresh: true })
  const printed = await pdfText(pdf)
  assert.match(printed, /2025a/)
  assert.match(printed, /2025b/)
  assert.match(printed, /Example Press/)
  const word = await backend.convertWord('export', toWordAst(document, 'Year suffix', { bibliography, citationStyle: 'apa' }))
  const content = strFromU8(unzipSync(word.bytes)['word/document.xml']).replace(/<[^>]+>/g, '')
  assert.match(content, /2025a/)
  assert.match(content, /2025b/)
  assert.match(content, /Example Press/)
})

test('real PDFs retain manual journal captions and references without automatic table prefixes', async () => {
  const cell = value => ({ type: 'tableCell', content: [paragraph(value)] })
  const table = (tableNumber, caption, label, captionPosition) => ({ type: 'table', attrs: { tableNumber, caption, label, captionPosition, note: 'Values in percent.' }, content: [
    { type: 'tableRow', content: [cell('Forecast'), cell('8.7')] },
  ] })
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4//8/AAX+Av4N70a4AAAAAElFTkSuQmCC'
  for (const source of [undefined, builtInDocumentTemplates.find(item => item.id === 'ieee-conference').source]) {
    for (const position of ['top', 'bottom']) {
      const reference = { type: 'paragraph', content: [text('Manual reference: '), { type: 'crossReference', attrs: { target: 'tab:manual' } }] }
      const document = { type: 'doc', content: [reference,
        table('5.2.2', 'Forecast comparison', 'tab:manual', position),
        table('???', 'Pending title', 'tab:pending', position),
        table('', '', 'tab:blank', position),
        { type: 'imageBlock', attrs: { src: `data:image/png;base64,${png}`, caption: 'Figure ??? Forecast plot' } },
      ] }
      const { latex, images } = toLatex(document, 'Journal captions', source)
      const printed = await pdfText(await backend.compileLatex(latex, images, { fresh: true }))
      assert.match(printed, /Manual reference: 5\.2\.2/)
      for (const caption of ['Table 5.2.2. Forecast comparison', 'Table ???. Pending title', 'Figure ??? Forecast plot']) {
        assert.equal(printed.split(caption).length - 1, 1, printed)
      }
      assert.match(printed, /Note: Values in percent\./)
      assert.doesNotMatch(printed, /Bảng|Table [123]:|TABLE [123]|Ghi chú/u)
      assert.equal((printed.match(/Table /g) || []).length, 2, 'an empty caption must not create another Table heading')
      if (!source && position === 'top') {
        const tableDocument = { type: 'doc', content: document.content.filter(node => node.type === 'table') }
        const exported = await backend.convertWord('export', toWordAst(tableDocument, 'Journal captions'))
        const converted = await backend.convertWord('import', exported.bytes)
        const imported = await importWordAst(converted.ast)
        const tables = imported.document.content.filter(node => node.type === 'table')
        assert.equal(tables[0].attrs.tableNumber, '5.2.2')
        assert.equal(tables[0].attrs.caption, 'Forecast comparison')
        assert.equal(tables[1].attrs.tableNumber, '???')
      }
    }
  }
})

test('the draft shows the numbers that XeLaTeX prints for references and footnotes', async () => {
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4//8/AAX+Av4N70a4AAAAAElFTkSuQmCC'
  const heading = (level, value, label) => ({ type: 'heading', attrs: { level, label }, content: [text(value)] })
  const labels = ['sec:one', 'sec:sub', 'eq:one', 'sec:two', 'sec:deep', 'eq:two', 'fig:plan', 'tab:data']
  const document = { type: 'doc', content: [
    heading(1, '1 First', 'sec:one'), heading(2, '1.2 Inside', 'sec:sub'), { type: 'blockMath', attrs: { latex: 'a=b', label: 'eq:one' } }, { type: 'blockMath', attrs: { latex: 'plain' } },
    { type: 'paragraph', content: [text('Body'), { type: 'footnote', attrs: { text: 'Note one' } }] },
    heading(1, '4 Second', 'sec:two'), heading(2, 'Half', ''), heading(3, 'Deep', 'sec:deep'), { type: 'blockMath', attrs: { latex: 'c=d', label: 'eq:two' } },
    { type: 'imageBlock', attrs: { src: `data:image/png;base64,${png}`, caption: 'Figure 7. Plan', label: 'fig:plan' } },
    { type: 'table', attrs: { tableNumber: 'A.3', caption: 'Data', label: 'tab:data' }, content: [{ type: 'tableRow', content: [{ type: 'tableCell', content: [paragraph('x')] }] }] },
    { type: 'paragraph', content: [text('More'), { type: 'footnote', attrs: { text: 'Note two' } }] },
    ...labels.map((target, index) => ({ type: 'paragraph', content: [text(`Q${index}<`), { type: 'crossReference', attrs: { target } }, text('>')] })),
  ] }
  assert.equal(isValidDocument(document), true)
  const draft = getSchema(manuscriptExtensions({ current: false }, () => {})).nodeFromJSON(document)
  const report = '\\documentclass{report}\n\\begin{document}\n{{content}}\n\\end{document}'
  const ieee = builtInDocumentTemplates.find(item => item.id === 'ieee-conference').source
  for (const [source, options] of [[undefined, {}], [ieee, { ieee: true }], [report, { chaptered: true }]].flatMap(([source, options]) => [true, false].map(automaticHeadings => [source, { ...options, automaticHeadings }]))) {
    const { latex, images } = toLatex(document, 'References', source, { automaticHeadings: options.automaticHeadings })
    const printed = (await pdfText(await backend.compileLatex(latex, images, { fresh: true }))).replace(/\s+/gu, '')
    const { targets, footnotes } = numberReferences(draft, options)
    const shown = new Map(targets.map(target => [target.label, target.number || target.name]))
    labels.forEach((label, index) => assert.ok(printed.includes(`Q${index}<${shown.get(label)}>`), `${label} is ${shown.get(label)} in the draft; PDF: ${printed}`))
    for (const { node, number } of footnotes) assert.ok(printed.includes(`${number}${node.attrs.text.replace(' ', '')}`), `footnote ${number}; PDF: ${printed}`)
  }
})

test('IEEE level-three headings occupy a separate line before each kind of content', async () => {
  const heading = title => ({ type: 'heading', attrs: { level: 3 }, content: [text(title)] })
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4//8/AAX+Av4N70a4AAAAAElFTkSuQmCC'
  const document = { type: 'doc', content: [
    heading('3.1.1 Satellite'), paragraph('Observations begin here.'),
    heading('Indicators'), paragraph('Measurements follow.'),
    heading('(a) Categories'), { type: 'bulletList', content: [{ type: 'listItem', content: [paragraph('Vegetation')] }] },
    heading('Equation'), { type: 'blockMath', attrs: { latex: 'x=9876' } },
    heading('Dataset'), { type: 'table', content: [{ type: 'tableRow', content: [{ type: 'tableCell', content: [paragraph('Coverage')] }] }] },
    heading('First'), heading('Second'),
    heading('Diagram'), { type: 'imageBlock', attrs: { src: 'data:image/png;base64,' + png, caption: 'Example' } },
  ] }
  for (const id of ['ieee-conference', 'ieee-journal']) {
    const template = builtInDocumentTemplates.find(item => item.id === id)
    const { latex, images } = toLatex(document, 'Survey', template.source, { automaticHeadings: true })
    assert.match(latex, /\\subsubsection\*\{3\.1\.1 Satellite\}/)
    assert.match(latex, /\\subsubsection\{Indicators\}/)
    const bytes = await backend.compileLatex(latex, images, { fresh: true })
    const loading = getDocument({ data: new Uint8Array(bytes), useSystemFonts: true })
    try {
      const page = await (await loading.promise).getPage(1)
      const { items } = await page.getTextContent()
      const y = word => items.find(item => item.str.includes(word))?.transform[5]
      for (const [title, next] of [
        ['Satellite', 'Observations'], ['Indicators', 'Measurements'], ['Categories', 'Vegetation'],
        ['Equation', '9876'], ['Dataset', 'Coverage'], ['First', 'Second'], ['Diagram', 'Example'],
      ]) assert.ok(y(title) > y(next), id + ' ' + title + ' before ' + next)
    } finally { await loading.destroy() }
  }
})

test('IEEE keeps typed captions and notes with wide tables and fills both columns around them', async () => {
  const source = builtInDocumentTemplates.find(item => item.id === 'ieee-conference').source
  const headers = ['Observations', 'National predictors', 'Regional predictors', 'Coverage']
  const prose = count => Array.from({ length: count }, () => paragraph('Evidence from agriculture shows the consequences of measuring conditions at different scales. '.repeat(6)))
  const document = { type: 'doc', content: [
    ...prose(4),
    { type: 'paragraph', content: [text('Reference '), { type: 'crossReference', attrs: { target: 'tab:table-1' } }, text(' resolved.')] },
    paragraph('Table 2. Composition'),
    { type: 'table', content: [{ type: 'tableRow', content: headers.map(value => ({
      type: 'tableHeader', content: [paragraph(value)],
    })) }] },
    paragraph('Note. Rounded values.'),
    { type: 'heading', attrs: { level: 3 }, content: [text('3.1.1 Satellite')] },
    ...prose(16),
  ] }
  const { latex } = toLatex(document, 'Survey', source, { automaticHeadings: false })
  const loading = getDocument({ data: new Uint8Array(await backend.compileLatex(latex, [], { fresh: true })), useSystemFonts: true })
  try {
    const pdf = await loading.promise
    const pages = []
    for (let number = 1; number <= pdf.numPages; number++) pages.push((await (await pdf.getPage(number)).getTextContent()).items)
    assert.match(pages[0].map(item => item.str).join(' '), /Reference\s+2\s+resolved/)
    const page = pages.findIndex(items => items.some(item => item.str.includes('Composition')))
    const place = word => pages[page].find(item => item.str.includes(word))
    const y = word => place(word)?.transform[5]
    assert.ok(y('Composition') > y('Observations') && y('Observations') > y('Rounded'), 'caption, table and note stay in order')
    assert.ok(y('Composition') - y('Observations') < 30, 'the caption sits right above the table')
    const center = (from, to) => (place(from).transform[4] + place(to).transform[4] + place(to).width) / 2
    assert.ok(Math.abs(center('Table', 'Composition') - center('Observations', 'Coverage')) < 6, 'the caption is centred on the table')
    // The page before the table is full: both columns reach its lower part.
    assert.ok(page > 0)
    for (const inColumn of [x => x < 300, x => x > 300]) {
      assert.ok(pages[page - 1].some(item => item.str.trim() && inColumn(item.transform[4]) && item.transform[5] < 150), 'no column is left empty')
    }
  } finally { await loading.destroy() }
})

test('real XeLaTeX paginates long tables and repeats headers in single-column and IEEE documents', async () => {
  const cell = (type, value) => ({ type, content: [paragraph(value)] })
  const document = { type: 'doc', content: [{ type: 'table', attrs: { caption: 'Long table regression', label: 'tab:long' }, content: [
    { type: 'tableRow', content: [cell('tableHeader', 'Record'), cell('tableHeader', 'Description')] },
    ...Array.from({ length: 120 }, (_, index) => ({ type: 'tableRow', content: [cell('tableCell', `R${String(index + 1).padStart(3, '0')}`), cell('tableCell', 'Data retained across page boundaries')] })),
  ] }] }
  for (const source of [undefined, builtInDocumentTemplates.find(item => item.id === 'ieee-conference').source]) {
    const { latex } = toLatex(document, 'Pagination', source)
    const bytes = await backend.compileLatex(latex, [], { fresh: true })
    const loading = getDocument({ data: new Uint8Array(bytes), useSystemFonts: true })
    const pdf = await loading.promise
    try {
      const pages = []
      for (let number = 1; number <= pdf.numPages; number++) pages.push((await (await pdf.getPage(number)).getTextContent()).items.map(item => item.str).join(' '))
      assert.ok(pages.filter(page => page.includes('Record') && page.includes('Description')).length >= 2, 'table headers repeat across pages')
      const printed = pages.join(' ')
      for (let number = 1; number <= 120; number++) assert.ok(printed.includes(`R${String(number).padStart(3, '0')}`), `row ${number} is retained`)
      assert.ok(printed.includes('Long table regression'))
    } finally { await loading.destroy() }
  }
})

test('Word export accepts valid embedded images and rejects MIME mismatches', async () => {
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4//8/AAX+Av4N70a4AAAAAElFTkSuQmCC'
  const document = { type: 'doc', content: [{ type: 'imageBlock', attrs: { src: `data:image/png;base64,${png}`, alt: 'Pixel', caption: 'Đồ thị A_B & 50%' } }] }
  const exported = await backend.convertWord('export', toWordAst(document, 'Image test'))
  assert.equal(Object.keys(unzipSync(exported.bytes)).filter(name => name.startsWith('word/media/')).length, 1)
  const imported = await backend.convertWord('import', exported.bytes)
  assert.equal(imported.ast.blocks[0].t, 'Figure')
  const caption = imported.ast.blocks[0].c[1][1].flatMap(block => block.c).filter(item => item.t === 'Str').map(item => item.c).join(' ')
  assert.equal(caption, 'Đồ thị A_B & 50%')
  const { latex, images } = toLatex(document, 'Image caption')
  const pdf = await backend.compileLatex(latex, images)
  assert.match(await pdfText(pdf), /Đồ thị A_B & 50%/u)

  const invalid = structuredClone(document)
  invalid.content[0].attrs.src = 'data:image/png;base64,/9j/4AAQ'
  await assert.rejects(backend.convertWord('export', toWordAst(invalid, 'Image test')), /không khớp/)
})

test('real XeLaTeX and Pandoc export narrative citations with authors in the sentence', async () => {
  const bibliography = '@article{sousa, author={Sousa, P and Other, A and Third, B}, title={Demand}, journal={Journal}, year={2025}}\n@article{giri,author={Giri, A and Chen, B},title={Forecasting},journal={Journal},year={2022}}'
  const document = { type: 'doc', content: [{ type: 'paragraph', content: [text('Theo '), { type: 'citation', attrs: { key: 'sousa', mode: 'narrative' } }, text(', demand improves. '), { type: 'citation', attrs: { key: 'giri', mode: 'narrative' } }, text(' compared methods.')] }] }
  for (const citationStyle of ['apa', 'authoryear', 'unsrt']) {
    const { latex } = toLatex(document, 'Narrative', undefined, { bibliography, citationStyle })
    const pdf = await backend.compileLatex(latex, [], { assets: [{ filename: 'references.bib', data: bytesToBase64(strToU8(bibliography)) }] })
    assert.equal(pdf.subarray(0, 5).toString(), '%PDF-')
    const printed = await pdfText(pdf)
    assert.match(printed, /Sousa/)
    assert.doesNotMatch(printed, /\[\?\]|\(\?\)/)
    const exported = await backend.convertWord('export', toWordAst(document, 'Narrative', { bibliography, citationStyle }))
    const xml = strFromU8(unzipSync(exported.bytes)['word/document.xml'])
    const content = xml.replace(/<[^>]+>/g, '')
    assert.match(content, /Theo Sousa/)
    assert.match(content, /Giri/)
    assert.doesNotMatch(content, /Theo \(Sousa/)
    if (citationStyle === 'apa' || citationStyle === 'authoryear') assert.match(content, /2025/)
  }
})

test('compiled numeric PDF resolves underscore keys and prints the same 6, 7, 8 labels as the editor', async () => {
  const entries = Array.from({ length: 8 }, (_, index) => ({ key: `ref_${index + 1}`, author: index === 5 ? 'Ma' : index === 6 ? 'Ding' : index === 7 ? 'Chen' : `Author${index + 1}` }))
  const bibliography = entries.map(entry => `@article{${entry.key},author={${entry.author}, A and Other, B and Third, C},title={Study},journal={Journal},year={2025}}`).join('\n')
  const document = { type: 'doc', content: [{ type: 'paragraph', content: entries.slice(0, 5).flatMap(entry => [{ type: 'citation', attrs: { key: entry.key } }, text(' ')]) }, { type: 'paragraph', content: entries.slice(5).flatMap(entry => [text(`${entry.author} et al. `), { type: 'citation', attrs: { key: entry.key } }, text(', ')]) }] }
  const { latex } = toLatex(document, 'Numeric regression', undefined, { bibliography, citationStyle: 'unsrt' })
  const pdf = await backend.compileLatex(latex, [], { assets: [{ filename: 'references.bib', data: bytesToBase64(strToU8(bibtexForCompile(bibliography, 'unsrt'))) }] })
  const printed = await pdfText(pdf)
  assert.match(printed, /Ma et al\.\s*\[6\]/)
  assert.match(printed, /Ding et al\.\s*\[7\]/)
  assert.match(printed, /Chen et al\.\s*\[8\]/)
  assert.doesNotMatch(printed, /\[\?\]/)
  await mkdir('artifacts/citation-scan', { recursive: true })
  await writeFile('artifacts/citation-scan/numeric-regression.pdf', pdf)
})

test('the supplied grouped APA citation prints both works in PDF and Word without numeric labels', async () => {
  const bibliography = '@article{swami_2024,author={Swaminathan, S and Venkitasubramony, R},year={2024},title={One},journal={Journal}}\n@article{anitha_2025,author={Anitha, A and Neelakandan, S},year={2025},title={Two},journal={Journal}}'
  const document = { type: 'doc', content: [{ type: 'paragraph', content: [text('Evidence '), { type: 'citation', attrs: { key: 'swami_2024,anitha_2025' } }, text('.')] }] }
  const settings = { bibliography, citationStyle: 'apa' }
  const { latex } = toLatex(document, 'APA grouped regression', undefined, settings)
  const pdf = await backend.compileLatex(latex, [], { assets: [{ filename: 'references.bib', data: bytesToBase64(strToU8(bibtexForCompile(bibliography, 'apa'))) }] })
  const printed = await pdfText(pdf)
  assert.match(printed, /Evidence \(Anitha & Neelakandan, 2025; Swaminathan & Venkitasubramony, 2024\)/)
  assert.doesNotMatch(printed, /\[\?\]|\[1\]/)
  const exported = await backend.convertWord('export', toWordAst(document, 'APA grouped regression', settings))
  const xml = strFromU8(unzipSync(exported.bytes)['word/document.xml'])
  const wordText = xml.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/\s+/g, ' ')
  assert.match(wordText, /Evidence \(Anitha & Neelakandan, 2025; Swaminathan & Venkitasubramony, 2024\)/)
  await mkdir('artifacts/citation-scan', { recursive: true })
  await writeFile('artifacts/citation-scan/apa-grouped-regression.pdf', pdf)
  await writeFile('artifacts/citation-scan/apa-grouped-regression.docx', exported.bytes)
})

test('the compiler rejects unresolved citation warnings instead of returning a PDF containing [?]', async () => {
  const bibliography = '@article{known,author={Author, A},title={Known},journal={Journal},year={2025}}'
  const document = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'citation', attrs: { key: 'known,missing' } }] }] }
  for (const citationStyle of ['unsrt', 'apa']) {
    const { latex } = toLatex(document, 'Unresolved', undefined, { bibliography, citationStyle })
    await assert.rejects(backend.compileLatex(latex, [], { assets: [{ filename: 'references.bib', data: bytesToBase64(strToU8(bibliography)) }] }), /Trích dẫn chưa được giải quyết/)
  }
})

test('IEEE keeps both expressions and the tag within the column', async () => {
  const template = builtInDocumentTemplates.find(item => item.id === 'ieee-conference').source
  const formula = value => ({ type: 'blockMath', attrs: { latex: value } })
  const url = 'https://example.org/' + 'long-hyphenated-report-title-'.repeat(5)
  const { latex } = toLatex({ type: 'doc', content: [
    formula('a=' + 'x+'.repeat(9) + '1234,\\qquad b=' + 'y+'.repeat(9) + '5678\\tag{5}'),
    formula('c=' + 'z+'.repeat(22) + '9876'),
    { type: 'paragraph', content: [{ ...text(url), marks: [{ type: 'link', attrs: { href: url } }] }] },
  ] }, 'Survey', template, { numberedEquations: true })
  const response = await backend.request('/api/compile', { method: 'POST', body: JSON.stringify({ latex, fresh: true, images: [] }) })
  assert.equal(response.status, 200)
  assert.doesNotMatch(response.headers.get('X-Vietlatex-Layout') || '', /:h:/)
  const loading = getDocument({ data: new Uint8Array(await response.arrayBuffer()), useSystemFonts: true })
  try {
    const { items } = await (await (await loading.promise).getPage(1)).getTextContent()
    const item = word => items.find(entry => entry.str.includes(word))
    assert.ok(item('1234').transform[5] > item('5678').transform[5])
    for (const word of ['1234', '5678', '(5)', '9876']) {
      const part = item(word)
      assert.ok(part.transform[4] + part.width < 306, word + ' stays in the left column')
    }
  } finally { await loading.destroy() }
})

test('real overfull table, image and equation warnings survive PDF cache hits', async () => {
  const latex = String.raw`\documentclass{article}
\usepackage{graphicx}
\setlength{\textwidth}{120pt}
\begin{document}
\noindent\begin{tabular}{l} \rule{230pt}{5pt} \end{tabular}

\begin{equation}
x = \hbox{\rule{260pt}{5pt}}
\end{equation}
\noindent\includegraphics[width=240pt,height=4pt]{image-1.png}
\end{document}`
  for (const fresh of [true,false]) {
    const response = await backend.request('/api/compile',{method:'POST',body:JSON.stringify({latex,fresh,images:[{filename:'image-1.png',data:'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4//8/AAX+Av4N70a4AAAAAElFTkSuQmCC'}]})})
    const layout = response.headers.get('X-Vietlatex-Layout') || ''
    assert.equal(Buffer.from(await response.arrayBuffer()).subarray(0,5).toString(),'%PDF-')
    assert.match(layout,/table:h:/)
    assert.match(layout,/math:h:/)
    assert.match(layout,/image:h:/)
  }
})

test('symbols, NFD Vietnamese and quotes typed as plain text all reach the PDF', async () => {
  const document = { type: 'doc', content: [
    { type: 'heading', attrs: { level: 1 }, content: [text('Mức ý nghĩa α ≤ 0,05')] },
    paragraph('Khi p ≤ 0,05 và ℝ ⇒ ✓ thì "Tiếng Việt" ưỡng.'.normalize('NFD')),
    { type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph' }] }] },
    { type: 'paragraph', content: [text('Chú'), { type: 'footnote', attrs: { text: 'Tỉ lệ $x_1$ là 5$' } }] },
    paragraph('Cười 😀.'),
  ] }
  for (const template of [undefined, builtInDocumentTemplates.find(item => item.source.includes('IEEEtran')).source]) {
    const { latex } = toLatex(document, 'Hệ số β', template, { tableOfContents: !template })
    const response = await backend.request('/api/compile', { method: 'POST', body: JSON.stringify({ latex, fresh: true, images: [] }) })
    const line = latex.split('\n').findIndex(value => value.includes('😀')) + 1
    assert.equal(response.headers.get('X-Vietlatex-Layout'), `glyph:u:1F600:${line}`)
    const printed = (await pdfText(await response.arrayBuffer())).normalize('NFKC').replace(/\s+/gu, '')
    assert.ok(printed.includes('Khip≤0,05vàR⇒✓thì“TiếngViệt”ưỡng.'), printed)
    assert.match(printed, /Hệsốβ/u)
    assert.match(printed, /α≤0,05/iu)
    assert.match(printed, /Tỉlệx1là5\$/u)
  }
})
