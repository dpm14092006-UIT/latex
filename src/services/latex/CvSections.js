// Shows and hides whole sections of a hand-written CV without losing them:
// a hidden section stays in the source as marked comment lines.
const MARK = '%[ẩn] '
const HEADING = /^\s*\\(?!sub)[a-zA-Z]*section\*?\s*(?:\[[^\]]*\]\s*)?\{/iu
const ENVIRONMENT = /^\s*\\begin\{[a-zA-Z]*section\*?\}\s*\{/iu
const FILE = /^\s*\\(?:input|include)\{/u
// Page and column commands belong to the layout, not to the section above them.
const LAYOUT = /\\(?:switchcolumn|columnbreak|newpage|clearpage|pagebreak)\b|\\end\{document\}/u

const unmark = line => line.startsWith(MARK) ? line.slice(MARK.length) : line
const withoutComment = line => line.replace(/(^|[^\\])((?:\\\\)*)%.*$/u, '$1$2')

function titleOf(line) {
  // \begin{rSection}{Title}: the first group is the environment name.
  const start = line.indexOf('{', ENVIRONMENT.test(line) ? line.indexOf('}') : 0)
  let depth = 0, end = start
  for (; end < line.length; end += 1) {
    if (line[end] === '{') depth += 1
    if (line[end] === '}' && --depth === 0) break
  }
  const title = line.slice(start + 1, end).replace(/\\[a-zA-Z]+\*?/gu, ' ').replace(/[{}\\]/gu, '').replace(/\s+/gu, ' ').trim()
  return FILE.test(line) ? title.split('/').pop().replace(/\.tex$/iu, '') : title
}

function scan(latex) {
  const lines = latex.split('\n'), code = lines.map(line => withoutComment(unmark(line)))
  const first = code.findIndex(line => line.includes('\\begin{document}')) + 1
  const headed = first > 0 && code.slice(first).some(line => HEADING.test(line) || ENVIRONMENT.test(line))
  const starts = line => headed ? HEADING.test(line) || ENVIRONMENT.test(line) : FILE.test(line)
  const sections = []
  let index = first || lines.length
  while (index < lines.length) {
    if (!starts(code[index])) { index += 1; continue }
    const start = index, hidden = lines[start].startsWith(MARK)
    let environments = 0, braces = 0, end = start
    for (; index < lines.length; index += 1) {
      const line = code[index]
      if (index > start && starts(line) || hidden !== lines[index].startsWith(MARK)) break
      if (!environments && LAYOUT.test(line)) break
      const plain = line.replace(/\\[{}]/gu, '')
      environments += (line.match(/\\begin\{/gu) || []).length - (line.match(/\\end\{/gu) || []).length
      braces += (plain.match(/\{/gu) || []).length - (plain.match(/\}/gu) || []).length
      // The end of a surrounding column or group is not part of this section.
      if (environments < 0 || braces < 0) break
      if (!environments && !braces) end = index + 1
    }
    if (index === start) index += 1
    if (end > start) sections.push({ title: titleOf(code[start]) || `Mục ${sections.length + 1}`, hidden, start, end })
  }
  return { lines, sections }
}

/** Sections in reading order: { title, hidden }. */
export const cvSections = latex => scan(latex).sections.map(({ title, hidden }) => ({ title, hidden }))

/** The same source with exactly the sections at these positions hidden. */
export function hideCvSections(latex, hiddenIndexes) {
  const { lines, sections } = scan(latex)
  const wanted = new Set(hiddenIndexes)
  sections.forEach(({ start, end, hidden }, index) => {
    if (hidden === wanted.has(index)) return
    for (let line = start; line < end; line += 1) lines[line] = hidden ? unmark(lines[line]) : MARK + lines[line]
  })
  return lines.join('\n')
}

/** What actually reaches the PDF, for comparing two versions. */
export const visibleCvSource = latex => latex.split('\n').filter(line => !line.startsWith(MARK)).join('\n')
