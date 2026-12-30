import assert from 'node:assert/strict'
import test from 'node:test'
import { builtInDocumentTemplates, createLatexSerializer, toLatex } from '../../../src/services/latex/DocumentSerializer.js'
import { rememberFiles } from '../../../src/services/workspace/StoredFiles.js'

const text = (value, marks) => ({ type: 'text', text: value, ...(marks ? { marks } : {}) })
const paragraph = (...content) => ({ type: 'paragraph', content: content.map(value => typeof value === 'string' ? text(value) : value) })
const heading = (value, level = 1) => ({ type: 'heading', attrs: { level }, content: [text(value)] })
const document = content => ({ type: 'doc', content })
const citation = (key, mode = 'parenthetical') => ({ type: 'citation', attrs: { key, mode } })
const picture = (src, caption = '') => ({ type: 'imageBlock', attrs: { src, caption, label: 'fig:test' } })
const png = picture('data:image/png;base64,iVBORw==', 'A_B & $x^2$')
const jpeg = picture('data:image/jpeg;base64,/9j/', 'Other picture')
const table = {
  type: 'table', attrs: { tableStyle: 'striped', caption: 'Table 2. Values', label: 'tab:values', note: 'Nguồn: $x^2$ & 95%' },
  content: [
    { type: 'tableRow', content: ['Name', 'Value'].map(value => ({ type: 'tableHeader', content: [paragraph(value)] })) },
    { type: 'tableRow', content: [{ type: 'tableCell', content: [paragraph('Image'), jpeg] }, { type: 'tableCell', content: [paragraph({ type: 'inlineMath', attrs: { latex: 'x_1' } })] }] },
  ],
}
const bibliography = '@article{alpha,title={A long satellite observation study},author={Nguyen, An},year={2024},doi={10.1234/alpha}}\n'
  + '@article{beta,title={Another extended research study},author={Smith, Bob},year={2025},doi={10.1234/beta}}'
const settings = { bibliography, automaticHeadings: true, numberedEquations: true }

// Compare every public result, including the source nodes, images, anchors and
// sparse line map: matching PDF source alone would miss recovery/navigation bugs.
function check(serialize, doc, title = 'Draft', template, options = settings) {
  const expected = toLatex(doc, title, template, options)
  assert.deepEqual(serialize(doc, title, template, options), expected)
  return expected
}

test('incremental output matches every built-in template before and after a shared-block edit', () => {
  const rich = [
    heading('1 Introduction'), paragraph('Text ', text('A_B', [{ type: 'bold' }, { type: 'strike' }]), ' ', citation('alpha')),
    { type: 'blockMath', attrs: { latex: 'x^2 = 1', label: 'eq:one' } }, png, table,
    { type: 'orderedList', attrs: { start: 3 }, content: [{ type: 'listItem', content: [paragraph('First'), { type: 'bulletList', content: [{ type: 'listItem', content: [paragraph('Nested')] }] }] }] },
    paragraph({ type: 'crossReference', attrs: { target: 'eq:one' } }, { type: 'footnote', attrs: { text: 'Note $x^2$' } }),
    { type: 'codeBlock', content: [text('"code"\nA_B')] }, { type: 'pageBreak' }, paragraph('End.'),
  ]
  for (const template of builtInDocumentTemplates) {
    const serialize = createLatexSerializer()
    for (const blocks of [template.starterDocument.content, rich]) {
      const original = document(blocks)
      const pristine = structuredClone(original)
      check(serialize, original, template.name, template.source)
      check(serialize, original, template.name, template.source)
      const edited = document([...blocks.slice(0, 1), paragraph('One changed paragraph.'), ...blocks.slice(2)])
      check(serialize, edited, template.name, template.source)
      check(serialize, original, template.name, template.source)
      assert.deepEqual(original, pristine, 'serialization must not mutate the editor snapshot')
    }
  }
})

test('inserting, deleting, reordering and duplicating cached images and tables keeps numbering and anchors exact', () => {
  const serialize = createLatexSerializer()
  const tail = paragraph('Unchanged tail.')
  for (const content of [
    [png, table, jpeg, tail], [jpeg, png, table, jpeg, tail], [table, jpeg, tail],
    [table, table, png, png, tail], [tail, png, table], [tail], [png, table, jpeg, tail],
    [{ ...png, attrs: { ...png.attrs, caption: 'Changed caption', label: 'fig:changed' } }, table, jpeg, tail],
    [png, { ...table, attrs: { ...table.attrs, caption: 'Table 7. Revised', label: 'tab:changed', tableStyle: 'grid' } }, tail],
  ]) check(serialize, document(content))

  const hash = 'e'.repeat(64)
  const stored = picture(`picture:${hash}`, 'Stored file')
  const storedDoc = document([stored, tail])
  rememberFiles([[hash, 8, 'image/png', 40, 30]])
  check(serialize, storedDoc)
  rememberFiles([[hash, 3, 'image/jpeg', 60, 50]])
  check(serialize, storedDoc)
  rememberFiles([[hash, 8, 'image/png', 40, 30]])
  check(serialize, storedDoc)
})

test('plain blocks keep whitespace and line positions, and custom/raw frames stay on the general path', () => {
  const serialize = createLatexSerializer()
  const sources = [undefined, ...builtInDocumentTemplates.map(item => item.source),
    String.raw`\documentclass{article}\begin{document}{{content}}{{content}}\end{document}`,
    String.raw`\documentclass{report}\hypersetup{note={{content}}}\begin{document}{{title}}{{content}}\end{document}`]
  const blocks = [paragraph('   leading '), paragraph('Greek α and ℝ'), paragraph('tail   ')]
  const tail = paragraph('   final paragraph \t\r\n\n\n')
  for (const source of sources) for (const content of [blocks, [paragraph('new'), ...blocks],
    [tail], [paragraph('keep this gap   '), tail], [tail, paragraph('next')], [tail, paragraph('   ')],
    [paragraph(''), ...blocks], [paragraph('one\n\n\nline'), ...blocks],
    [paragraph('\t text\r\nnext'), paragraph('last')], []]) {
    check(serialize, document(content), 'Title α', source, { abstractEnabled: true, abstract: 'Abstract ℝ' })
    check(serialize, document(content), 'Title', source, {})
  }
})

test('draft anchors include images hidden by a generated bibliography and reset after deletion', () => {
  const serialize = createLatexSerializer()
  const blocks = [paragraph('See ', citation('alpha')), heading('References')]
  const options = { bibliography, citationStyle: 'numeric' }
  for (const suffix of [[png], [], [png]]) {
    const result = check(serialize, document([...blocks, ...suffix]), 'Draft', undefined, options)
    assert.equal(result.images.length, 0)
    assert.equal(result.imageAnchors.length, suffix.length)
  }
})

test('editing another block does not reread unchanged prose text', () => {
  let reads = 0
  const leaf = { type: 'text', get text() { reads++; return 'Unchanged middle paragraph.' } }
  const kept = paragraph(leaf), serialize = createLatexSerializer()
  const before = document([paragraph('First'), kept, paragraph('Last')])
  serialize(before, 'Cache')
  reads = 0
  const after = document([before.content[0], kept, paragraph('Changed last')])
  const actual = serialize(after, 'Cache')
  assert.equal(reads, 0, 'reuse unchanged blocks without traversing their prose')
  assert.deepEqual(actual, toLatex(after, 'Cache'))
})

test('two-column display fitting respects nested spacing, explicit tags and multiline math', () => {
  const serialize = createLatexSerializer()
  const template = builtInDocumentTemplates.find(item => item.id === 'ieee-journal').source
  const formula = latex => ({ type: 'blockMath', attrs: { latex } })
  const nested = formula('x=\\left(a,\\quad b\\right),\\qquad y=z\\tag{5}')
  const aligned = formula('\\begin{aligned}a&=b\\\\c&=d\\end{aligned}')
  const plain = formula('g=f(a,\\quad b),\\qquad h=\\left.k\\right|_0')
  const open = formula('g=f(a,\\quad b)')
  const halfOpen = formula('u=\\left[0,\\quad 1\\right),\\qquad v\\leftarrow w')
  const result = check(serialize, document([nested, aligned, plain, open, halfOpen]), 'Math', template)
  assert.ok(result.latex.includes('{g=f(a,\\quad b),}{\\qquad}{ h=\\left.k\\right|_0}'), 'parentheses are never split')
  assert.ok(result.latex.includes('{g=f(a,\\quad b)}{}{}'))
  assert.ok(result.latex.includes('{u=\\left[0,\\quad 1\\right),}{\\qquad}{ v\\leftarrow w}'))
  assert.ok(result.latex.includes('\\vietlatexfitmath{(5)}{x=\\left(a,\\quad b\\right),}{\\qquad}{ y=z}\\tag{5}'))
  assert.ok(result.latex.includes('\n' + aligned.attrs.latex + '\n'))
  check(serialize, document([aligned, nested]), 'Math', template, { numberedEquations: false })
})

test('raw TeX document controls and bibliography-math neighbors remain equivalent', () => {
  const serialize = createLatexSerializer()
  for (const latex of [String.raw`\end{document}`, String.raw`\hypersetup{colorlinks=true}`,
    String.raw`\providecommand{\vietlatexstrike}[1]{#1}`, String.raw`\HYPERSETUP{colorlinks=true}`,
    String.raw`\nolinkurl123{x} + \label{α}`]) {
    const math = { type: 'blockMath', attrs: { latex } }
    const blocks = [paragraph(citation('alpha')), math, paragraph('Tail')]
    check(serialize, document(blocks))
    check(serialize, document([blocks[0], math, paragraph('Edited tail')]))
  }
  const math = { type: 'blockMath', attrs: { latex: String.raw`Nguyen, An (2024). \textit{A long satellite observation study}. https://doi.org/10.1234/alpha` } }
  for (const colour of ['#123456', '#abcdef']) {
    const neighbor = paragraph(text('Reference neighbor', [{ type: 'textStyle', attrs: { color: colour } }]))
    check(serialize, document([heading('References'), math, neighbor]))
    check(serialize, document([heading('Discussion'), math, neighbor]))
  }
})

test('citation order, bibliography edits and manual-reference boundaries invalidate dependent blocks', () => {
  const serialize = createLatexSerializer()
  const cited = paragraph('Study ', citation('alpha', 'narrative'), ' and ', citation('beta'))
  const references = heading('References')
  const alpha = paragraph('Nguyen, An (2024). A long satellite observation study. https://doi.org/10.1234/alpha')
  const beta = paragraph('Smith, Bob (2025). Another extended research study. https://doi.org/10.1234/beta')
  const blocks = [cited, references, alpha, beta]
  for (const style of ['numeric', 'apa', 'authoryear', 'ieee']) {
    const options = { ...settings, citationStyle: style }
    check(serialize, document([paragraph(citation('alpha,beta')), references, alpha, beta]), 'Grouped citations', undefined, options)
    for (const content of [blocks, [paragraph(citation('beta')), ...blocks], [cited, references, beta, alpha],
      [cited, heading('Discussion'), alpha, beta], [cited, references, alpha, paragraph('Unmatched reference')], blocks]) {
      check(serialize, document(content), 'Citations', undefined, options)
    }
    check(serialize, document(blocks), 'Citations', undefined, { ...options, bibliography: bibliography.replace('Nguyen, An', 'Tran, Chi') })
    check(serialize, document(blocks), 'Citations', undefined, { ...options, bibliography: '' })
  }
})

test('contextual math, quotes, NBSP, split headings and private markers keep source blocks and line maps exact', () => {
  const serialize = createLatexSerializer()
  const split = paragraph('3. Data', { type: 'hardBreak' }, '3.1 Satellites', { type: 'hardBreak' }, 'Body.')
  const quoted = paragraph(text('A "', [{ type: 'bold' }]), text('quoted" word'), ' and ', text('"code"', [{ type: 'code' }]))
  const spaced = paragraph('many\u00a0words\u00a0from\u00a0paste', { type: 'inlineMath', attrs: { latex: 'x^2' } }, ' 5\u00a0kg')
  const referenceMath = paragraph('Nguyen, An (2024). ', { type: 'inlineMath', attrs: { latex: String.raw`\textit{A long satellite observation study}` } }, '. https://doi.org/10.1234/alpha')
  const tail = paragraph('Tail')
  const blocks = [split, quoted, spaced, heading('References'), referenceMath, tail]
  check(serialize, document(blocks))
  check(serialize, document([split, quoted, spaced, heading('Discussion'), referenceMath, tail]))
  check(serialize, document([paragraph('Inserted'), ...blocks]))
  const marked = check(serialize, document([paragraph(`Private ${String.fromCodePoint(0xF0001)}`), ...blocks]))
  assert.equal(marked.blockLines, null)
  check(serialize, document(blocks))
})

test('title, settings and template changes stay fresh, including mutable settings objects', () => {
  const serialize = createLatexSerializer()
  const doc = document([heading('Introduction'), paragraph('Body ', citation('alpha')), png, table])
  const options = { ...settings }
  const changes = [
    { author: 'Author A', date: '2026' }, { paper: 'letterpaper', fontSize: 12, margin: 40, lineSpacing: 1.8 },
    { numberedEquations: false, automaticHeadings: false }, { abstractEnabled: true, abstract: 'A_B "summary"\n\nSecond paragraph.', tableOfContents: true },
    { bibliography: '', citationStyle: 'apa' }, { bibliography, citationStyle: 'numeric' },
  ]
  for (const change of changes) {
    Object.assign(options, change)
    for (const template of [undefined, ...builtInDocumentTemplates.map(item => item.source)]) {
      check(serialize, doc, 'Title A', template, options)
      check(serialize, doc, 'Title B & 50%', template, options)
    }
  }
})

test('independent editors and switching back to earlier documents do not share stale context', () => {
  const first = createLatexSerializer(), second = createLatexSerializer()
  const shared = paragraph(citation('alpha'), ' shared paragraph')
  const a = document([shared, png]), b = document([paragraph(citation('beta')), table, shared])
  for (const doc of [a, b, a, document([shared]), b]) {
    check(first, doc, 'First', undefined, { ...settings, citationStyle: 'apa' })
    check(second, doc, 'Second', builtInDocumentTemplates[0].source, { ...settings, citationStyle: 'numeric' })
  }
  const mutable = structuredClone(a)
  const before = toLatex(mutable, 'Mutable')
  mutable.content[0].content.push(text(' changed in place'))
  mutable.content.push(jpeg)
  const after = toLatex(mutable, 'Mutable')
  assert.notEqual(after.latex, before.latex)
  assert.deepEqual(after, toLatex(structuredClone(mutable), 'Mutable'))
})

test('a deterministic sequence of shared-block edits always matches uncached serialization', () => {
  const serialize = createLatexSerializer()
  let seed = 42, blocks = Array.from({ length: 32 }, (_, index) => paragraph(`Paragraph ${index}`))
  const random = limit => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % limit }
  const additions = [png, jpeg, table, heading('References'), paragraph(citation('alpha')), heading('Discussion')]
  for (let step = 0; step < 150; step += 1) {
    const next = [...blocks], at = random(next.length)
    switch (step % 5) {
      case 0: next[at] = paragraph(`Changed ${step}`); break
      case 1: next.splice(at, 0, additions[random(additions.length)]); break
      case 2: if (next.length > 1) next.splice(at, 1); break
      case 3: next.splice(random(next.length), 0, next.splice(at, 1)[0]); break
      case 4: next.splice(at, 0, next[at]); break
    }
    blocks = next
    check(serialize, document(blocks), 'Edits')
  }
})
