import assert from 'node:assert/strict'
import test, { after } from 'node:test'
import { builtInDocumentTemplates, toLatex } from '../../src/services/latex/DocumentSerializer.js'
import { readLatexSource } from '../../src/services/exchange/WordDocument.js'
import { isValidDocument } from '../../src/services/document/DocumentData.js'
import { startBackendForTests } from '../support/backend-test-client.mjs'

const backend = await startBackendForTests()
after(() => backend.close())
globalThis.window = { desktopAPI: { parseLatexSource: async source => ({ ast: await (await backend.request('/api/latex/parse', { method: 'POST', headers: { 'Content-Type': 'text/plain; charset=utf-8' }, body: source })).json() }) } }

const t = (text, ...marks) => ({ type: 'text', text, ...(marks.length ? { marks: marks.map(mark => typeof mark === 'string' ? { type: mark } : mark) } : {}) })
const p = (...content) => ({ type: 'paragraph', content: content.map(item => typeof item === 'string' ? t(item) : item) })
const cell = (type, text, attrs = {}) => ({ type, attrs: { rowspan: 1, colspan: 1, ...attrs }, content: [p(text)] })
const row = (...content) => ({ type: 'tableRow', content })
const table = attrs => ({ type: 'table', attrs: { caption: 'Kết quả 50% với $x_1$', tableNumber: '2', label: 'tab:kq', ...attrs }, content: [
  row(cell('tableHeader', 'Gộp ngang', { colspan: 2 }), cell('tableHeader', 'C')),
  row(cell('tableCell', 'dọc', { rowspan: 2 }), cell('tableCell', '[x]'), cell('tableCell', '1_2')),
  row(cell('tableCell', 'a & b'), cell('tableCell', 'c', { align: 'right' })),
] })
const draft = { type: 'doc', content: [
  { type: 'heading', attrs: { level: 1 }, content: [t('Mức ý nghĩa α ≤ 0,05')] },
  p('Giá "tốt" ', t('tô nền nhiều chữ', { type: 'highlight', attrs: { color: '#FFF59D' } }), ' và ', t('đỏ', { type: 'textStyle', attrs: { color: '#C62828' } }), ' rồi ', t('gạch', 'strike'), '.'),
  { ...p('Giữa trang'), attrs: { textAlign: 'center' } },
  p('Chú thích', { type: 'footnote', attrs: { text: 'Có $x^2$ ở đây' } }, ', ', { type: 'citation', attrs: { key: 'a1', mode: 'narrative' } }, ' và ', { type: 'crossReference', attrs: { target: 'eq:a' } }, '.'),
  { type: 'blockMath', attrs: { latex: 'x = y', label: 'eq:a' } },
  { type: 'codeBlock', content: [t('for i in range(3):\n  print("%d_$" % i)  # \\a{b} ^~\n\nend')] },
  { type: 'pageBreak' },
  table({ note: 'Ghi chú: $p$ nhỏ.' }),
  p('Đoạn cuối.'),
] }
const settings = { citationStyle: 'apa', bibliography: '@article{a1,title={T},author={An, B},year={2024},journal={J}}', abstract: 'Tóm tắt ngắn.', abstractEnabled: true, author: 'An', date: '2026' }
const text = node => node.text || node.attrs?.latex || (node.content || []).map(text).join('')
const find = (node, type) => [...(node.type === type ? [node] : []), ...(node.content || []).flatMap(child => find(child, type))]
const joinText = nodes => nodes.reduce((joined, node) => {
  const last = joined.at(-1)
  if (last?.type === 'text' && node.type === 'text' && JSON.stringify(last.marks) === JSON.stringify(node.marks)) last.text += node.text
  else joined.push({ ...node })
  return joined
}, [])

for (const template of [undefined, ...builtInDocumentTemplates.filter(item => item.source.includes('IEEEtran')).map(item => item.source)]) {
  const name = /\\documentclass(\[.*?\])?/u.exec(template || '')?.[1] || 'the default template'
  test(`editing one paragraph of the source leaves every other block as it was (${name})`, async () => {
    const { latex, sourceBlocks } = toLatex(draft, 'Tên', template, settings)
    const edited = latex.replace('Đoạn cuối.', 'Đoạn cuối đã sửa.')
    const { document } = await readLatexSource(edited, [], [], sourceBlocks)
    assert.deepEqual(document.content.slice(0, -1), draft.content.slice(0, -1))
    assert.equal(text(document.content.at(-1)), 'Đoạn cuối đã sửa.')
  })

  test(`the app's own LaTeX can be read back without the draft (${name})`, async () => {
    const { latex } = toLatex(draft, 'Tên', template, settings)
    const { document, metadata } = await readLatexSource(latex)
    assert.ok(isValidDocument(document))
    assert.equal(metadata.abstract, 'Tóm tắt ngắn.')
    assert.deepEqual(document.content.map(node => node.type), draft.content.map(node => node.type))
    const marked = { ...document.content[1], content: joinText(document.content[1].content) }
    assert.deepEqual(marked.content.filter(node => node.marks), draft.content[1].content.filter(node => node.marks))
    assert.equal(document.content[2].attrs.textAlign, 'center')
    assert.equal(find(document, 'footnote')[0].attrs.text, 'Có $x^2$ ở đây')
    assert.equal(find(document, 'crossReference')[0].attrs.target, 'eq:a')
    assert.deepEqual(find(document, 'blockMath')[0].attrs, { latex: 'x = y', label: 'eq:a' })
    assert.equal(text(find(document, 'codeBlock')[0]), text(draft.content[5]))
    const [read] = find(document, 'table')
    assert.deepEqual([read.attrs.caption, read.attrs.tableNumber, read.attrs.label, read.attrs.note], ['Kết quả 50% với $x_1$', '2', 'tab:kq', 'Ghi chú: $p$ nhỏ.'])
    assert.deepEqual(read.content.map(line => line.content.map(item => [text(item), item.attrs.rowspan, item.attrs.colspan])),
      [[['Gộp ngang', 1, 2], ['C', 1, 1]], [['dọc', 2, 1], ['[x]', 1, 1], ['1_2', 1, 1]], [['a & b', 1, 1], ['c', 1, 1]]])
  })
}

test('every table style is read back as a table with the same cells', async () => {
  const styles = ['academic', 'striped', 'shaded', 'grid', 'minimal']
  const wide = 'một ô dài đủ để cột phải xuống dòng '.repeat(4).trim()
  const tables = styles.map(tableStyle => {
    const node = table({ tableStyle, label: `tab:${tableStyle}`, captionPosition: tableStyle === 'grid' ? 'bottom' : 'top' })
    node.content.push(row(cell('tableCell', wide), cell('tableCell', wide), cell('tableCell', 'z')))
    return node
  })
  for (const template of [undefined, builtInDocumentTemplates.find(item => item.source.includes('IEEEtran')).source]) {
    const { document } = await readLatexSource(toLatex({ type: 'doc', content: tables }, 'Bảng', template).latex)
    const read = find(document, 'table')
    assert.deepEqual(read.map(node => node.attrs.label), tables.map(node => node.attrs.label))
    for (const node of read) assert.deepEqual(node.content.map(line => line.content.map(text)), [['Gộp ngang', 'C'], ['dọc', '[x]', '1_2'], ['a & b', 'c'], [wide, wide, 'z']])
  }
})

test('a separately formatted table caption stays editable in IEEE source', async () => {
  const template = builtInDocumentTemplates.find(item => item.id === 'ieee-conference').source
  const content = [p(t('Table 2.', 'bold'), ' Caption'), table({ caption: '', tableNumber: '', note: '' }), p('Note. Rounded'), p('Next')]
  const { latex, sourceBlocks } = toLatex({ type: 'doc', content }, 'Title', template)
  for (const edited of [latex.replace('Caption', 'Edited'), latex.replace('Next', 'Edited'), latex.replace('Rounded', 'Edited')]) {
    const { document } = await readLatexSource(edited, [], [], sourceBlocks)
    assert.deepEqual(document.content.map(node => node.type), ['paragraph', 'table', 'paragraph', 'paragraph'])
    assert.equal(text(document.content[0]), edited.includes('Caption') ? 'Table 2. Caption' : 'Table 2. Edited')
    assert.equal(text(document.content[2]), edited.includes('Rounded') ? 'Note. Rounded' : 'Note. Edited')
  }
})

test('editing a multipage IEEE table preserves the separately typed caption and note', async () => {
  const template = builtInDocumentTemplates.find(item => item.id === 'ieee-conference').source
  const long = { type: 'table', content: Array.from({ length: 65 }, (_, i) => row(cell('tableCell', String(i)))) }
  const content = [p(t('Table 2.', 'bold'), ' Caption'), long, p('Note. Rounded'), p('Next')]
  const { latex, sourceBlocks } = toLatex({ type: 'doc', content }, 'Title', template)
  assert.match(latex, /\\begin\{longtable\}/)
  const { document } = await readLatexSource(latex.replace('Caption', 'Edited'), [], [], sourceBlocks)
  assert.deepEqual(document.content.map(node => node.type), content.map(node => node.type))
  assert.equal(text(document.content[0]), 'Table 2. Edited')
  assert.equal(document.content[0].content[0].marks[0].type, 'bold')
  assert.equal(document.content[1].content.length, 65)
  assert.equal(text(document.content[2]), 'Note. Rounded')
})

test('a table across both columns and the appendix are read back from IEEE source', async () => {
  const template = builtInDocumentTemplates.find(item => item.id === 'ieee-conference').source
  const heading = value => ({ type: 'heading', attrs: { level: 1 }, content: [t(value)] })
  const cells = (type, value) => row(...Array.from({ length: 9 }, (_, index) => cell(type, `${value}${index}`)))
  const content = [p('Before'), { type: 'table', attrs: { label: 'tab:wide' }, content: [cells('tableHeader', 'Header'), cells('tableCell', '0.032')] }, { type: 'pageBreak' }, heading('Appendix'), p('Survey'), heading('References'), p('[1] A.')]
  const { latex } = toLatex({ type: 'doc', content }, 'Title', template)
  assert.match(latex, /\\begin\{vietlatexwidetable\}/)
  const { document } = await readLatexSource(latex)
  assert.deepEqual(document.content.map(node => node.type), content.map(node => node.type))
  assert.deepEqual(document.content.filter(node => node.type === 'heading').map(text), ['Appendix', 'References'])
  assert.deepEqual(find(document, 'table')[0].content.map(line => line.content.map(text)), content[1].content.map(line => line.content.map(text)))
})

test('editing a fitted IEEE equation restores the two expressions and the original tag', async () => {
  const template = builtInDocumentTemplates.find(item => item.id === 'ieee-conference').source
  const formula = 'a=\\frac{x}{z},\\qquad b=y\\tag{5}'
  const { latex, sourceBlocks } = toLatex({ type: 'doc', content: [
    p('Before'), { type: 'blockMath', attrs: { latex: formula } }, p('After'),
  ] }, 'Math', template)
  const { document } = await readLatexSource(latex.replace('b=y', 'b=w'), [], [], sourceBlocks)
  assert.equal(find(document, 'blockMath')[0].attrs.latex, formula.replace('b=y', 'b=w'))
})

test('blocks inside a rewritten environment fall back to reading the whole source', async () => {
  const { latex, sourceBlocks } = toLatex({ type: 'doc', content: [p('Một.'), p('Hai.')] }, 'Tên')
  const moved = latex.replace('Một.\n\nHai.', 'Hai.\n\nMột. Thêm \\emph{nhấn}.')
  const { document } = await readLatexSource(moved, [], [], sourceBlocks)
  assert.deepEqual(document.content.map(text), ['Hai.', 'Một. Thêm nhấn.'])
})
