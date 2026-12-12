import test from 'node:test'
import assert from 'node:assert/strict'
import { importReferences } from '../src/services/ReferenceImport.js'
import { parseBibtex } from '../src/services/Bibliography.js'
import { reviewProject, planReplacement } from '../src/services/ProjectReview.js'
import { createProject, createTask } from '../src/services/WorkspaceData.js'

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

test('Vietnamese editorial checks respect accents, units and math', async () => {
  const {checkVietnamese} = await import('../src/services/VietnameseReview.js')
  const issues = []
  checkVietnamese('Sữ dụng 10kg. thử lại'.normalize('NFD'), m=>issues.push(m))
  assert.equal(issues.length,3)
  checkVietnamese('Đúng 10 kg. https://x.vn/10kg $10kg$', m=>issues.push(m))
  assert.equal(issues.length,3)
})

test('Vietnamese reduplication and abbreviations are not reported as mistakes', async () => {
  const {checkVietnamese} = await import('../src/services/VietnameseReview.js')
  const check = text => { const issues = []; checkVietnamese(text, m => issues.push(m)); return issues }
  for (const text of ['Nhiệt độ luôn luôn tăng, từ từ rồi dần dần ổn định.', 'Ngày ngày, người người nhìn biển xanh xanh.', 'Con chuồn chuồn bay.',
    'Theo Nguyễn et al. đã chứng minh, v.v. và nhiều tác giả.', 'Xem Fig. a, Eq. b và TS. nguyễn ở p. xii.', 'Chờ... rồi đo.', 'Kết thúc. Bắt đầu.']) assert.deepEqual(check(text), [], text)
  assert.match(check('Kết quả của của mẫu')[0], /từ lặp/)
  assert.match(check('Theo A et al. đã nêu. sau đó đo lại')[0], /viết hoa/)
})

test('search targets a chapter and counts formulas and custom source lines separately', async () => {
  const {findFormulas} = await import('../src/services/ProjectReview.js')
  const p = createProject('p',createTask('a',{type:'doc',content:[{type:'blockMath',attrs:{latex:'z^2'}}]}))
  const b = {...createTask('b'), sourceEdited:true, sourceDraft:'a\nz^2'}
  p.tasks.push(b)
  assert.equal(findFormulas(p,'Z^2',false).count,2)
  assert.equal(findFormulas(p,'Z^2',true).count,0)
  assert.match(findFormulas(p,'z',true,b.id).rows[0].message,/dòng 2/)
})

test('academic outlines survive a workspace reload and compile in order', async () => {
  const {academicOutlines,addAcademicProject} = await import('../src/services/AcademicOutlines.js')
  const {sanitizeWorkspace} = await import('../src/services/WorkspaceData.js')
  const {compileProject} = await import('../src/services/ProjectCompilation.js')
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
