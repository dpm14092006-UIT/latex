// Tables in IEEE papers, checked on the compiled page: nothing is lost,
// repeated, out of order or outside its column, and tables stay with their text.
import assert from 'node:assert/strict'
import test, { after } from 'node:test'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { builtInDocumentTemplates, toLatex } from '../../src/services/latex/DocumentSerializer.js'
import { startBackendForTests } from '../support/backend-test-client.mjs'

const backend = await startBackendForTests()
after(() => backend.close())
const template = id => builtInDocumentTemplates.find(item => item.id === id).source
const text = value => ({ type: 'text', text: value })
const paragraph = (...content) => ({ type: 'paragraph', content: content.map(item => typeof item === 'string' ? text(item) : item) })
const table = rows => ({ type: 'table', content: rows.map((row, index) => ({ type: 'tableRow', content: row.map(value => ({ type: index ? 'tableCell' : 'tableHeader', content: [paragraph(value)] })) })) })
const numbers = (columns, rows) => table([Array.from({ length: columns }, (_, index) => `Header${index}`), ...Array.from({ length: rows }, () => Array(columns).fill('0.0322'))])
const prose = 'evidence from regional agriculture demonstrates the consequences of measuring these conditions '

async function compile(content, id = 'ieee-conference', settings = {}) {
  const { latex } = toLatex({ type: 'doc', content }, 'Two columns', template(id), settings)
  const response = await backend.request('/api/compile', { method: 'POST', body: JSON.stringify({ latex, fresh: true, images: [], assets: settings.bibliography ? [{ filename: 'references.bib', data: Buffer.from(settings.bibliography).toString('base64') }] : [] }) })
  const loading = getDocument({ data: new Uint8Array(await response.arrayBuffer()), useSystemFonts: true })
  try {
    const pdf = await loading.promise
    const words = []
    for (let page = 1; page <= pdf.numPages; page += 1) {
      for (const { str, transform, width } of (await (await pdf.getPage(page)).getTextContent()).items) if (str.trim()) words.push({ page, text: str, x: transform[4], y: transform[5], width })
    }
    return { latex, words, pages: pdf.numPages, layout: response.headers.get('X-Vietlatex-Layout') || '' }
  } finally { await loading.destroy() }
}

test('tables with long cells wrap into one IEEE column at 8 pt or more', async () => {
  const { latex, words, layout } = await compile([
    paragraph(prose.repeat(6)),
    paragraph('Table 1. Composition'),
    table([['Component', 'National', 'Regional'], ['Dependent variable', 'National GDP growth (YoY)', 'National GDP growth (YoY)'], ['Common evaluation period', '2023Q2–2026Q3', '2023Q2–2026Q3']]),
    paragraph('Table 2. Products'),
    table([['Indicator', 'Data product', 'Spatial resolution', 'Temporal resolution'], ['NTL', 'VIIRS VNP46A2 / VJ146A2 V2', '500 m', 'Daily'], ['EVI', 'MODIS MOD09GA / MYD09GA V6.1', '500 m', 'Daily']]),
    paragraph(prose.repeat(20)),
  ])
  assert.doesNotMatch(latex, /vietlatexwidetable|table\*|\\scriptsize/)
  assert.doesNotMatch(layout, /table:h/)
  for (const { text: value, x, width } of words.filter(item => item.text !== 'Two columns')) assert.ok(x > 45 && x + width < 567 && !(x < 299 && x + width > 303), `“${value}” leaves its column`)
})

test('wrapped IEEE columns leave room for signed math intervals and bold totals', async () => {
  const interval = { type: 'inlineMath', attrs: { latex: '-1.23\\ [-12.45,\\ 2.67]' } }
  const total = { ...text('100.00'), marks: [{ type: 'bold' }] }
  const { layout, words } = await compile([
    table([['Group definition', 'First interval (%)', 'Second interval (%)'],
      ['Fixed number of included variables', interval, interval]]),
    table([['Group definition', '2023 (%)', '2024Q1-2026Q2 (%)'],
      ['Atmospheric and environmental monitoring indicators', '14.10', '16.50'], ['Total', total, total]]),
  ])
  assert.doesNotMatch(layout, /table:h/)
  assert.match(words.map(item => item.text).join(' '), /Total.*100\.00.*100\.00/)
})

test('a wide table stays where it was typed, between full columns, with its caption and note', async () => {
  const { words } = await compile([
    paragraph(`FIRST ${prose.repeat(12)}`),
    paragraph('Reference ', { type: 'crossReference', attrs: { target: 'tab:table-1' } }, ' resolved.', { type: 'footnote', attrs: { text: 'FOOTED' } }),
    paragraph('Table 2. Composition'), numbers(9, 6), paragraph('Note. Rounded values.'),
    paragraph(`AFTER ${prose.repeat(40)}`),
  ], 'ieee-conference', { automaticHeadings: false })
  const place = value => words.find(item => item.text.includes(value))
  const caption = place('Composition'), head = place('Header0'), last = place('Header8'), note = place('Rounded'), next = place('AFTER')
  assert.match(words.map(item => item.text).join(' '), /Reference\s+2\s+resolved/)
  for (const item of [place('FIRST'), caption, head, note, next, place('FOOTED')]) assert.equal(item.page, 1, item.text)
  assert.ok(caption.y > head.y && caption.y - head.y < 30 && head.y > note.y && note.y > next.y, 'caption, table, note and text in order')
  assert.ok(head.x < 300 && last.x > 300, 'the table spans both columns')
  const above = words.filter(item => item.page === 1 && item.y > caption.y && /evidence|agriculture|measuring|conditions/.test(item.text))
  const [left, right] = [above.filter(item => item.x < 300), above.filter(item => item.x > 300)].map(column => Math.min(...column.map(item => item.y)))
  assert.ok(Math.abs(left - right) < 30, 'the text above fills both columns alike')
})

test('the appendix prints before the references, typed or generated from BibTeX', async () => {
  const heading = value => ({ type: 'heading', attrs: { level: 1 }, content: [text(value)] })
  const cite = { type: 'citation', attrs: { key: 'an2024' } }
  const start = [heading('Introduction'), paragraph('OPENING ', cite)], appendix = [heading('Appendix'), paragraph('SURVEYED')]
  const bibliography = '@article{an2024, author={An, Binh}, title={PRINTEDTITLE}, journal={Journal}, year={2024}}'
  const papers = [
    [[...start.slice(0, 1), paragraph('OPENING'), ...appendix, heading('References'), paragraph('[1] PRINTEDTITLE')], {}],
    [[...start, ...appendix], { bibliography }],
  ]
  await Promise.all(papers.flatMap(([content, settings]) => ['ieee-conference', 'research-article'].map(async id => {
    const { words } = await compile(content, id, settings)
    const at = value => words.findIndex(item => item.text.toLowerCase().includes(value))
    const order = ['opening', 'surveyed', 'printedtitle'].map(at)
    assert.ok(order[0] >= 0 && order[0] < order[1] && order[1] < order[2], `${id}: ${order}`)
  })))
})

// Papers with tables, formulas, headings, footnotes and page breaks at random
// places. Each piece carries a mark that must print once.
function randomPaper(seed) {
  let state = seed * 7919
  const random = limit => { state = (state * 1103515245 + 12345) % 2147483648; return Math.floor(state / 2147483648 * limit) }
  const content = [], marks = []
  let count = 0, tables = 0
  const mark = kind => { const value = `${kind}${String(++count).padStart(3, '0')}`; marks.push(value); return value }
  for (let index = 0; index < 32; index += 1) {
    const kind = random(12)
    if (kind < 6 || index < 2) {
      const value = mark('QM')
      content.push(paragraph(`${value} ${prose.repeat(1 + random(10))}`, ...(random(8) ? [] : [{ type: 'footnote', attrs: { text: 'Foot' } }])))
    } else if (kind === 6) content.push({ type: 'heading', attrs: { level: 2 + random(2) }, content: [text(`${mark('QM')} heading`)] })
    else if (kind === 7) content.push(random(4) ? { type: 'blockMath', attrs: { latex: 'a=\\frac{b}{c}' } } : { type: 'pageBreak' })
    else {
      const wide = kind > 9
      content.push(paragraph(`Table ${++tables}. ${mark(wide ? 'QW' : 'QN')}`), numbers(wide ? 9 : 3, 2 + random(wide ? 14 : 7)))
      if (!random(3)) content.push(paragraph(`Note. ${mark('QO')} values`))
    }
  }
  return { content, marks }
}

test('random papers keep every table and paragraph once, in order and inside the page', async () => {
  // Seeds 18, 132 and 138 each once lost or repeated text around a full column of tables.
  const checkPaper = async seed => {
    const { content, marks } = randomPaper(seed)
    const { words, layout } = await compile(content, seed % 2 ? 'ieee-conference' : 'ieee-journal', { automaticHeadings: true })
    const label = `paper ${seed}`
    const printed = new Map()
    for (const word of words) for (const [value] of word.text.matchAll(/Q[MNWO]\d{3}/g)) printed.set(value, [...(printed.get(value) || []), word])
    for (const value of marks) assert.equal(printed.get(value)?.length, 1, `${label}: ${value} prints ${printed.get(value)?.length || 0} times`)
    assert.doesNotMatch(layout, /table:h/, label)
    for (const { text: value, x, y, width } of words) assert.ok(x > 45 && x + width < 567 && y > 40, `${label}: “${value}” leaves the page`)
    const at = value => printed.get(value)[0]
    const spans = marks.filter(value => value.startsWith('QW')).map(at)
    // Reading order: page, band between wide tables, column, height.
    const order = value => { const { page, x, y } = at(value); return [page, spans.filter(item => item.page === page && item.y > y).length, Number(x > 300), -y] }
    const before = (a, b) => { const [p, q] = [order(a), order(b)]; const index = p.findIndex((value, part) => value !== q[part]); return index >= 0 && p[index] < q[index] }
    const paragraphs = marks.filter(value => value.startsWith('QM')), captions = marks.filter(value => /^Q[NW]/.test(value))
    for (let index = 1; index < paragraphs.length; index += 1) assert.ok(before(paragraphs[index - 1], paragraphs[index]), `${label}: ${paragraphs[index]} comes too early`)
    for (let index = 1; index < captions.length; index += 1) assert.ok(at(captions[index - 1]).page <= at(captions[index]).page, `${label}: ${captions[index]} overtakes ${captions[index - 1]}`)
    for (const value of marks.filter(item => item.startsWith('QO'))) {
      const owner = marks[marks.indexOf(value) - 1]
      assert.ok(at(owner).page === at(value).page && at(owner).y > at(value).y, `${label}: note ${value} leaves its table`)
    }
  }
  const seeds = [3, 7, 18, 21, 64, 105, 117, 132, 138]
  await Promise.all([0, 1, 2].map(async lane => { for (const seed of seeds.filter((_, index) => index % 3 === lane)) await checkPaper(seed) }))
})
