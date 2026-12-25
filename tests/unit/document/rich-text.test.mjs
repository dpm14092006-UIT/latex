import assert from 'node:assert/strict'
import test from 'node:test'
import { toLatex } from '../../../src/services/latex/DocumentSerializer.js'
import { isValidDocument } from '../../../src/services/document/DocumentData.js'
import { createProject, createTask, sanitizeWorkspace } from '../../../src/services/workspace/WorkspaceData.js'
import { importWordAst, readLatexSource, toWordAst, WORD_PAGE_BREAK } from '../../../src/services/exchange/WordDocument.js'
import { bytesToBase64 } from '../../../src/services/workspace/ProjectAssets.js'
import { normalizeColor, normalizeTextColor, normalizeDocumentTextColors, normalizeFontSize, normalizeLinkInput } from '../../../src/services/document/RichTextFormats.js'
import { normalizeDocumentSpacing } from '../../../src/services/document/DocumentSpacing.js'
import { ImageBlock } from '../../../src/services/images/ImageBlock.js'

const doc = content => ({ type: 'doc', content })
const para = (content, attrs) => ({ type: 'paragraph', ...(attrs ? { attrs } : {}), content })
const text = (value, marks) => ({ type: 'text', text: value, ...(marks ? { marks } : {}) })

test('image HTML export marks images for lazy loading and asynchronous decoding', () => {
  const html = ImageBlock.config.renderHTML({ node: { attrs: { caption: 'Ảnh' } }, HTMLAttributes: { src: 'data:image/png;base64,AA==' } })
  assert.equal(html[2][0], 'img')
  assert.equal(html[2][1].loading, 'lazy')
  assert.equal(html[2][1].decoding, 'async')
})

test('repairs pasted prose NBSP across marks, persists repair, and preserves isolated units and code', () => {
  const original = doc([
    para([text('Chỉ\u00a0số\u00a0thực\u00a0vật', [{ type: 'bold' }]), text('\u00a0được\u00a0đo\u00a0theo\u00a0quý.')]),
    para([text('Độ phân giải 250\u00a0m.')]),
    { type: 'codeBlock', content: [text('a\u00a0b\u00a0c\u00a0d')] },
  ])
  const repaired = normalizeDocumentSpacing(original)
  assert.equal(repaired.content[0].content[0].text, 'Chỉ số thực vật')
  assert.deepEqual(repaired.content[0].content[0].marks, [{ type: 'bold' }])
  assert.equal(repaired.content[1], original.content[1])
  assert.equal(repaired.content[2], original.content[2])
  assert.equal(original.content[0].content[0].text, 'Chỉ\u00a0số\u00a0thực\u00a0vật')
  assert.equal(normalizeDocumentSpacing(repaired), repaired)
  const task = createTask('Repair', original)
  assert.deepEqual(task.document, repaired)
  const project = createProject('Repair', task)
  project.tasks[0].document = original
  assert.deepEqual(sanitizeWorkspace({ projects: [project] }).projects[0].tasks[0].document, repaired)
  assert.match(toLatex(original, 'Repair').latex, /Chỉ số thực vật/)
})

test('Word export attaches captions to their image figures', () => {
  const image = { type: 'imageBlock', attrs: { src: 'data:image/png;base64,iVBORw==', alt: 'File name', caption: 'Đồ thị vận tốc' } }
  const ast = toWordAst(doc([image]), 'Image caption')
  assert.equal(ast.blocks[0].t, 'Figure')
  assert.deepEqual(ast.blocks[0].c[1][1][0].c, [{ t: 'Str', c: 'Đồ' }, { t: 'Space' }, { t: 'Str', c: 'thị' }, { t: 'Space' }, { t: 'Str', c: 'vận' }, { t: 'Space' }, { t: 'Str', c: 'tốc' }])
  assert.equal(ast.blocks[0].c[2][0].c[0].t, 'Image')
})

test('serializer emits Word-style character formatting', () => {
  const { latex } = toLatex(doc([para([
    text('H'), text('2', [{ type: 'subscript' }]), text('O x'), text('2', [{ type: 'superscript' }]), text(' '),
    text('đỏ', [{ type: 'textStyle', attrs: { color: '#c62828', fontSize: null } }]), text(' '),
    text('lớn', [{ type: 'textStyle', attrs: { color: null, fontSize: '18pt' } }]), text(' '),
    text('tô sáng & rõ', [{ type: 'highlight', attrs: { color: '#c5e1a5' } }]),
  ])]), 'T')
  assert.match(latex, /H\\textsubscript\{2\}O x\\textsuperscript\{2\}/)
  assert.match(latex, /\\textcolor\[HTML\]\{C62828\}\{đỏ\}/)
  assert.match(latex, /\{\\fontsize\{18pt\}\{21\.6pt\}\\selectfont lớn\}/)
  // Each word is boxed separately so highlighted text can wrap.
  assert.match(latex, /\\vietlatexhl\{C5E1A5\}\{tô\} \\vietlatexhl\{C5E1A5\}\{sáng\} \\vietlatexhl\{C5E1A5\}\{\\&\} \\vietlatexhl\{C5E1A5\}\{rõ\}/)
  assert.match(latex, /\\usepackage\{xcolor\}/)
  assert.match(latex, /\\providecommand\{\\vietlatexhl\}/)
  assert.ok(latex.indexOf('\\usepackage{xcolor}') < latex.indexOf('\\providecommand{\\vietlatexhl}'))
})

test('serializer handles page breaks and explicit alignment', () => {
  const { latex } = toLatex(doc([
    para([text('trái')], { textAlign: 'left' }),
    { type: 'pageBreak' },
    para([text('đều')], { textAlign: 'justify' }),
  ]), 'T')
  assert.match(latex, /\{\\raggedright\ntrái\\par\}/)
  assert.match(latex, /\\newpage/)
  assert.match(latex, /\nđều\n/)
})

test('plain documents do not pull in color packages', () => {
  const { latex } = toLatex(doc([para([text('bình thường')])]), 'T')
  assert.doesNotMatch(latex, /xcolor|vietlatexhl/)
})

test('validator accepts palette formatting and rejects arbitrary values', () => {
  assert.ok(isValidDocument(doc([para([text('a', [{ type: 'textStyle', attrs: { color: '#1565c0', fontSize: '14pt' } }, { type: 'highlight', attrs: { color: null } }, { type: 'superscript' }])], { textAlign: 'justify' }), { type: 'pageBreak' }])))
  for (const mark of [
    { type: 'textStyle', attrs: { color: 'red}\\input{x' } },
    { type: 'textStyle', attrs: { fontSize: '13px' } },
    { type: 'highlight', attrs: { color: 'rgb(1,2,3)' } },
  ]) assert.equal(isValidDocument(doc([para([text('a', [mark])])])), false, JSON.stringify(mark))
  assert.equal(isValidDocument(doc([para([text('a')], { textAlign: 'diagonal' })])), false)
})

test('workspace recovery keeps valid text, tasks and assets around damaged entries', () => {
  const task = createTask('Tài liệu còn cứu được', doc([
    para([text('Đoạn văn tốt'), { type: 'citation', attrs: { key: 'khóa không hợp lệ!' } }]),
    { type: 'unrecognizedNode', content: [] },
    para([text('Đoạn cuối vẫn còn')]),
  ]))
  task.sourceDraft = '\\documentclass{article}'
  task.sourceEdited = true
  task.sourceTrusted = false
  task.assets = [
    { filename: 'notes.txt', data: bytesToBase64(new TextEncoder().encode('ghi chú còn tốt')) },
    { filename: '../private.tex', data: bytesToBase64(new TextEncoder().encode('không hợp lệ')) },
    { filename: 'refs.bib', data: bytesToBase64(new TextEncoder().encode('@book{ok}')) },
  ]
  const project = createProject('Dự án còn cứu được', task)
  const restored = sanitizeWorkspace({ projects: [project], activeProjectId: project.id })
  assert.ok(restored, 'one damaged node or asset must not discard the workspace')
  const recovered = restored.projects[0].tasks[0]
  assert.equal(recovered.title, 'Tài liệu còn cứu được')
  assert.equal(recovered.sourceDraft, '\\documentclass{article}')
  assert.equal(recovered.sourceEdited, true)
  assert.equal(recovered.sourceTrusted, false)
  assert.match(JSON.stringify(recovered.document), /Đoạn văn tốt/)
  assert.match(JSON.stringify(recovered.document), /Đoạn cuối vẫn còn/)
  assert.doesNotMatch(JSON.stringify(recovered.document), /unrecognizedNode|khóa không hợp lệ/)
  assert.deepEqual(recovered.assets.map(asset => asset.filename), ['notes.txt', 'refs.bib'])
})

test('a wholly damaged document keeps its task metadata with a safe editable starter', () => {
  const task = createTask('Nguồn còn giữ')
  task.document = { type: 'doc', content: [{ type: 'unsupportedBlock', content: [] }] }
  task.sourceDraft = '\\input{chapters/main.tex}'
  const project = createProject('Dự án', task)
  const restored = sanitizeWorkspace({ projects: [project], activeProjectId: project.id })
  assert.equal(restored.projects[0].tasks[0].title, 'Nguồn còn giữ')
  assert.equal(restored.projects[0].tasks[0].sourceDraft, '\\input{chapters/main.tex}')
  assert.ok(isValidDocument(restored.projects[0].tasks[0].document))
  assert.match(JSON.stringify(restored.projects[0].tasks[0].document), /paragraph/)
})

test('pasted CSS is normalized to serializable values', () => {
  assert.equal(normalizeColor('rgb(198, 40, 40)'), '#c62828')
  assert.equal(normalizeColor('#ABC'), '#aabbcc')
  assert.equal(normalizeColor('rgba(0, 0, 0, 0)'), null)
  assert.equal(normalizeColor('var(--x)'), null)
  assert.equal(normalizeFontSize('16px'), '12pt')
  assert.equal(normalizeFontSize('100pt'), '72pt')
  assert.equal(normalizeFontSize('1.2em'), null)
})

test('Word export and import keep sub/superscript, highlight and page breaks', async () => {
  const ast = toWordAst(doc([
    para([text('x'), text('2', [{ type: 'superscript' }]), text('i', [{ type: 'subscript' }]), text('sáng', [{ type: 'highlight', attrs: { color: '#fff59d' } }])]),
    { type: 'pageBreak' },
  ]), 'T')
  const inlines = ast.blocks[0].c
  assert.deepEqual(inlines.map(item => item.t), ['Str', 'Superscript', 'Subscript', 'Span'])
  assert.deepEqual(inlines[3].c[0], ['', ['mark'], []])
  assert.deepEqual(ast.blocks[1], { t: 'RawBlock', c: ['openxml', WORD_PAGE_BREAK] })

  const { document } = await importWordAst({ blocks: [{ t: 'Para', c: inlines }] })
  const marks = document.content[0].content.map(node => node.marks?.map(mark => mark.type).join(',') || '')
  assert.deepEqual(marks, ['', 'superscript', 'subscript', 'highlight'])
})

test('Word/LaTeX import keeps figure captions, drops empty text and shortens long footnotes', async () => {
  const attr = ['', [], []]
  const { document, warnings } = await importWordAst({ blocks: [
    { t: 'Figure', c: [attr, [null, [{ t: 'Plain', c: [{ t: 'Str', c: 'Hình' }, { t: 'Space' }, { t: 'Str', c: '1.' }] }]], [{ t: 'Para', c: [{ t: 'Str', c: 'Nội' }] }]] },
    { t: 'Para', c: [{ t: 'Str', c: 'a' }, { t: 'Code', c: [attr, ''] }, { t: 'Str', c: '' }, { t: 'Note', c: [{ t: 'Para', c: [{ t: 'Str', c: 'x'.repeat(6000) }] }] }] },
  ] })
  assert.deepEqual(document.content.slice(0, 2).map(node => node.content[0].text), ['Nội', 'Hình'])
  assert.equal(document.content[1].content.map(node => node.text).join(''), 'Hình 1.')
  assert.deepEqual(document.content[2].content.map(node => node.type), ['text', 'footnote'])
  assert.ok(document.content[2].content.every(node => node.type !== 'text' || node.text))
  assert.equal(document.content[2].content[1].attrs.text.length, 5000)
  assert.ok(warnings.some(warning => warning.includes('5000')))
  assert.equal(isValidDocument(document), true)
})

test('Word import preserves links, code and math in plain-text footnotes and table captions', async () => {
  const attr = ['hidden-id', ['hidden-class'], [['hidden-key', 'hidden-value']]]
  const content = [
    { t: 'Str', c: 'See' }, { t: 'Space' },
    { t: 'Link', c: [attr, [{ t: 'Strong', c: [{ t: 'Str', c: 'linked study' }] }], ['https://example.test', 'hidden title']] },
    { t: 'Space' }, { t: 'Code', c: [attr, 'x_1'] }, { t: 'Space' },
    { t: 'Math', c: [{ t: 'InlineMath' }, 'y^2'] },
  ]
  const { document } = await importWordAst({ blocks: [
    { t: 'Para', c: [{ t: 'Note', c: [{ t: 'Para', c: content }] }] },
    { t: 'Table', c: [attr, [null, [{ t: 'Plain', c: content }]], [[{ t: 'AlignDefault' }, { t: 'ColWidthDefault' }]], [attr, []], [[attr, 0, [], [[attr, [[attr, { t: 'AlignDefault' }, 1, 1, [{ t: 'Plain', c: [{ t: 'Str', c: 'Cell' }] }]]]]]]], [attr, []]] },
  ] })
  assert.equal(document.content[0].content[0].attrs.text, 'See linked study x_1 $y^2$')
  assert.equal(document.content[1].attrs.caption, 'See linked study x_1 $y^2$')
  assert.doesNotMatch(document.content[0].content[0].attrs.text + document.content[1].attrs.caption, /hidden-/)
  const exported = toWordAst(document, 'T')
  for (const items of [exported.blocks[0].c[0].c[0].c, exported.blocks[1].c[1][1][0].c]) assert.deepEqual(items.at(-1), { t: 'Math', c: [{ t: 'InlineMath' }, 'y^2'] })
})

test('LaTeX source import finds extensionless images and preserves exact paths with colliding basenames', async () => {
  const png = bytesToBase64(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]))
  const nestedPng = bytesToBase64(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 5, 6, 7, 8]))
  const ast = { meta: { title: { t: 'MetaInlines', c: [{ t: 'Link', c: [['', [], []], [{ t: 'Str', c: 'Linked paper' }], ['https://example.test', '']] }] } }, blocks: ['figures/plot', 'plot.png', 'figures/plot.png'].map(path => ({ t: 'Para', c: [{ t: 'Image', c: [['', [], []], [{ t: 'Str', c: 'Plot' }], [path, '']] }] })) }
  const saved = Object.fromEntries(['window', 'document', 'createImageBitmap', 'FileReader'].map(name => [name, globalThis[name]]))
  Object.assign(globalThis, {
    window: { desktopAPI: { parseLatexSource: async () => ({ ast: structuredClone(ast) }) } },
    createImageBitmap: async blob => ({ width: 4, height: 4, bytes: await blob.arrayBuffer(), close() {} }),
    document: { createElement: () => {
      let bitmap
      return { getContext: () => ({ clearRect() {}, fillRect() {}, drawImage: image => { bitmap = image } }), toBlob: (done, type) => done(new Blob([bitmap.bytes], { type })) }
    } },
    FileReader: class { readAsDataURL(blob) { blob.arrayBuffer().then(buffer => { this.result = `data:${blob.type};base64,${Buffer.from(buffer).toString('base64')}`; this.onload() }) } },
  })
  try {
    const result = await readLatexSource('\\documentclass{article}', [], [{ filename: 'plot.png', data: png }, { filename: 'figures/plot.png', data: nestedPng }])
    assert.equal(result.title, 'Linked paper')
    assert.equal(result.document.content[0].type, 'imageBlock')
    assert.deepEqual(result.document.content.map(node => node.attrs.src), [nestedPng, png, nestedPng].map(data => `data:image/png;base64,${data}`))
    const figure = toWordAst(doc([{ ...result.document.content[0], attrs: { ...result.document.content[0].attrs, caption: 'Chú thích nhập lại' } }]), 'Figure')
    const imported = await importWordAst(figure)
    assert.equal(imported.document.content.length, 1)
    assert.equal(imported.document.content[0].attrs.caption, 'Chú thích nhập lại')
  } finally {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete globalThis[name]
      else globalThis[name] = value
    }
  }
})

test('dark-theme neutral foregrounds print as automatic text while authored colors survive', () => {
  for (const color of ['#ffffff', '#FFFFFF', '#f2f2f2', '#e0e0e0', 'rgb(242, 242, 242)', '#fff']) {
    assert.equal(normalizeTextColor(color), null)
  }
  for (const [color, expected] of [['#000000', '#000000'], ['#595959', '#595959'], ['#c62828', '#c62828'], ['#f9a825', '#f9a825'], ['#f8bbd0', '#f8bbd0']]) {
    assert.equal(normalizeTextColor(color), expected)
  }
  const legacy = doc([para([
    text('trắng', [{ type: 'textStyle', attrs: { color: '#ffffff', fontSize: '14pt' } }, { type: 'bold' }]),
    text('gần trắng', [{ type: 'textStyle', attrs: { color: '#f2f2f2' } }]),
    text('đỏ', [{ type: 'textStyle', attrs: { color: '#c62828' } }]),
    text('tô sáng', [{ type: 'highlight', attrs: { color: '#fff59d' } }]),
  ])])
  const before = JSON.stringify(legacy)
  const repaired = normalizeDocumentTextColors(legacy)
  assert.equal(JSON.stringify(legacy), before, 'migration must not mutate the saved input')
  assert.equal(repaired.content[0].content[0].marks[0].attrs.color, null)
  assert.equal(repaired.content[0].content[0].marks[0].attrs.fontSize, '14pt')
  assert.equal(repaired.content[0].content[0].marks[1].type, 'bold')
  assert.equal(repaired.content[0].content[1].marks, undefined)
  assert.equal(repaired.content[0].content[2].marks[0].attrs.color, '#c62828')
  assert.equal(repaired.content[0].content[3].marks[0].attrs.color, '#fff59d')
  assert.equal(normalizeDocumentTextColors(repaired), repaired, 'migration is idempotent')
  const { latex } = toLatex(legacy, 'T')
  assert.doesNotMatch(latex, /\\textcolor\[HTML\]\{(?:FFFFFF|F2F2F2)\}/)
  assert.match(latex, /\\textcolor\[HTML\]\{C62828\}\{đỏ\}/)
  assert.match(latex, /\\fontsize\{14pt\}/)
  assert.match(latex, /\\textbf\{\{\\fontsize\{14pt\}/)
  const task = createTask('Existing task')
  task.document = legacy
  const project = createProject('Existing project', task)
  const workspace = sanitizeWorkspace({ projects: [project], activeProjectId: project.id })
  assert.deepEqual(workspace.projects[0].tasks[0].document, repaired)
})

test('link box accepts bare domains and email addresses', () => {
  assert.equal(normalizeLinkInput('https://example.com/a?b=1'), 'https://example.com/a?b=1')
  assert.equal(normalizeLinkInput('  HTTP://localhost:5176  '), 'HTTP://localhost:5176')
  assert.equal(normalizeLinkInput('mailto:ban@example.com'), 'mailto:ban@example.com')
  assert.equal(normalizeLinkInput('example.com'), 'https://example.com')
  assert.equal(normalizeLinkInput('www.uit.edu.vn/tuyen-sinh#muc-1'), 'https://www.uit.edu.vn/tuyen-sinh#muc-1')
  assert.equal(normalizeLinkInput('tiếng-việt.vn'), 'https://tiếng-việt.vn')
  assert.equal(normalizeLinkInput('ban@example.com'), 'mailto:ban@example.com')
  for (const value of ['', '   ', 'https://', 'mailto:', 'javascript:alert(1)', 'file:///etc/passwd', 'not a url', 'example', 'a b.com', '1.2']) {
    assert.equal(normalizeLinkInput(value), '', value)
  }
})
