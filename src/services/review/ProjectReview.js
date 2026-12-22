import { findCitations, prosePattern, replaceProse, searchFormats, searchScope } from './ProseSearch.js'
import { checkVietnamese } from './VietnameseReview.js'
import { citationDiagnostics, parseBibtex } from '../citations/Bibliography.js'
import { isValidDocument } from '../document/DocumentData.js'
import { compileProject } from '../workspace/ProjectCompilation.js'
import { analyzeAbbreviations } from './AcronymCatalog.js'

export function reviewProject(project) {
  const compiled = compileProject(project)
  const abbreviationReview = analyzeAbbreviations(project)
  const issues = []
  let issueCount = 0
  function record(item) {
    issueCount++
    if (issues.length < 300) issues.push(item)
  }
  compiled.errors.forEach(message => record({ message }))
  if (abbreviationReview.truncated) record({ message: 'Đã giới hạn rà soát từ viết tắt ở 8 MB văn bản, 50.000 đoạn, 100.000 ký tự mỗi đoạn hoặc 5.000 định nghĩa để giữ thời gian kiểm tra ổn định.' })
  abbreviationReview.issues.forEach(record)
  const bibliography = parseBibtex(compiled.settings.bibliography)
  const bibliographyCheck = citationDiagnostics(compiled.document, bibliography)
  const keys = new Set(bibliography.map(entry => entry.key))
  const labels = new Map(), refs = []
  const stats = project.tasks.map(task => {
    const row = { id: task.id, title: task.title, words: 0, math: 0, images: 0, tables: 0 }

    if (task.includeInCompilation === false || task.sourceEdited) {
      row.skipped = task.includeInCompilation === false ? 'Ngoài bản tổng hợp' : 'Mã LaTeX riêng'
      return row
    }
    let level = 0, blockIndex = 0
    function visit({ type, attrs = {}, content = [], text }) {
      const block = blockIndex
      const issue = message => record({ id: task.id, title: task.title, block, message })
      if (attrs?.label && !labels.has(attrs.label)) labels.set(attrs.label, { id: task.id, title: task.title })
      if (type === 'crossReference') refs.push({ target: attrs.target, issue })
      if (type === 'citation') for (const key of attrs.key.split(',')) {
        if (!keys.has(key)) issue('Thiếu nguồn trích dẫn ' + key)
      }
      if (type === 'imageBlock' || type === 'table') {
        row[type === 'table' ? 'tables' : 'images']++
        if (!attrs?.caption?.trim()) issue(type === 'table' ? 'Bảng thiếu chú thích' : 'Hình thiếu chú thích')
        if (type === 'imageBlock' && !attrs?.alt?.trim()) issue('Hình thiếu mô tả thay thế')
      }
      if (type === 'heading') {
        if (attrs.level > level + 1) issue('Tiêu đề nhảy cấp đến ' + attrs.level)
        if (!content.some(child => child.type === 'text' ? child.text.trim() : child.type !== 'hardBreak')) issue('Tiêu đề chưa có nội dung')
        level = attrs.level
      }
      if (type === 'inlineMath' || type === 'blockMath') row.math++
      if (text) return
      let phrase = '', inWord = false
      function finish() {
        if (phrase) checkVietnamese(phrase, issue)
        phrase = ''
      }
      for (const child of content) {
        if (child.type === 'text') {
          if (inWord && /^\S/u.test(child.text)) row.words--
          row.words += child.text.match(/\S+/gu)?.length || 0
          inWord = /\S$/u.test(child.text)
          if (type === 'codeBlock' || child.marks?.some(m => ['link','code'].includes(m.type))) finish()
          else phrase += child.text
        } else {
          finish()
          inWord = false
          visit(child)
        }
      }
      finish()
    }
    task.document.content?.forEach((node,index) => { blockIndex = index; visit(node) })
    return row
  })
  for (const {target, issue} of refs) if (!labels.has(target)) issue('Thiếu nhãn ' + target)
  for (const key of bibliographyCheck.unused) record({message: 'Nguồn chưa được trích dẫn trong bản thảo · ' + key})
  for (const task of project.tasks.filter(item => item.includeInCompilation !== false)) {
    const own = citationDiagnostics(task.document, parseBibtex(task.settings.bibliography))
    for (const key of own.duplicates) record({ id: task.id, title: task.title, message: 'Khóa tài liệu tham khảo bị trùng · ' + key })
    for (const key of own.invalidKeys) record({ id: task.id, title: task.title, message: 'Khóa tài liệu tham khảo không hợp lệ · ' + key })
  }
  return { stats, issues, issueCount, abbreviations: abbreviationReview.rows }
}

// Shared immutable subtrees and large image strings should never need serializing.
export function sameSnapshot(a, b) {
  if (a === b) return true
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false
  const keys = Object.keys(a)
  return keys.length === Object.keys(b).length && keys.every(key => Object.hasOwn(b,key) && sameSnapshot(a[key],b[key]))
}

// Only change prose across adjacent formatting runs. Never rewrite LaTeX, URLs, citations or code.
export function planReplacement(project, query, replacement, matchCase = false, taskId = '', regex = false, contentType = 'all', options = {}) {
  if (!query.trim()) throw new Error('Nhập nội dung cần tìm.')
  if (!['all', 'body', 'heading', 'table', 'citation'].includes(contentType)) throw new Error('Loại nội dung tìm kiếm không hợp lệ.')
  const { format = 'all', scope } = options
  if (!Object.hasOwn(searchFormats, format)) throw new Error('Định dạng tìm kiếm không hợp lệ.')
  const inScope = searchScope(taskId, scope)
  const readOnly = contentType === 'citation' || replacement === null
  const pattern = prosePattern(query, { regex, matchCase, ignoreAccents: options.ignoreAccents })
  let count = 0, changed = false
  const rows = []
  const tasks = project.tasks.map(task => {
    if (task.sourceEdited || !inScope(task)) return task
    function record(location) {
      if (++count > 10000) throw new Error('Hơn 10.000 kết quả. Hãy tìm cụ thể hơn.')
      const row = {...location,id:task.id,title:task.title}
      if (!readOnly) row.change = location.match + ' → ' + (replacement || '[xóa]')
      rows.push(row)
    }
    const document = contentType === 'citation' ? findCitations(task.document, pattern, record)
      : replaceProse(task.document, pattern, replacement, record, sameSnapshot, contentType, format)
    if (document === task.document) return task
    changed = true
    if (!isValidDocument(document)) throw new Error('Thay thế tạo tài liệu không hợp lệ.')
    return {...task, document, sourceTrusted: false, updatedAt: Date.now()}
  })
  return { rows, count, changed, project: {...project, tasks} }
}

export function findFormulas(project, query, matchCase, taskId = '', scope = 'all') {
  if (!query.trim()) throw new Error('Nhập nội dung cần tìm.')
  const rows = []
  let count = 0
  const normalize = text => matchCase ? text : text.toLocaleLowerCase('vi')
  const needle = normalize(query)
  const inScope = searchScope(taskId, scope)
  for (const task of project.tasks) {
    if (!inScope(task)) continue
    function scan(text, prefix, location) {
      const index = normalize(text).indexOf(needle)
      if (index < 0) return
      count++
      if (rows.length < 10000) rows.push({ id:task.id, title:task.title, ...location, index, match:text.slice(index,index+query.length), message:prefix + text.slice(Math.max(0,index-30),index+query.length+30) })
    }
    function visit(node,path = []) {
      if (node.type === 'inlineMath' || node.type === 'blockMath') scan(node.attrs.latex, 'Công thức · ', {mathPath:path,latex:node.attrs.latex})
      node.content?.forEach((child,i) => visit(child,[...path,i]))
    }
    if (task.sourceEdited) task.sourceDraft.split(/\r?\n/u).forEach((line,i) => scan(line, 'LaTeX dòng ' + (i+1) + ' · ', {sourceLine:i+1}))
    else visit(task.document)
  }
  return { rows, count, changed:false }
}
