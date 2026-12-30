import { citationKeys, citationLabel, isAuthorYearStyle, shortAuthors } from '../citations/Bibliography.js'
import { normalizeTextColor } from '../document/RichTextFormats.js'
import { tableNoteContent } from '../tables/TableNoteContent.js'
import { textIn, inferredHeading, withoutPrefix } from '../document/DocumentHeadings.js'
import { imageLatex } from './LatexImages.js'
import { fitDisplayMath } from './DisplayMath.js'
import { latexEscape } from './LatexPrimitives.js'
import { renderLatexTable } from './LatexTables.js'
import { imageSource } from '../workspace/StoredFiles.js'
import { curlyQuotes } from './TypographicQuotes.js'

// Table captions, notes and footnotes are plain text in which `$…$` marks inline math, as
// typed in the draft ("$5 and $10" stays text). Math with unbalanced braces or
// parameter/comment characters stays escaped so it cannot break the argument.
function latexTextWithMath(value = '') {
  return curlyQuotes(value).split(/(\$(?![\s$])[^$\n]*?[^\s\\$]\$(?!\d)|\$[^\s$\\]\$(?!\d))/u).map(part => {
    const math = /^\$([^$\n]+)\$$/u.exec(part)?.[1]
    if (!math || /[#%]/u.test(math)) return latexEscape(part)
    let depth = 0
    for (const brace of math.replace(/\\[{}]/gu, '').replace(/[^{}]/gu, '')) {
      depth += brace === '{' ? 1 : -1
      if (depth < 0) break
    }
    return depth === 0 ? `$${math}$` : latexEscape(part)
  }).join('')
}
// A note that already starts with its own label ("Ghi chú:", "Nguồn:") keeps it.
function tableNoteLatex(note) {
  const text = curlyQuotes(note || '').replace(/\s+/gu, ' ').trim()
  if (!text) return ''
  const labelMatch = /^([^\s:$\\]{1,15}(?: [^\s:$\\]{1,15}){0,2}):(?!\d|\/\/)\s*/u.exec(text)
  const label = labelMatch && /\p{L}/u.test(labelMatch[1]) ? labelMatch : null
  const content = value => tableNoteContent(value).map(node => node.type === 'inlineMath' ? `$${node.attrs.latex}$` : latexEscape(node.text)).join('')
  return label
    ? `\\textit{${latexEscape(label[1])}:} ${content(text.slice(label[0].length))}`
    : `\\textit{Note:} ${content(text)}`
}
export const manualTableLabelDefinition = String.raw`\makeatletter
\providecommand{\vietlatextablelabel}[2]{\phantomsection\def\@currentlabel{#1}\label{#2}}
\makeatother`
export const highlightDefinition = String.raw`\providecommand{\vietlatexhl}[2]{{\setlength{\fboxsep}{0.5pt}\colorbox[HTML]{#1}{\strut #2}}}`
function latexHexColor(value) { return /^#[0-9a-f]{6}$/i.test(value || '') ? value.slice(1).toUpperCase() : '' }
function latexFontSize(value) {
  const size = /^(\d{1,2})pt$/.exec(value || '')?.[1]
  return size && Number(size) >= 6 && Number(size) <= 72 ? Number(size) : 0
}
export function safeLabel(value) { return String(value || '').replace(/[^A-Za-z0-9:._-]/g, '').slice(0, 100) }
function underlinedBreakableUrl(value) {
  const segments = String(value || '').split(/(?<=[/._:-])/u).filter(Boolean)
  return segments.map((segment, index) => `\\underline{\\nolinkurl{${segment}}}${index < segments.length - 1 ? '\\allowbreak' : ''}`).join('')
}
export const strikethroughDefinition = String.raw`\providecommand{\vietlatexstrike}[1]{%
  \begingroup
  \settowidth{\dimen0}{#1}%
  \rlap{\raisebox{.45ex}{\rule{\dimen0}{.4pt}}}#1%
  \endgroup
}`

function citationPartLatex(part, mode, context) {
  const keys = citationKeys(part?.key)
  if (!keys.length) return latexEscape(part?.suffixText || '')
  let citation
  if (keys.every(key => context.manualCitationKeys?.has(key))) {
    const label = citationLabel(keys, context.citationNumbers, context.bibliographyByKey, context.citationStyle, mode)
    const target = keys.length === 1 ? context.manualReferenceTargetsByKey?.get(keys[0]) : ''
    citation = target ? `\\hyperlink{${target}}{${latexEscape(label)}}` : latexEscape(label)
  } else if (mode === 'narrative') {
    if (isAuthorYearStyle(context.citationStyle)) citation = `\\citet{${keys.join(',')}}`
    else citation = keys.map(key => `${latexEscape(shortAuthors(context.bibliographyByKey?.get(key), 'and') || key)} \\cite{${key}}`).join('; ')
  } else {
    citation = `${isAuthorYearStyle(context.citationStyle) ? '\\citep' : '\\cite'}{${keys.join(',')}}`
  }
  return `${latexEscape(part?.separatorBefore || '')}${citation}${latexEscape(part?.suffixText || '')}`
}

function citationPartsForLatex(node) {
  const sourceParts = node.attrs?.sourceParts
  if (!Array.isArray(sourceParts) || !sourceParts.length) return [{ key: node.attrs?.key }]
  const keys = citationKeys(node.attrs?.key)
  const partKeys = sourceParts.map(part => citationKeys(part?.key))
  const keySet = new Set(keys)
  const covered = new Set(partKeys.flat())
  if (partKeys.every(list => list.length && list.every(key => keySet.has(key))) && covered.size === keySet.size) {
    return sourceParts.map((part, index) => ({ ...part, key: partKeys[index].join(',') }))
  }
  let cursor = 0
  return sourceParts.map((part, index) => {
    const oldCount = citationKeys(part?.key).length
    const count = index === sourceParts.length - 1 ? keys.length - cursor : Math.min(oldCount, keys.length - cursor)
    const key = keys.slice(cursor, cursor + count).join(',')
    cursor += count
    return { ...part, key }
  })
}

export function nodeLatex(node, context = { images: [] }) {
  if (!node) return ''

  if (node.type === 'text') {
    const marks = node.marks || []
    const bareUrlMark = marks.find(mark => mark.type === 'link' && /^https?:/i.test(mark.attrs?.href || '') && String(node.text || '').trim() === mark.attrs.href)
    const underlinedBareUrl = bareUrlMark && marks.some(mark => mark.type === 'underline')
    // The URL text is read inside \href's argument, where a raw % comments out
    // the rest of the line and # is a parameter token; hyperref prints \% and \#.
    const rawBareUrl = bareUrlMark ? String(bareUrlMark.attrs.href).replace(/[\\{}\r\n]/g, '').replace(/[%#]/g, character => `\\${character}`) : ''
    let text = bareUrlMark
      ? `${latexEscape(node.text.match(/^\s*/u)[0])}${underlinedBareUrl ? underlinedBreakableUrl(rawBareUrl) : `\\nolinkurl{${rawBareUrl}}`}${latexEscape(node.text.match(/\s*$/u)[0])}`
      : latexEscape(node.text)
    // Highlight wraps each word so the colored boxes can still break lines.
    const highlight = marks.find(mark => mark.type === 'highlight')
    if (highlight) {
      const color = latexHexColor(highlight.attrs?.color) || 'FFF59D'
      text = text.split(/( +)/).map(part => part.trim() ? String.raw`\vietlatexhl{${color}}{${part}}` : part).join('')
    }
    for (const mark of marks) {
      if (mark.type === 'underline' && bareUrlMark) continue
      if (mark.type === 'bold') text = String.raw`\textbf{${text}}`
      else if (mark.type === 'italic') text = String.raw`\textit{${text}}`
      else if (mark.type === 'strike') text = String.raw`\vietlatexstrike{${text}}`
      else if (mark.type === 'code') text = String.raw`\texttt{${text}}`
      else if (mark.type === 'underline') text = String.raw`\underline{${text}}`
      else if (mark.type === 'superscript') text = String.raw`\textsuperscript{${text}}`
      else if (mark.type === 'subscript') text = String.raw`\textsubscript{${text}}`
      else if (mark.type === 'textStyle') {
        const color = latexHexColor(normalizeTextColor(mark.attrs?.color))
        if (color) text = String.raw`\textcolor[HTML]{${color}}{${text}}`
        const size = latexFontSize(mark.attrs?.fontSize)
        if (size) text = String.raw`{\fontsize{${size}pt}{${(size * 1.2).toFixed(1)}pt}\selectfont ${text}}`
      }
      else if (mark.type === 'link' && /^(https?:|mailto:)/i.test(mark.attrs?.href || '')) {
        const rawHref = String(mark.attrs.href).replace(/[\\{}\r\n]/g, '')
        const href = rawHref.replace(/\$/g, '%24').replace(/[%#&_]/g, character => `\\${character}`)
        text = `\\href{${href}}{${text}}`
      }
    }
    return text
  }

  if (node.type === 'inlineMath') return String(node.attrs?.latex || '').trim() ? `$${node.attrs.latex}$` : ''
  if (node.type === 'blockMath') {
    const latex = String(node.attrs?.latex || '').replace(/\r?\n(?:[\t ]*\r?\n)+/g, '\n').trim()
    if (!latex) return ''
    const label = safeLabel(node.attrs?.label)
    const numbered = context.settings?.numberedEquations || label
    const display = context.twoColumn ? fitDisplayMath(latex, numbered) : latex
    if (numbered) return `\\begin{equation}${label ? `\\label{${label}}` : ''}\n${display}\n\\end{equation}\n`
    return `\\[\n${display}\n\\]`
  }
  if (node.type === 'citation') {
    return citationPartsForLatex(node).map(part => citationPartLatex(part, node.attrs?.mode, context)).join('')
  }
  if (node.type === 'crossReference') return `\\ref{${safeLabel(node.attrs?.target)}}`
  if (node.type === 'footnote') return `${context.inHeading ? '\\protect' : ''}\\footnote{${latexTextWithMath(node.attrs?.text)}}`
  if (node.type === 'codeBlock') return `\\begin{quote}\\ttfamily\\raggedright\n${textIn(node).split('\n').map(line => `\\mbox{${latexEscape(line).replace(/ /g, '\\ ').replace(/\t/g, '\\ \\ \\ \\ ')}}\\par`).join('\n')}\n\\end{quote}\n`

  if (node.type === 'imageBlock') {
    const image = imageSource(node.attrs?.src)
    if (!image) return ''

    const extension = image.mime === 'png' ? 'png' : 'jpg'
    const filename = `image-${context.images.length + 1}.${extension}`
    const caption = String(node.attrs?.caption || '').replace(/\s+/gu, ' ').trim()
    const label = safeLabel(node.attrs?.label)
    context.images.push({ filename, data: image.data, ...(caption ? { caption } : {}), ...(label ? { label } : {}) })
    const { graphic, captionLine } = imageLatex({ filename, caption, label })
    return context.inTable ? `{${graphic}${captionLine}}` : String.raw`\begin{center}
${graphic}${captionLine}
\end{center}

`
  }

  const children = Array.isArray(node.content) ? node.content : []
  const inner = ['bulletList', 'orderedList', 'table', 'heading'].includes(node.type)
    ? ''
    : children.map(child => nodeLatex(child, context)).join('')

  switch (node.type) {
    case 'paragraph':
    {
      const alignment = { left: '\\raggedright', center: '\\centering', right: '\\raggedleft' }[node.attrs?.textAlign]
      return context.inTable ? `${inner}\\par ` : alignment ? `{${alignment}\n${inner}\\par}\n` : `${inner}\n\n`
    }
    case 'heading': {
      const commands = context.chaptered
        ? { 1: 'chapter', 2: 'section', 3: 'subsection' }
        : { 1: 'section', 2: 'subsection', 3: 'subsubsection' }
      const inferred = inferredHeading(node)
      const isBibliographyHeading = isBibliographyHeadingNode(node)
      const isAppendix = isAppendixHeadingNode(node)
      const keepLiteralNumber = inferred?.kind === 'numbered'
        && (context.ieee || !inferred.automaticNumbering || inferred.depth > 3 || isBibliographyHeading || isAppendix)
      const baseCommand = commands[node.attrs?.level] || 'paragraph'
      const automatic = context.settings?.automaticHeadings !== false
      const unnumbered = isAppendix || keepLiteralNumber || (inferred?.kind !== 'numbered' && !automatic)
      const command = isBibliographyHeading || unnumbered
        ? `${isBibliographyHeading ? (context.chaptered ? 'chapter' : 'section') : baseCommand}*`
        : baseCommand
      const headingContent = inferred?.kind === 'numbered' && !keepLiteralNumber
        ? withoutPrefix(children, inferred.prefixLength)
        : children
      const headingText = headingContent.map(child => nodeLatex(child, { ...context, inHeading: true })).join('')
      // An isolated tab may start at 3.1.1 without containing its parent headings.
      // Seed every explicit counter, then let the heading command advance its own.
      // IEEE prints the typed number itself; the headings counted after it still go on from there.
      const countsOn = context.ieee && automatic && inferred?.automaticNumbering && inferred.depth <= 3
      const seeds = !inferred?.numbers || isBibliographyHeading || isAppendix ? []
        : !keepLiteralNumber ? inferred.numbers.map((number, index) => number - (index === inferred.numbers.length - 1 ? 1 : 0))
          : countsOn ? [0, 1, 2].map(index => inferred.numbers[index] || 0) : []
      const counters = seeds.map((number, index) => `\\setcounter{${commands[index + 1]}}{${number}}\n`).join('')
      const hasFootnote = headingContent.some(child => child.type === 'footnote')
      const shortText = hasFootnote ? headingContent.filter(child => child.type !== 'footnote').map(child => nodeLatex(child, { ...context, inHeading: true })).join('') : headingText
      const tocEntry = unnumbered && !isBibliographyHeading ? `\\addcontentsline{toc}{${baseCommand}}{${shortText}}` : ''
      const shortArgument = hasFootnote && !command.endsWith('*') ? `[${shortText}]` : ''
      const label = safeLabel(node.attrs?.label)
      const anchor = !label ? '' : unnumbered
        ? `\\vietlatextablelabel{${inferred?.numbers?.join('.') || latexEscape(textIn(node))}}{${label}}`
        : `\\label{${label}}`
      return (isAppendix && automatic ? '\\vietlatexappendix\n' : counters) + '\\' + command + `${shortArgument}{${headingText}}${tocEntry}${anchor}\n\n`
    }
    case 'bulletList':
      return String.raw`\begin{itemize}
${children.map(child => nodeLatex(child, context)).join('')}\end{itemize}
`
    case 'orderedList': {
      const enumDepth = Math.min(4, (context.enumDepth || 0) + 1)
      const counter = ['enumi', 'enumii', 'enumiii', 'enumiv'][enumDepth - 1]
      const listContext = { ...context, enumDepth }
      return String.raw`\begin{enumerate}
${node.attrs?.start > 1 ? `\\setcounter{${counter}}{${Math.min(9999, Math.floor(node.attrs.start) - 1)}}\n` : ''}${children.map(child => nodeLatex(child, listContext)).join('')}\end{enumerate}
`
    }
    case 'listItem':
      // An item without text would hand its bullet to the paragraph after the list.
      return String.raw`\item\relax ` + (inner.trim() ? inner : '\\leavevmode\n\n')
    case 'blockquote':
      return String.raw`\begin{quote}
${inner}\end{quote}
`
    case 'table': {
      return renderLatexTable(node, context, tableRenderers)
    }
    case 'tableHeader': {
      const text = inner.trim().replace(/\\par\s*$/, '')
      return context.tableHeaderPlain ? text : String.raw`\textbf{${text}}`
    }
    case 'tableCell':
      return inner
    case 'hardBreak':
      return context.inHeading ? ' ' : String.raw`\leavevmode\newline ` + '\n'
    case 'pageBreak':
      // In two columns \newpage only ends the column.
      return context.inTable ? '' : `${context.twoColumn ? '\\clearpage' : '\\newpage'}\n\n`
    case 'horizontalRule':
      return String.raw`\hrule` + '\n'
    default:
      return inner
  }
}

function plainHeadingText(node) {
  return textIn(node)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase('en')
    .replace(/^(?:chapter|section)\s+\d+(?:\.\d+)*\.?\s+/u, '')
    .replace(/^\d+(?:\.\d+)*\.?\s+/u, '')
    .replace(/\s+/g, ' ')
    .trim()
}

export function isBibliographyHeadingNode(node) {
  return /^(?:references?|reference list|list of references|bibliography|bibliographies|works cited|literature cited|tai lieu tham khao|danh muc tai lieu tham khao|thu muc tai lieu tham khao)$/u.test(plainHeadingText(node))
}

/** "Appendix", "Appendix B" or "Phụ lục 1. Bảng hỏi", which count no section of the text. */
export function isAppendixHeadingNode(node) {
  return /^(?:appendix|appendices|phu luc)(?:\s+(?:[a-z]|\d{1,2})(?:\s.*)?)?(?:\s*[.:–—-].*)?$/u.test(plainHeadingText(node))
}

// Sections after the appendix heading are lettered; those right under it have no
// section number of their own to show.
export const appendixDefinition = String.raw`% Letter the sections of the appendix.
\makeatletter
\newcommand{\vietlatexappendix}{%
  \@ifundefined{c@chapter}{\def\vietlatex@top{section}\def\vietlatex@sub{subsection}}{\def\vietlatex@top{chapter}\def\vietlatex@sub{section}}%
  \setcounter{\vietlatex@top}{0}\setcounter{\vietlatex@sub}{0}%
  \expandafter\gdef\csname the\vietlatex@top\endcsname{\@Alph{\csname c@\vietlatex@top\endcsname}}%
  \expandafter\gdef\csname theH\vietlatex@top\endcsname{appendix.\number\csname c@\vietlatex@top\endcsname}%
  \expandafter\let\expandafter\vietlatex@number\csname the\vietlatex@sub\endcsname
  \expandafter\gdef\csname the\vietlatex@sub\endcsname{\ifnum\csname c@\vietlatex@top\endcsname=0 \@Alph{\csname c@\vietlatex@sub\endcsname}\else\vietlatex@number\fi}}
\makeatother`

// LaTeX of one table as it will be compiled (one-column layout); used by the
// table library preview.
const tableRenderers = {nodeLatex, latexTextWithMath, tableNoteLatex, safeLabel}

export function tableLatexPreview(table) {
  if (table?.type !== 'table') return ''
  return renderLatexTable(table, { images: [], tableIndex: 0, tableLabels: new Set() }, tableRenderers).trim()
}

