import { planReplacement } from '../services/review/ProjectReview.js'

self.onmessage = ({data:{tasks,args}}) => {
  try {
    // The sender has already restricted the payload to the selected chapters.
    const {query, replacement, matchCase, contentType, format} = args
    const {project,...result} = planReplacement({tasks},query,replacement,matchCase,'',true,contentType,{format})
    const updates = project.tasks.filter((task,i) => task !== tasks[i])
    self.postMessage({result,updates})
  } catch (error) {
    self.postMessage({error:error instanceof SyntaxError ? 'Biểu thức chính quy không hợp lệ.' : error.message})
  }
}
