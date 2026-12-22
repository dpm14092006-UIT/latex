import { searchScope } from './ProseSearch.js'

export function previewRegex(project, args, signal) {
  return new Promise((resolve,reject) => {
    const worker = new Worker(new URL('../../workers/regex.worker.js',import.meta.url),{type:'module'})
    const abort = () => fail('Đã hủy tìm kiếm.')
    const timer = setTimeout(() => fail('Tìm quá 4 giây. Hãy đơn giản hóa biểu thức hoặc chọn một chương.'),4000)
    function stop() {
      clearTimeout(timer)
      worker.terminate()
      signal.removeEventListener('abort',abort)
    }
    function fail(message) { stop(); reject(new Error(message)) }
    signal.addEventListener('abort',abort,{once:true})
    worker.onerror = () => fail('Không thể chạy tìm kiếm bằng biểu thức.')
    worker.onmessage = ({data:{result,updates,error}}) => {
      if (error) return fail(error)
      stop()
      const changed = new Map(updates.map(item => [item.id,item]))
      const tasks = project.tasks.map(task => changed.has(task.id) ? {...task,...changed.get(task.id)} : task)
      resolve({...result,project:{...project,tasks}})
    }
    try {
      const inScope = searchScope(args.taskId, args.scope)
      const tasks = project.tasks.filter(t => !t.sourceEdited && inScope(t))
        .map(({id,title,document})=>({id,title,document}))
      worker.postMessage({tasks,args})
    } catch (error) { fail(error.message) }
  })
}
