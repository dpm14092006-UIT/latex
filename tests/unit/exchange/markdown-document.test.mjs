import assert from 'node:assert/strict'
import test from 'node:test'
import { frontMatter, importMarkdownAst, markdownAst, readMarkdown, splitFrontMatter } from '../../../src/services/exchange/MarkdownDocument.js'
import { checkWordExport } from '../../../src/services/document/ConversionGuard.js'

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

test('Markdown keeps the title, author and date in front matter', () => {
  const header = frontMatter('Luận "A": phần 1', { author: 'Nguyễn A\nTrần B', date: '12/12/2026' })
  assert.deepEqual(splitFrontMatter(header + '# Mở đầu'), { body: '\n# Mở đầu', metadata: { title: 'Luận "A": phần 1', author: 'Nguyễn A\nTrần B', date: '12/12/2026' } })
  assert.equal(frontMatter('', {}), '')
  assert.deepEqual(splitFrontMatter('---\r\ntitle: Bài viết\r\n---\r\nA'), { body: 'A', metadata: { title: 'Bài viết' } })
})

test('front matter that cannot be represented stays visible in the document', () => {
  for (const input of ['---\ntitle: A\ntags: x\n---\nB', '---\ntitle: |\n  A\n---\nB', '---\ntitle: "A\n---\nB', '---\n\nĐoạn\n\n---\nB', 'A\n---\ntitle: A\n---']) {
    assert.deepEqual(splitFrontMatter(input), { body: input, metadata: {} })
  }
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
