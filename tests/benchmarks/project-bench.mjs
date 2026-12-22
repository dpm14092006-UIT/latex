import { createProject, createTask } from '../../src/services/workspace/WorkspaceData.js'
import { reviewProject, planReplacement } from '../../src/services/review/ProjectReview.js'
import { compileProject } from '../../src/services/workspace/ProjectCompilation.js'
import { toLatex } from '../../src/services/latex/DocumentSerializer.js'
import assert from 'node:assert/strict'

function chapter(index, paragraphs) {
  const title = 'Chương ' + (index + 1)
  const content = [{type:'heading', attrs:{level:1}, content:[{type:'text', text:title}]}]
  for (let n = 0; n < paragraphs; n++) {
    content.push({type:'paragraph',content:[
      {type:'text',text:'Dữ liệu được phân tích theo phương pháp thực nghiệm. '.repeat(3)},
      {type:'inlineMath',attrs:{latex:'x^2 + y^2 = z^2'}},
    ]})
  }
  return createTask(title,{type:'doc',content})
}

for (const [chapters, paragraphs] of [[1,10],[10,100],[30,100]]) {
  const tasks = Array.from({length:chapters},(_,i)=>chapter(i,paragraphs))
  const project = {...createProject('Đo hiệu năng',tasks[0]),tasks}
  const result = {chapters, formulas:chapters*paragraphs}
  function measure(name, action) {
    const start = performance.now()
    const data = action()
    result[name+'Ms'] = Math.round(performance.now()-start)
    return data
  }
  const report = measure('review',()=>reviewProject(project))
  assert.equal(report.issueCount,0)
  assert.equal(report.stats.reduce((sum,t)=>sum+t.math,0),result.formulas)
  const plan = measure('replacePreview',()=>planReplacement(project,'thực nghiệm','định lượng'))
  assert.equal(plan.count,3*result.formulas)
  const compiled = measure('merge',()=>compileProject(project))
  assert.deepEqual(compiled.errors,[])
  const source = measure('serialize',()=>toLatex(compiled.document,compiled.title))
  result.sourceBytes = Buffer.byteLength(source.latex)
  console.log(result)
}
