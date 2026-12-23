import test from 'node:test'
import assert from 'node:assert/strict'
import { Schema } from '@tiptap/pm/model'
import { importReferences } from '../../../src/services/citations/ReferenceImport.js'
import { parseBibtex } from '../../../src/services/citations/Bibliography.js'
import { reviewProject, planReplacement } from '../../../src/services/review/ProjectReview.js'
import { locateProse } from '../../../src/services/review/ProseSearch.js'
import { analyzeAbbreviations, abbreviationsToLatex } from '../../../src/services/review/AcronymCatalog.js'
import { createProjectReviewSnapshot } from '../../../src/services/review/ProjectReviewSnapshot.js'
import { createProject, createTask } from '../../../src/services/workspace/WorkspaceData.js'

test('CSL JSON accepts Zotero records offline and deduplicates DOI', async () => {
  const entry = { type:'article-journal', title:'Đại số', author:[{family:'Trần',given:'An'}], issued:{'date-parts':[[2024]]}, DOI:'10.1234/example','container-title':'Tạp chí' }
  const result = await importReferences(JSON.stringify([entry,entry,{}]), '', null, () => assert.fail())
  assert.equal(result.added,1)
  assert.equal(result.errors.length,1)
  const [item] = parseBibtex(result.text)
  assert.equal(item.fields.year,'2024')
  assert.equal(item.fields.author,'Trần, An')
  assert.equal(item.fields.journal,'Tạp chí')
  await assert.rejects(importReferences('[{',''),/CSL JSON/)
})

test('literal replacements keep marks, skip code, math and custom sources',()=>{
  const text = {type:'text',text:'a.b aXb A.B',marks:[{type:'bold'}]}
  const doc = {type:'doc',content:[{type:'paragraph', content:[text,{...text,marks:[{type:'code'}]},{type:'inlineMath',attrs:{latex:'a.b'}}]}]}
  const p = createProject('p',createTask('a',doc))
  p.tasks.push({...createTask('b',doc),sourceEdited:true})
  const plan = planReplacement(p,'a.b','$&')
  assert.equal(plan.count,2)
  const content = plan.project.tasks[0].document.content[0].content
  assert.deepEqual(content[0],{...text,text:'$& aXb $&'})
  assert.equal(content[1].text,text.text)
  assert.equal(plan.project.tasks[1],p.tasks[1])
  assert.equal(planReplacement(p,'a.b','x',true).count,1)
})

test('replacement filters prose by body, heading and table, including regex previews',()=>{
  const document = {type:'doc',content:[
    {type:'heading',attrs:{level:1},content:[{type:'text',text:'needle title'}]},
    {type:'paragraph',content:[{type:'text',text:'needle body'}]},
    {type:'table',content:[{type:'tableRow',content:[{type:'tableCell',content:[
      {type:'paragraph',content:[{type:'text',text:'needle cell'}]},
    ]}]}]},
  ]}
  const project = createProject('p',createTask('a',document))

  const all = planReplacement(project,'needle','found')
  assert.equal(all.count,3)
  assert.deepEqual(all.rows.map(row=>row.kind),['heading','body','table'])

  for (const [contentType, expectedKind, expectedText] of [
    ['body','body','needle body'],
    ['heading','heading','needle title'],
    ['table','table','needle cell'],
  ]) {
    const plan = planReplacement(project,'needle','found',false,'',false,contentType)
    assert.equal(plan.count,1,contentType)
    assert.equal(plan.rows[0].kind,expectedKind)
    assert.equal(plan.rows[0].match,'needle')
    const nodes = plan.project.tasks[0].document.content
    const actualText = [nodes[0].content[0].text,nodes[1].content[0].text,nodes[2].content[0].content[0].content[0].content[0].text]
    const selectedIndex = {heading:0,body:1,table:2}[expectedKind]
    const expectedResult = ['needle title','needle body','needle cell']
    expectedResult[selectedIndex] = expectedText.replace('needle','found')
    assert.deepEqual(actualText,expectedResult,contentType)
    assert.equal(plan.rows[0].change,'needle → found')
  }

  const regex = planReplacement(project,'nee.le','replaced',false,'',true,'heading')
  assert.equal(regex.count,1)
  assert.equal(regex.rows[0].kind,'heading')
  assert.equal(regex.project.tasks[0].document.content[0].content[0].text,'replaced title')
  assert.throws(()=>planReplacement(project,'(?=needle)','x',false,'',true,'table'),/khớp chuỗi rỗng/)
  assert.throws(()=>planReplacement(project,'needle','x',false,'',false,'metadata'),/Loại nội dung/)
})

test('regex replacement crosses formatting runs without touching links, citations, code or math', () => {
  const document = { type: 'doc', content: [{ type: 'paragraph', content: [
    { type: 'text', text: 'Before needle after ' },
    { type: 'text', text: 'needle', marks: [{ type: 'link', attrs: { href: 'https://example.com' } }] },
    { type: 'citation', attrs: { key: 'needle' } },
    { type: 'inlineMath', attrs: { latex: 'needle' } },
    { type: 'text', text: 'needle', marks: [{ type: 'code' }] },
  ] }] }
  const project = createProject('p', createTask('a', document))
  const plan = planReplacement(project, 'needle', 'replacement', false, '', true)
  const content = plan.project.tasks[0].document.content[0].content

  assert.equal(plan.count, 1)
  assert.equal(plan.rows[0].match, 'needle')
  assert.equal(content[0].text, 'Before replacement after ')
  assert.equal(content.find(node => node.marks?.some(mark => mark.type === 'link'))?.text, 'needle')
  assert.equal(content.find(node => node.type === 'citation').attrs.key, 'needle')
  assert.equal(content.find(node => node.type === 'inlineMath').attrs.latex, 'needle')
  assert.equal(content.find(node => node.marks?.some(mark => mark.type === 'code'))?.text, 'needle')

  const schema = new Schema({
    nodes: {
      doc: { content: 'block+' }, paragraph: { group: 'block', content: 'inline*' },
      text: { group: 'inline' }, citation: { group: 'inline', inline: true, atom: true, attrs: { key: { default: '' } } },
      inlineMath: { group: 'inline', inline: true, atom: true, attrs: { latex: { default: '' } } },
    },
    marks: { bold: {}, link: { attrs: { href: {} } }, code: { code: true } },
  })
  const originalDoc = schema.nodeFromJSON(document)
  const range = locateProse(originalDoc, plan.rows[0])
  assert.ok(range)
  assert.equal(originalDoc.textBetween(range.from, range.to), 'needle')
  assert.equal(locateProse(schema.nodeFromJSON(plan.project.tasks[0].document), plan.rows[0]), null, 'a stale preview must not select text at its former offset')
})

test('regex replacement rejects invalid patterns and caps matches without mutating the source snapshot', () => {
  const project = createProject('p', createTask('a', { type: 'doc', content: [{
    type: 'paragraph', content: [{ type: 'text', text: 'x'.repeat(10_001) }],
  }] }))
  const original = project.tasks[0].document.content[0].content[0].text

  assert.throws(() => planReplacement(project, '[', 'y', false, '', true), SyntaxError)
  assert.throws(() => planReplacement(project, 'x', 'y'), /Hơn 10\.000 kết quả/u)
  assert.equal(project.tasks[0].document.content[0].content[0].text, original)
})

test('review tracks issues, ignores excluded chapters and resolves cross-chapter labels',()=>{
  const p = createProject('p',createTask('a',{type:'doc',content:[{type:'paragraph',content:[
    {type:'text',text:'Ví dụ  lỗi lỗi , TODO'}, {type:'citation',attrs:{key:'unknown'}}, {type:'crossReference',attrs:{target:'eq1'}}
  ]}]}))
  p.tasks.push(createTask('b',{type:'doc',content:[{type:'blockMath',attrs:{latex:'x',label:'eq1'}}]}))
  const result = reviewProject(p)
  assert.equal(result.stats[1].math,1)
  assert.equal(result.issues.filter(i=>i.id).length,5)
  p.tasks[1].includeInCompilation=false
  assert.ok(reviewProject(p).issues.some(i=>i.message.includes('Thiếu nhãn')))
})

test('review reports duplicate labels, empty headings, missing image alt and bibliography key problems', () => {
  const document = { type: 'doc', content: [
    { type: 'heading', attrs: { level: 1 }, content: [] },
    { type: 'blockMath', attrs: { latex: 'x', label: 'eq:shared' } },
    { type: 'blockMath', attrs: { latex: 'y', label: 'eq:shared' } },
    { type: 'imageBlock', attrs: { src: 'data:image/png;base64,AA==', alt: '  ', caption: 'Hình thử' } },
  ] }
  const project = createProject('p', createTask('a', document))
  project.tasks[0].settings.bibliography = [
    '@article{duplicate, title={First}}',
    '@book{duplicate, title={Second}}',
    '@article{invalid key, title={Invalid}}',
  ].join('\n')

  const messages = reviewProject(project).issues.map(issue => issue.message)
  assert.ok(messages.some(message => message.includes('Nhãn “eq:shared” bị trùng')))
  assert.ok(messages.some(message => message.includes('Tiêu đề chưa có nội dung')))
  assert.ok(messages.some(message => message.includes('Hình thiếu mô tả thay thế')))
  assert.ok(messages.some(message => message.includes('Khóa tài liệu tham khảo bị trùng · duplicate')))
  assert.ok(messages.some(message => message.includes('Trích dẫn “duplicate” có nội dung khác nhau giữa các tab.')))
  assert.ok(messages.some(message => message.includes('Khóa tài liệu tham khảo không hợp lệ · invalid key')))
})

test('abbreviation review finds use-before-definition, unused and inconsistent definitions in compiled prose', () => {
  const paragraphs = [
    'AI is used in the first section.',
    'Artificial Intelligence (AI) supports this work. AI is useful.',
    'Central Processing Unit (CPU) handles instructions.',
    'Automated Inspection (AI) appears in a later chapter.',
    'Machine Learning (ML) is introduced here.',
  ].map(text => ({ type: 'paragraph', content: [{ type: 'text', text }] }))
  const project = createProject('p', createTask('chapter 1', { type: 'doc', content: paragraphs.slice(0, 3) }))
  project.tasks.push(createTask('chapter 2', { type: 'doc', content: paragraphs.slice(3) }))

  const report = reviewProject(project)
  const rows = Object.fromEntries(report.abbreviations.map(row => [row.acronym, row]))
  assert.equal(rows.AI.usedBefore, 1)
  assert.equal(rows.AI.inconsistent, true)
  assert.equal(rows.CPU.unused, true)
  assert.equal(rows.ML.unused, true)
  assert.ok(report.issues.some(issue => issue.message.includes('AI được dùng trước')))
  assert.ok(report.issues.some(issue => issue.message.includes('CPU chưa được dùng')))
  assert.ok(report.issues.some(issue => issue.message.includes('AI có nhiều định nghĩa')))
})

test('abbreviation scan skips code, links, formulas and excluded chapters', () => {
  const project = createProject('p', createTask('active', { type: 'doc', content: [{ type: 'paragraph', content: [
    { type: 'text', text: 'CPU (Central Processing Unit)', marks: [{ type: 'code' }] },
    { type: 'text', text: 'GPU (Graphics Processing Unit)', marks: [{ type: 'link', attrs: { href: 'https://example.com' } }] },
    { type: 'inlineMath', attrs: { latex: 'AI (Artificial Intelligence)' } },
    { type: 'text', text: 'Artificial ' },
    { type: 'text', text: 'Intelligence (AI)', marks: [{ type: 'code' }] },
    { type: 'text', text: 'Text Processing Unit (TPU) is in code.' },
  ] }, { type: 'codeBlock', content: [{ type: 'text', text: 'CPU (Central Processing Unit)' }] }] }))
  project.tasks.push({ ...createTask('excluded', { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Graphics Processing Unit (GPU)' }] }] }), includeInCompilation: false })

  assert.deepEqual(analyzeAbbreviations(project).rows.map(row => row.acronym), ['TPU'])
})

test('abbreviation LaTeX export escapes text and excludes conflicting entries', () => {
  assert.equal(abbreviationsToLatex([
    { acronym: 'CPU', expansion: 'C & Program_Unit', inconsistent: false },
    { acronym: 'AI', expansion: 'Artificial Intelligence', inconsistent: true },
  ]), [
    '% Danh mục từ viết tắt được tạo từ bản thảo.',
    '\\section*{List of Abbreviations}',
    '\\begin{description}',
    '\\item[CPU] C \\& Program\\_Unit',
    '\\end{description}',
    '% Đã bỏ qua 1 mục có định nghĩa không nhất quán.',
    '',
  ].join('\n'))
})

test('abbreviation scan normalizes decomposed Vietnamese and caps memory use', () => {
  const accented = 'ĐIỀU KIỆN (ĐK) được nêu. ĐK quan trọng.'.normalize('NFD')
  const paragraphs = [accented, ...Array.from({ length: 5_001 }, () => 'Term Name (TN)')]
    .map(text => ({ type: 'paragraph', content: [{ type: 'text', text }] }))
  const project = createProject('p', createTask('a', { type: 'doc', content: paragraphs }))
  const result = analyzeAbbreviations(project)
  assert.ok(result.rows.some(row => row.acronym === 'ĐK' && row.uses === 1))
  const capped = result.rows.find(row => row.acronym === 'TN')
  assert.equal(capped.definitions, 4_999)
  assert.equal(result.truncated, true)
})

test('project review snapshot yields, preserves image and asset data and can be cancelled', async () => {
  const project = createProject('p', createTask('a', { type: 'doc', content: [
    { type: 'paragraph', content: [{ type: 'text', text: 'Central Processing Unit (CPU) appears.' }] },
    { type: 'imageBlock', attrs: { src: 'data:image/png;base64,iVBORw0KGgo=', alt: 'sơ đồ', caption: 'CPU' } },
  ] }))
  project.tasks[0].assets = [{ filename: 'source.tex', data: 'eA==' }]
  let yields = 0
  const snapshot = await createProjectReviewSnapshot(project, { chunkSize: 1, yieldControl: async () => { yields++ } })
  assert.ok(yields > 0)
  assert.equal(snapshot.tasks[0].document.content[1].attrs.src, 'data:image/png;base64,iVBORw0KGgo=')
  assert.deepEqual(snapshot.tasks[0].assets, project.tasks[0].assets)
  assert.equal(reviewProject(snapshot).abbreviations[0].acronym, 'CPU')

  const controller = new AbortController()
  await assert.rejects(createProjectReviewSnapshot(project, {
    signal: controller.signal,
    chunkSize: 1,
    yieldControl: async () => controller.abort(),
  }), { name: 'AbortError' })
})

test('review worker snapshot preserves valid images and reports genuinely invalid assets like main-thread review', async () => {
  const project = createProject('p', createTask('a', { type: 'doc', content: [
    { type: 'paragraph', content: [{ type: 'text', text: 'Central Processing Unit (CPU).' }] },
    { type: 'imageBlock', attrs: { src: 'data:image/png;base64,iVBORw0KGgo=', alt: 'Sơ đồ', caption: 'CPU' } },
  ] }))
  project.tasks[0].assets = [{ filename: 'notes.txt', data: 'eA==' }]
  const validSnapshot = await createProjectReviewSnapshot(project)
  assert.deepEqual(reviewProject(validSnapshot), reviewProject(project))

  project.tasks[0].assets = [{ filename: '../missing.txt', data: 'eA==' }]
  const missingSnapshot = await createProjectReviewSnapshot(project)
  assert.deepEqual(reviewProject(missingSnapshot), reviewProject(project))
  assert.ok(reviewProject(missingSnapshot).issues.some(issue => issue.message.includes('Đường dẫn tài nguyên không hợp lệ')))
})

test('oversized review worker snapshot fails before posting the payload', async () => {
  const project = createProject('p', createTask('a', { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Acronym' }] }] }))
  await assert.rejects(createProjectReviewSnapshot(project, { maxBytes: 2 }), { name: 'ProjectReviewSnapshotTooLarge' })
})

test('project review snapshot yields inside a large top-level document', async () => {
  const content = Array.from({ length: 5_000 }, (_, index) => ({ type: 'paragraph', content: [{ type: 'text', text: `Đoạn ${index}` }] }))
  const project = createProject('p', createTask('a', { type: 'doc', content }))
  let yields = 0
  await createProjectReviewSnapshot(project, { chunkSize: 100, yieldControl: async () => { yields++ } })
  assert.ok(yields >= 50)
})

test('Vietnamese editorial checks respect accents, units and math', async () => {
  const {checkVietnamese} = await import('../../../src/services/review/VietnameseReview.js')
  const issues = []
  checkVietnamese('Sữ dụng 10kg. thử lại'.normalize('NFD'), m=>issues.push(m))
  assert.equal(issues.length,3)
  checkVietnamese('Đúng 10 kg. https://x.vn/10kg $10kg$', m=>issues.push(m))
  assert.equal(issues.length,3)
})

test('Vietnamese reduplication and abbreviations are not reported as mistakes', async () => {
  const {checkVietnamese} = await import('../../../src/services/review/VietnameseReview.js')
  const check = text => { const issues = []; checkVietnamese(text, m => issues.push(m)); return issues }
  for (const text of ['Nhiệt độ luôn luôn tăng, từ từ rồi dần dần ổn định.', 'Ngày ngày, người người nhìn biển xanh xanh.', 'Con chuồn chuồn bay.',
    'Theo Nguyễn et al. đã chứng minh, v.v. và nhiều tác giả.', 'Xem Fig. a, Eq. b và TS. nguyễn ở p. xii.', 'Chờ... rồi đo.', 'Kết thúc. Bắt đầu.']) assert.deepEqual(check(text), [], text)
  assert.match(check('Kết quả của của mẫu')[0], /từ lặp/)
  assert.match(check('Theo A et al. đã nêu. sau đó đo lại')[0], /viết hoa/)
})

test('search targets a chapter and counts formulas and custom source lines separately', async () => {
  const {findFormulas} = await import('../../../src/services/review/ProjectReview.js')
  const p = createProject('p',createTask('a',{type:'doc',content:[{type:'blockMath',attrs:{latex:'z^2'}}]}))
  const b = {...createTask('b'), sourceEdited:true, sourceDraft:'a\nz^2'}
  p.tasks.push(b)
  assert.equal(findFormulas(p,'Z^2',false).count,2)
  assert.equal(findFormulas(p,'Z^2',true).count,0)
  assert.match(findFormulas(p,'z',true,b.id).rows[0].message,/dòng 2/)
})

test('academic outlines survive a workspace reload and compile in order', async () => {
  const {academicOutlines,addAcademicProject} = await import('../../../src/services/document/AcademicOutlines.js')
  const {sanitizeWorkspace} = await import('../../../src/services/workspace/WorkspaceData.js')
  const {compileProject} = await import('../../../src/services/workspace/ProjectCompilation.js')
  let workspace = { version:1,projects:[] }
  for (const outline of [...academicOutlines,academicOutlines[0]]) {
    workspace = sanitizeWorkspace(addAcademicProject(workspace,outline))
    const project = workspace.projects.at(-1)
    assert.equal(project.id,workspace.activeProjectId)
    assert.deepEqual(project.tasks.map(t=>t.title),outline[1].map(section=>section[0]))
    const merged = compileProject(project)
    assert.deepEqual(merged.errors,[])
    assert.equal(merged.activeDocumentTemplateId,'research-report')
  }
  assert.notEqual(workspace.projects[0].name,workspace.projects.at(-1).name)
})

test('cross-mark replacement inherits first marks and preserves both surrounding runs',()=>{
  const paragraph = {type:'paragraph',content:[
    {type:'text',text:'A học ',marks:[{type:'bold'}]},
    {type:'text',text:'máy B',marks:[{type:'italic'}]},
    {type:'hardBreak'}, {type:'text',text:'C'},
  ]}
  const p = createProject('p',createTask('a',{type:'doc',content:[paragraph]}))
  const plan = planReplacement(p,'học máy','AI')
  assert.equal(plan.count,1)
  const parts = plan.project.tasks[0].document.content[0].content
  assert.deepEqual(parts[0],{...paragraph.content[0],text:'A AI'})
  assert.deepEqual(parts[1],{...paragraph.content[1],text:' B'})
  assert.equal(planReplacement(p,'BC','X').count,0)
  assert.equal(planReplacement(p,'học máy','học máy').changed,false)
  assert.equal(planReplacement(p,'A học máy B','').project.tasks[0].document.content[0].content.length,2)
})

test('review and status agree on fragmented words and report original block for deferred references', async () => {
  const {documentMetrics} = await import('../../../src/editor/DocumentMetrics.js')
  const doc = {type:'doc',content:[
    {type:'paragraph',content:[{type:'crossReference',attrs:{target:'missing'}}]},
    {type:'paragraph',content:[
      {type:'text',text:'Xữ '},{type:'text',text:'lý dữ li',marks:[{type:'bold'}]},
      {type:'text',text:'ệu'},{type:'hardBreak'},{type:'text',text:'URL',marks:[{type:'code'}]},
    ]},
  ]}
  const report = reviewProject(createProject('p',createTask('a',doc)))
  assert.equal(report.stats[0].words,5)
  assert.equal(report.stats[0].words,documentMetrics(doc).wordCount)
  assert.equal(report.issues.find(i=>i.message.includes('Thiếu nhãn')).block,0)
  assert.equal(report.issues.find(i=>i.message.includes('chính tả')).block,1)
})
