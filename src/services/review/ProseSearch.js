const prose = node => node.type === 'text' && !node.marks?.some(mark => ['code','link'].includes(mark.type))

// Match on the original string so that NFD accents count towards preview and
// replacement offsets, even if the base and its tone have different marks.
const variants = new Map()
for (const letters of ['aàáảãạăằắẳẵặâầấẩẫậ', 'eèéẻẽẹêềếểễệ', 'iìíỉĩị',
  'oòóỏõọôồốổỗộơờớởỡợ', 'uùúủũụưừứửữự', 'yỳýỷỹỵ', 'dđ']) {
  const accents = letters === 'dđ' ? '' : '[\u0300\u0301\u0302\u0303\u0306\u0309\u031b\u0323]*'
  for (const group of [letters, letters.toUpperCase()]) {
    for (const letter of group) variants.set(letter, '[' + group + ']' + accents)
  }
}

export function prosePattern(query, { regex, matchCase, ignoreAccents }) {
  const flags = matchCase ? 'gu' : 'giu'
  if (regex) return new RegExp(query, flags)
  const literal = (ignoreAccents ? query.normalize('NFC') : query).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const source = ignoreAccents ? Array.from(literal, c => variants.get(c) ?? c).join('') : literal
  return new RegExp(source, flags)
}

export const searchFormats = {
  all: 'Mọi định dạng', plain: 'Không định dạng', bold: 'In đậm', italic: 'In nghiêng',
  underline: 'Gạch chân', strike: 'Gạch ngang', highlight: 'Tô sáng',
  superscript: 'Chỉ số trên', subscript: 'Chỉ số dưới', textStyle: 'Màu hoặc cỡ chữ',
}

export function searchScope(taskId, scope = 'all') {
  if (!['all', 'included', 'excluded'].includes(scope)) throw new Error('Phạm vi tìm kiếm không hợp lệ.')
  return task => (!taskId || task.id === taskId) &&
    (scope === 'all' || (task.includeInCompilation === false) === (scope === 'excluded'))
}

// Offsets use the original document, even when earlier replacements change length.
export function replaceProse(document, pattern, replacement, record, same, contentType = 'all', format = 'all') {
  const eligible = node => prose(node) && (format === 'all' || (format === 'plain'
    ? !node.marks?.length : node.marks?.some(mark => mark.type === format)))
  function visit(node, path, inheritedType = 'body') {
    if (!node.content || node.type === 'codeBlock') return node
    const contentKind = node.type === 'heading' ? 'heading'
      : ['tableCell', 'tableHeader'].includes(node.type) ? 'table' : inheritedType
    const content = []
    function append(part) {
      const last = content.at(-1)
      if (prose(part) && last && prose(last) && same(last.marks,part.marks)) {
        content[content.length-1] = {...last,text:last.text+part.text}
      } else content.push(part)
    }
    let edited = false
    for (let i = 0; i < node.content.length;) {
      const child = node.content[i]
      if (!eligible(child) || (contentType !== 'all' && contentType !== contentKind)) {
        const next = child.content ? visit(child, [...path,i], contentKind) : child
        i++
        edited ||= next !== child
        append(next)
        continue
      }
      const start = i
      while (i < node.content.length && eligible(node.content[i])) i++
      const run = node.content.slice(start,i)
      const text = run.map(part => part.text).join('')
      let index = 0, offset = 0
      function advance(end, keep) {
        while (offset < end) {
          const part = run[index]
          const length = Math.min(end-offset,part.text.length-local)
          if (keep) append({...part,text:part.text.slice(local,local+length)})
          local += length
          offset += length
          if (local === part.text.length) { index++; local = 0 }
        }
      }
      let local = 0
      for (const match of text.matchAll(pattern)) {
        if (!match[0].length) throw new Error('Biểu thức khớp chuỗi rỗng. Hãy chọn mẫu khớp ít nhất một ký tự.')
        const end = match.index + match[0].length
        advance(match.index,true)
        record({path,child:start+index,offset:local,kind:contentKind,match:match[0],
          message:text.slice(Math.max(0,match.index-25),end+25)})
        if (replacement === null || match[0] === replacement) advance(end,true)
        else {
          edited = true
          if (replacement) append({...run[index],text:replacement})
          advance(end,false)
        }
      }
      advance(text.length,true)
    }
    if (!edited) return node
    if (content.length) return {...node,content}
    const empty = {...node}
    delete empty.content
    return empty
  }
  return visit(document,[])
}

// One read-only result per citation, even when several keys or fields match.
export function findCitations(document, pattern, record) {
  function visit(node, path) {
    if (node.type === 'codeBlock') return
    node.content?.forEach((child, index) => {
      if (child.type === 'citation') {
        const { key, sourceText = '' } = child.attrs
        for (const value of [...key.split(','), sourceText]) {
          if (!value) continue
          const match = value.matchAll(pattern).next().value
          if (!match) continue
          if (!match[0]) throw new Error('Biểu thức khớp chuỗi rỗng. Hãy chọn mẫu khớp ít nhất một ký tự.')
          record({ path, child:index, kind:'citation', key, sourceText, match:match[0],
            message: sourceText ? key + ' · ' + sourceText : key })
          break
        }
      } else if (child.content) visit(child, [...path, index])
    })
  }
  visit(document, [])
  return document
}

export function locateProse(doc, row) {
  let parent = doc, from = 0
  for (const index of row.path) {
    if (index >= parent.childCount) return null
    for (let i=0;i<index;i++) from += parent.child(i).nodeSize
    parent = parent.child(index)
    from++
  }
  if (row.child >= parent.childCount) return null
  for (let i=0;i<row.child;i++) from += parent.child(i).nodeSize
  if (row.kind === 'citation') {
    const node = parent.child(row.child)
    return node.type.name === 'citation' && node.attrs.key === row.key && (node.attrs.sourceText || '') === row.sourceText
      ? {from, to:from + node.nodeSize} : null
  }
  from += row.offset
  const to = from + row.match.length
  return to <= doc.content.size && doc.textBetween(from,to,'\n','\uFFFC') === row.match ? {from,to} : null
}
