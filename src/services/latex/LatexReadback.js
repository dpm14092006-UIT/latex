// Reading edited LaTeX back into the draft. Pandoc drops much of what the app
// itself writes (longtable headers, merged cells, colours, page breaks), so
// blocks the user did not touch keep their draft nodes and only the rest is
// parsed, after the app's own constructs are put in a form Pandoc understands.
import { fitMathDefinition } from './DisplayMath.js'
import { wideTableDefinition } from './WideTables.js'
import { appendixDefinition } from './LatexNodeSerializer.js'

export const HIGHLIGHT_LINK = 'vietlatex-highlight:'
const keptMark = /^VIETLATEXKEPT(\d+)X$/u
const blockStart = /(?:^|\n[ \t]*\n|\n%[^\n]*\n|\\\]|\\par\}|\\(?:end|begin)\{[^{}]*\}|\\(?:maketitle|newpage|endgroup|hrule|twocolumn)|VIETLATEXKEPT\d+X)\s*$/u
const paragraphEnd = /^[ \t]*(?:$|\n[ \t]*(?:$|\n|%|\\end\{document\}|\\bibliography|\\printbibliography))/u

/** Replaces each block of `source` that is still exactly what the draft produced with a mark. */
export function keepUnchangedBlocks(source, blocks = []) {
  const text = String(source).replace(/\r\n/gu, '\n')
  const opening = /\\begin\{document\}/u.exec(text)
  const kept = []
  if (!opening) return { source: text, kept }
  const taken = []
  const bodyStart = opening.index + opening[0].length
  let cursor = bodyStart
  const find = (block, from) => {
    for (let at = text.indexOf(block.latex, from); at !== -1; at = text.indexOf(block.latex, at + 1)) {
      const end = at + block.latex.length
      const free = !taken.some(range => at < range.end && end > range.start)
      const adjoining = taken.some(range => range.end <= at && !text.slice(range.end, at).trim())
      if (free && (adjoining || blockStart.test(text.slice(Math.max(bodyStart - opening[0].length, at - 200), at)))
        && (!block.paragraph || paragraphEnd.test(text.slice(end, end + 200)))) return { start: at, end }
    }
    return null
  }
  for (const block of blocks) {
    if (!block.latex) continue
    const range = find(block, cursor) || (cursor > bodyStart ? find(block, bodyStart) : null)
    if (!range) continue
    taken.push({ ...range, block })
    cursor = range.end
  }
  taken.sort((left, right) => left.start - right.start)
  let output = ''
  let end = 0
  for (const range of taken) {
    output += `${text.slice(end, range.start)}\n\nVIETLATEXKEPT${kept.length}X\n\n`
    kept.push(range.block)
    end = range.end
  }
  return { source: output + text.slice(end), kept }
}

/** Puts the kept draft nodes back; null when a mark did not come through as a block of its own. */
export function restoreKeptBlocks(document, kept) {
  const seen = new Set()
  const visit = node => {
    if (!Array.isArray(node.content)) return node
    return { ...node, content: node.content.flatMap(child => {
      const mark = child.type === 'paragraph' && child.content?.length === 1 ? keptMark.exec(child.content[0].text || '') : null
      if (!mark || !kept[mark[1]]) return [visit(child)]
      seen.add(mark[1])
      return kept[mark[1]].nodes
    }) }
  }
  const restored = visit(document)
  return seen.size === kept.length && !JSON.stringify(restored).includes('VIETLATEXKEPT') ? restored : null
}

function groupEnd(source, start) {
  let depth = 0
  for (let index = start; index < source.length; index += 1) {
    if (source[index] === '\\') index += 1
    else if (source[index] === '{') depth += 1
    else if (source[index] === '}' && --depth === 0) return index + 1
  }
  return -1
}

// Reads `count` brace groups after a command; null when the source is unfinished.
function groupsAfter(source, start, count) {
  const groups = []
  let index = start
  while (groups.length < count) {
    while (/\s/u.test(source[index] || '')) index += 1
    const end = source[index] === '{' ? groupEnd(source, index) : -1
    if (end === -1) return null
    groups.push(source.slice(index + 1, end - 1))
    index = end
  }
  return { groups, end: index }
}

function replaceCommand(source, command, count, replace) {
  let output = ''
  let index = 0
  for (let at = source.indexOf(command); at !== -1; at = source.indexOf(command, index)) {
    const read = groupsAfter(source, at + command.length, count)
    output += source.slice(index, at) + (read ? replace(...read.groups) : command)
    index = read ? read.end : at + command.length
  }
  return output + source.slice(index)
}

// Pandoc cannot read @{}, >{} and \dimexpr widths inside column types; the draft keeps only the alignment.
function plainColumns(specification) {
  if (specification.includes('*{')) return specification
  let align = ''
  let columns = ''
  for (let index = 0; index < specification.length; index += 1) {
    const char = specification[index]
    if ('@>!<'.includes(char) && specification[index + 1] === '{') {
      const end = groupEnd(specification, index + 1)
      if (end === -1) return specification
      const inner = specification.slice(index + 1, end)
      if (char === '>') align = inner.includes('\\centering') ? 'c' : inner.includes('\\raggedleft') ? 'r' : 'l'
      index = end - 1
    } else if ('pmbX'.includes(char)) {
      columns += align || 'l'
      align = ''
      if (specification[index + 1] === '{') index = Math.max(index, groupEnd(specification, index + 1) - 1)
    } else if ('lcr'.includes(char)) { columns += align || char; align = '' }
    else if (!/[|\s]/u.test(char)) return specification
  }
  return columns || specification
}

const noteBlock = note => `\n\n\\begin{vietlatexnote}\n${note}\n\\end{vietlatexnote}\n\n`

function readableTables(source) {
  let text = source.replace(/\\begin\{longtable\}[\s\S]*?\\end\{longtable\}/gu, table => {
    const label = /\\noalign\{\\vietlatextablelabel\{(?:[^{}]|\{\})*\}\{([^{}]*)\}\}\n?/u.exec(table)
    if (!label) return table
    let caption = '', typedCaption = ''
    let body = replaceCommand(table.replace(label[0], ''), '\\caption*', 1, value => {
      const typed = /^\\begingroup ([\s\S]*)\\endgroup$/u.exec(value)
      if (typed) typedCaption = '\n\n' + typed[1] + '\n\n'
      else caption = value
      return ''
    })
    body = body.replace(/\\endfirsthead[\s\S]*?\\endhead/u, '\\endhead').replace(/\\endhead[\s\S]*?\\endlastfoot/u, '\\endhead')
      .replace(/^[ \t]*\\\\[ \t]*\n/gmu, '')
    const columns = groupsAfter(body, '\\begin{longtable}'.length, 1)
    return columns ? typedCaption + `${body.slice(0, columns.end)}\n\\caption{${caption}}\\label{${label[1]}} \\\\${body.slice(columns.end)}` : table
  })
  text = text.replace(/\\nopagebreak\n\\par\\vspace\{3pt\}\n\{\\footnotesize\\setlength\{\\parindent\}\{0pt\}([\s\S]*?)\\par\}\n\\vspace\{\\LTpost\}/gu, (_match, note) => noteBlock(note))
  // Versions 0.11.2 and 0.11.3 wrote tables in place; sources saved then keep that form.
  // A separately typed caption precedes the centering command.
  text = text.replace(/(?:\\twocolumn\[\{|\\par\\medskip\\noindent)\\begin\{minipage\}\{\\(?:text|line)width\}\n([\s\S]*?)\\end\{minipage\}(?:\}\]|\\par\\medskip)/gu, (box, body) => {
    const start = body.indexOf('\\centering\n\\vietlatextablelabel')
    return start < 0 ? box : body.slice(0, start) + '\\begin{table}\n' + body.slice(start) + '\\end{table}'
  })
  text = text.replace(/\\(begin|end)\{vietlatexwidetable\}/gu, '\\$1{table}')
  text = text.replace(/\\begin\{(table\*?)\}[\s\S]*?\\end\{\1\}/gu, table => {
    if (!table.includes('\\setbox0=\\hbox{\\begin{tabular}')) return table
    let note = '', typedCaption = ''
    const body = table
      .replace(/\\(?:begin\{minipage\}\{\\(?:text|line)width\}|end\{minipage\})\n/gu, '')
      // A caption or note typed as its own paragraph goes back to being one.
      .replace(/\\par\\vspace\{\\abovecaptionskip\}\n\\begingroup\\small ([\s\S]*?)\\par\\endgroup\n\\vspace\{\\belowcaptionskip\}\n/u, (_match, caption) => { typedCaption = `\n\n${caption}\n\n`; return '' })
      .replace(/\\noindent\\parbox\{\\vietlatextablewidth\}\{\\vspace\{3pt\}\n\\footnotesize\\noindent ([\s\S]*?)\\par\}\n/u, (_match, value) => { note = `\n\n${value}\n\n`; return '' })
      .replace(/\\vspace\{4pt\}\n/u, '')
      .replace(/\\vietlatextablelabel\{(?:[^{}]|\{\})*\}\{([^{}]*)\}/u, '\\label{$1}')
      .replace(/\\par\\vspace\{\\abovecaptionskip\}\n\{\\small ([\s\S]*?)\\par\}\n\\vspace\{\\belowcaptionskip\}/u, (_match, caption) => `\\caption{${caption}}`)
      .replace(/\\setbox0=\\hbox\{(\\begin\{tabular\}[\s\S]*?\\end\{tabular\})\}%\n[\s\S]*?\\leavevmode\\box0\\par/u, (_match, tabular) => tabular)
      .replace(/\\noindent\\parbox\{\\vietlatextablewidth\}\{\\vspace\{3pt\}\n\\footnotesize(?:\\setlength\{\\par\w+\}\{0pt\})*([\s\S]*?)\\par\}\n/u, (_match, value) => { note = noteBlock(value); return '' })
    return typedCaption + body + note
  })
  text = text.replace(/\\\\\*(?=\s)/gu, '\\\\')
  // A row colour in front of a merged cell makes Pandoc lose that cell.
  text = text.replace(/\\rowcolor(?:\[\w+\])?\{[^{}]*\}/gu, '')
  text = replaceCommand(text, '\\multicolumn', 3, (count, columns, value) => `\\multicolumn{${count}}{${plainColumns(columns)}}{${value}}`)
  for (const name of ['longtable', 'tabular']) text = replaceCommand(text, `\\begin{${name}}`, 1, columns => `\\begin{${name}}{${plainColumns(columns)}}`)
  return text
}

const codeCharacters = { textbackslash: '\\', textasciicircum: '^', textasciitilde: '~' }
function readableCode(source) {
  return source.replace(/\\begin\{quote\}\\ttfamily\\raggedright\n((?:\\mbox\{.*\}\\par\n)+)\\end\{quote\}/gu, (whole, body) => {
    const code = body.trimEnd().split('\n').map(line => line.slice('\\mbox{'.length, -'}\\par'.length)
      .replace(/\\(textbackslash|textasciicircum|textasciitilde)\{\}|\\([ #$%&_{}])/gu, (_match, name, character) => codeCharacters[name] || character)).join('\n')
    const environment = ['verbatim', 'Verbatim'].find(name => !code.includes(`\\end{${name}}`))
    return environment ? `\\begin{${environment}}\n${code}\n\\end{${environment}}` : whole
  })
}

/** Rewrites the app's own constructs into LaTeX that Pandoc reads without loss. */
export function readableLatex(source, definitions) {
  let text = String(source).replace(/\r\n/gu, '\n')
  if (text.includes(fitMathDefinition)) {
    text = replaceCommand(text.replace(fitMathDefinition, ''), '\\vietlatexfitmath', 4,
      (_reserve, left, gap, right) => left + gap + right)
  }
  text = text.replace(definitions.abstract, '').replace(wideTableDefinition, '').replace(appendixDefinition, '').replace(/^\\vietlatexappendix[ \t]*\r?\n/gmu, '')
    .replace(definitions.highlight, () => `\\newcommand{\\vietlatexhl}[2]{\\href{${HIGHLIGHT_LINK}#1}{#2}}`)
    .replace(definitions.strike, () => '\\newcommand{\\vietlatexstrike}[1]{\\sout{#1}}')
  text = text.replace(/\{\\(raggedright|centering|raggedleft)\n((?:(?!\n\n)[\s\S])*?)\\par\}(?=\n|$)/gu, (_match, align, body) => `\n\n\\begin{vietlatex${align}}\n${body}\n\\end{vietlatex${align}}\n\n`)
    .replace(/^[ \t]*\\(?:newpage|clearpage)[ \t]*$/gmu, '\n\\begin{vietlatexpagebreak}x\\end{vietlatexpagebreak}\n')
  return readableTables(readableCode(text))
}
