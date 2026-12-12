import assert from 'node:assert/strict'
import test from 'node:test'
import { importMarkdownAst, markdownAst, readMarkdown } from '../src/services/MarkdownDocument.js'
import { checkWordExport } from '../src/services/ConversionGuard.js'

const attr = ['', [], []]
const text = c => ({ t: 'Str', c })
const para = (...c) => ({ t: 'Para', c })

test('Markdown preserves Unicode headings, math, strong text and links', async () => {
  const { document, warnings } = await importMarkdownAst({ blocks: [
    { t: 'Header', c: [4, attr, [text('Đề tài')]] },
    para({ t: 'Strong', c: [text('Giá trị')] }, { t: 'Math', c: [{ t: 'InlineMath' }, 'x^2'] }),
    para({ t: 'Link', c: [attr, [text('Ví dụ')], ['https://example.com', '']] }),
  ] })
  assert.equal(warnings.length, 1)
  assert.equal(document.content[0].attrs.level, 3)
  const ast = markdownAst(document, 'Tên tệp', { bibliography: 'private references', author: 'Private' })
  assert.equal(ast.blocks[0].c[2][0].c, 'Đề')
  assert.equal(ast.blocks[1].c[0].t, 'Strong')
  assert.equal(ast.blocks[1].c[1].c[1], 'x^2')
  assert.equal(ast.blocks[2].c[0].c[2][0], 'https://example.com')
  assert.doesNotMatch(JSON.stringify(ast), /private/i)
})

test('Markdown never resolves external images, file paths or unsupported links', async () => {
  const { document, warnings } = await importMarkdownAst({ blocks: [para(
    { t: 'Image', c: [attr, [text('Hình')], ['https://example.org/image.png', '']] },
    { t: 'Image', c: [attr, [], ['../local.jpg', '']] },
    { t: 'Link', c: [attr, [text('Tệp')], ['file:///tmp/path', '']] },
  )] })
  assert.equal(warnings.length, 2)
  assert.match(JSON.stringify(document), /local\.jpg/)
  assert.equal(document.content[0].content.every(n => n.type === 'text' && !n.marks), true)
})

test('Markdown rejects empty, invalid UTF-8, oversized files and pending LaTeX conversion', async () => {
  await assert.rejects(readMarkdown(new Blob(['   '])), /trống/)
  await assert.rejects(readMarkdown(new Blob([new Uint8Array([255])])), /UTF-8/)
  await assert.rejects(readMarkdown({size: 33 * 1024 * 1024}), /32 MB/)
  assert.throws(() => checkWordExport({ source: 'x', status: { kind: 'pending' }, format: 'Markdown' }), /Markdown/)
})

test('Markdown preserves a data row equal to the header, unlike the Word-specific workaround', async () => {
  const cell = type => ({ type, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'A' }] }] })
  const table = { type: 'table', content: ['tableHeader', 'tableCell'].map(type => ({ type: 'tableRow', content: [cell(type)] })) }
  const { document } = await importMarkdownAst(markdownAst({ type: 'doc', content: [table] }, 'Bảng'))
  assert.equal(document.content[0].content.length, 2)
})
