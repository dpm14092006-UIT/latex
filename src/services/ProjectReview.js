import { checkVietnamese } from './VietnameseReview.js'
import { parseBibtex } from './Bibliography.js'
import { isValidDocument } from './DocumentData.js'
import { compileProject } from './ProjectCompilation.js'

export function reviewProject(project) {
  const compiled = compileProject(project)
  const issues = []
  let issueCount = 0
  function record(item) {
    issueCount++
    if (issues.length < 300) issues.push(item)
  }
  compiled.errors.forEach(message => record({ message }))
  const keys = new Set(parseBibtex(compiled.settings.bibliography).map(entry => entry.key))
  const labels = new Set(), refs = [], cited = new Set()
  const stats = project.tasks.map(task => {
    const row = { id: task.id, title: task.title, words: 0, math: 0, images: 0, tables: 0 }
    const issue = message => record({ id: task.id, title: task.title, message })
    if (task.includeInCompilation === false || task.sourceEdited) {
      row.skipped = task.includeInCompilation === false ? 'Ngoài bản tổng hợp' : 'Mã LaTeX riêng'
      return row
    }
    let level = 0
    function visit({ type, attrs = {}, content = [], text, marks }) {
      if (attrs?.label) labels.add(attrs.label)
      if (type === 'crossReference') refs.push({ target: attrs.target, issue })
      if (type === 'citation') for (const key of attrs.key.split(',')) {
        cited.add(key)
        if (!keys.has(key)) issue('Thiếu nguồn trích dẫn ' + key)
      }
      if (type === 'imageBlock' || type === 'table') {
        row[type === 'table' ? 'tables' : 'images']++
        if (!attrs?.caption?.trim()) issue(type === 'table' ? 'Bảng thiếu chú thích' : 'Hình thiếu chú thích')
      }
      if (type === 'heading') {
        if (attrs.level > level + 1) issue('Tiêu đề nhảy cấp đến ' + attrs.level)
        level = attrs.level
      }
      if (type === 'inlineMath' || type === 'blockMath') row.math++
      if (type === 'codeBlock') return
      if (text && !marks?.some(m => ['link','code'].includes(m.type))) {
        row.words += text.match(/\S+/gu)?.length || 0
        checkVietnamese(text, issue)
      }
      content.forEach(visit)
    }
    visit(task.document)
    return row
  })
  for (const {target, issue} of refs) if (!labels.has(target)) issue('Thiếu nhãn ' + target)
  for (const key of keys) if (!cited.has(key)) record({message: 'Nguồn chưa được trích dẫn trong bản thảo · ' + key})
  return { stats, issues, issueCount }
}

// Shared immutable subtrees and large image strings should never need serializing.
export function sameSnapshot(a, b) {
  if (a === b) return true
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false
  const keys = Object.keys(a)
  return keys.length === Object.keys(b).length && keys.every(key => Object.hasOwn(b,key) && sameSnapshot(a[key],b[key]))
}

// Only change literal prose within a single formatting run. Never rewrite LaTeX, URLs or code.
export function planReplacement(project, query, replacement, matchCase = false, taskId = '') {
  if (!query.trim()) throw new Error('Nhập nội dung cần tìm.')
  const pattern = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), matchCase ? 'gu' : 'giu')
  let count = 0, changed = false
  const rows = []
  const tasks = project.tasks.map(task => {
    if (task.sourceEdited || (taskId && task.id !== taskId)) return task
    const start = count
    function visit(node) {
      if (node.type === 'codeBlock' || node.marks?.some(m => ['link','code'].includes(m.type))) return node
      if (node.type === 'text') {
        const text = node.text.replace(pattern, (match, index) => {
          if (++count > 10000) throw new Error('Hơn 10.000 kết quả. Hãy tìm cụ thể hơn.')
          if (rows.length < 150) rows.push({id: task.id, title: task.title, message: node.text.slice(Math.max(0,index-25),index+match.length+25), change: match + ' → ' + (replacement || '[xóa]')})
          return replacement
        })
        if (text === node.text) return node
        changed = true
        return text ? {...node, text} : null
      }
      if (!node.content) return node
      const content = node.content.map(visit).filter(Boolean)
      return content.length === node.content.length && content.every((child,i) => child === node.content[i]) ? node : {...node, content}
    }
    const document = visit(task.document)
    if (start === count || document === task.document) return task
    if (!isValidDocument(document)) throw new Error('Thay thế tạo tài liệu không hợp lệ.')
    return {...task, document, sourceTrusted: false, updatedAt: Date.now()}
  })
  return { rows, count, changed, project: {...project, tasks} }
}

export function findFormulas(project, query, matchCase, taskId = '') {
  if (!query.trim()) throw new Error('Nhập nội dung cần tìm.')
  const rows = []
  let count = 0
  const normalize = text => matchCase ? text : text.toLocaleLowerCase('vi')
  const needle = normalize(query)
  for (const task of project.tasks) {
    if (taskId && taskId !== task.id) continue
    function scan(text, prefix) {
      const index = normalize(text).indexOf(needle)
      if (index < 0) return
      count++
      if (rows.length < 150) rows.push({ id:task.id, title:task.title, message:prefix + text.slice(Math.max(0,index-30),index+query.length+30) })
    }
    function visit(node) {
      if (node.type === 'inlineMath' || node.type === 'blockMath') scan(node.attrs.latex, 'Công thức · ')
      node.content?.forEach(visit)
    }
    if (task.sourceEdited) task.sourceDraft.split(/\r?\n/u).forEach((line,i) => scan(line, 'LaTeX dòng ' + (i+1) + ' · '))
    else visit(task.document)
  }
  return { rows, count, changed:false }
}
