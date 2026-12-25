import { bibliographyStyleName, citationNumbers, citationOccurrences, isAuthorYearStyle, parseBibtex, resolveCitationStyle, stripLatex } from '../citations/Bibliography.js'
import { normalizeDocumentSpacing } from '../document/DocumentSpacing.js'
import { sanitizeSettings } from '../document/DocumentSettings.js'
import { defaultDocumentTemplate } from '../document/DocumentTemplates.js'
import { inferredHeading, textIn, normalizeDocumentHeadings } from '../document/DocumentHeadings.js'
import { isChaptered } from '../document/References.js'
import { latexEscape, ensureLatexPackage } from './LatexPrimitives.js'
import { isBibliographyHeadingNode, manualTableLabelDefinition, nodeLatex, safeLabel, strikethroughDefinition, highlightDefinition } from './LatexNodeSerializer.js'
import { curlyQuotes, withCurlyQuotes } from './TypographicQuotes.js'
import { withSymbolFallbacks } from './TextSymbols.js'
import { editorImageAnchors } from './LatexImages.js'
import { normalizeBibliographyMathNodes } from './DocumentMathNormalizer.js'

function normalizeReferenceMatch(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase('en')
    .replace(/https?:\/\/(?:dx\.)?doi\.org\//g, '')
    .replace(/^doi\s*:\s*/u, '')
    .replace(/[^a-z0-9]/g, '')
}

function manualBibliographyParagraphs(doc) {
  const matches = []
  let inBibliography = false
  for (const [index, node] of (doc?.content || []).entries()) {
    if (node.type === 'heading') {
      inBibliography = isBibliographyHeadingNode(node)
      continue
    }
    if (inBibliography && node.type === 'paragraph') {
      const text = textIn(node).trim()
      if (text) matches.push({ index, text })
    }
  }
  return matches
}

function bibliographyEntryMatchesManualText(entry, text) {
  const fields = entry?.fields || {}
  const manualText = normalizeReferenceMatch(text)
  const doi = normalizeReferenceMatch(fields.doi || fields.url || '')
  if (doi && manualText.includes(doi)) return true

  const title = normalizeReferenceMatch(stripLatex(fields.title || fields.booktitle || ''))
  const year = normalizeReferenceMatch(fields.year || fields.date || '').slice(0, 4)
  return title.length >= 12 && manualText.includes(title) && (!year || manualText.includes(year))
}
// Numeric styles get sorted, compressed ranges ([1–3]); author–year styles need their own citation package.
// Templates that already load a citation system are left alone to avoid package clashes.
function ensureCitationPackages(latex, style) {
  if (/\\(?:usepackage|RequirePackage)(?:\[[^\]]*\])?\{[^}]*\b(?:natbib|biblatex|apacite|cite)\b[^}]*\}/.test(latex)) return ensureLatexPackage(latex, 'hyperref')
  const directive = style === 'apa' ? '\\usepackage{csquotes}\n\\usepackage[backend=biber,style=apa,natbib=true]{biblatex}\n\\addbibresource{references.bib}' : style === 'authoryear' ? '\\usepackage[round]{natbib}' : '\\usepackage{cite}'
  // hyperref must load after cite/natbib/apacite.
  const hyperref = /\\(?:usepackage|RequirePackage)(?:\[[^\]]*\])?\{[^}]*\bhyperref\b/.exec(latex)
  if (hyperref) return `${latex.slice(0, hyperref.index)}${directive}\n${latex.slice(hyperref.index)}`
  return ensureLatexPackage(latex.replace(/\\begin\{document\}/i, () => `${directive}\n\\begin{document}`), 'hyperref')
}

function ensureLatexDefinition(latex, command, definition) {
  const commandPattern = new RegExp(`\\\\(?:providecommand|newcommand)\\*?\\{\\\\${command}\\}`)
  if (commandPattern.test(latex)) return latex

  const documentStart = /\\begin\{document\}/i
  const match = documentStart.exec(latex)
  if (match) return `${latex.slice(0, match.index)}${definition}\n${latex.slice(match.index)}`

  const documentClass = /\\documentclass(?:\[[^\]]*\])?\{[^}]+\}/i.exec(latex)
  if (!documentClass) return `${definition}\n${latex}`
  const insertAt = documentClass.index + documentClass[0].length
  return `${latex.slice(0, insertAt)}\n${definition}${latex.slice(insertAt)}`
}

/** The heading a template prints before the draft: dropped when the draft opens with it, unnumbered when nothing is counted. */
function fitTemplateHeading(templateSource, doc, automaticHeadings) {
  const placeholderAt = templateSource.indexOf('{{content}}')
  if (placeholderAt < 0) return templateSource
  const beforePlaceholder = templateSource.slice(0, placeholderAt)
  const sectionLine = /(?:^|\r?\n)[ \t]*(\\(chapter|section|subsection|subsubsection)(\*?)\s*\{([^{}]+)\})[ \t]*(?:\r?\n[ \t]*)*$/.exec(beforePlaceholder)
  if (!sectionLine) return templateSource
  const [, line, command, star, printed] = sectionLine
  const commandAt = beforePlaceholder.lastIndexOf(line)
  const kept = automaticHeadings || star ? templateSource
    : `${beforePlaceholder.slice(0, commandAt)}\\${command}*{${printed}}\\addcontentsline{toc}{${command}}{${printed}}${templateSource.slice(commandAt + line.length)}`

  const firstContent = (doc?.content || []).find(node => node.type !== 'paragraph' || textIn(node).trim())
  if (firstContent?.type !== 'heading') return kept
  const headingCommands = isChaptered(templateSource)
    ? { 1: 'chapter', 2: 'section', 3: 'subsection' }
    : { 1: 'section', 2: 'subsection', 3: 'subsubsection' }
  const headingText = textIn(firstContent).slice(inferredHeading(firstContent)?.prefixLength || 0).trim()
  const signature = value => value
    .replace(/\\([#$%&_{}])/g, '$1')
    .replace(/\\textasciicircum\{\}/g, '^')
    .replace(/\\textasciitilde\{\}/g, '~')
    .replace(/\\textbackslash\{\}/g, '\\')
    .replace(/\s+/g, ' ')
    .trim()
    .toLocaleLowerCase()
    // The templates print "Introduction"; a Vietnamese draft may open with the same heading.
    .replace(/^giới thiệu$/u, 'introduction')
  if (command !== headingCommands[firstContent.attrs?.level] || signature(printed) !== signature(headingText)) return kept
  return `${beforePlaceholder.slice(0, commandAt)}${templateSource.slice(placeholderAt)}`
}

function prepareManualCitationReuse(doc, bibliography, citationStyle) {
  const occurrences = citationOccurrences(doc)
  const bibliographyEntries = occurrences.length ? parseBibtex(bibliography) : []
  const bibliographyByKey = new Map(bibliographyEntries.map(entry => [entry.key, entry]))
  const citedKeys = [...new Set(occurrences.flat())]
  const emptyReuse = {
    bibliographyByKey,
    citationNumbers: citationNumbers(occurrences, bibliographyEntries, citationStyle),
    manualCitationKeys: new Set(),
    manualReferenceTargetsByKey: new Map(),
    manualReferenceTargetsByIndex: new Map(),
    reusesManualBibliography: false,
  }
  if (!isAuthorYearStyle(citationStyle) || !citedKeys.length) return emptyReuse

  const paragraphs = manualBibliographyParagraphs(doc)
  if (!paragraphs.length) return emptyReuse
  const matches = citedKeys.map(key => {
    const entry = bibliographyByKey.get(key)
    if (!entry) return null
    const paragraph = paragraphs.find(item => bibliographyEntryMatchesManualText(entry, item.text))
    return paragraph ? { key, paragraph } : null
  })
  if (matches.some(match => !match)) return emptyReuse

  const manualReferenceTargetsByKey = new Map()
  const manualReferenceTargetsByIndex = new Map()
  for (const { key, paragraph } of matches) {
    const target = `manual-ref-${safeLabel(key)}`
    manualReferenceTargetsByKey.set(key, target)
    const targets = manualReferenceTargetsByIndex.get(paragraph.index) || []
    targets.push(target)
    manualReferenceTargetsByIndex.set(paragraph.index, targets)
  }
  return {
    ...emptyReuse,
    manualCitationKeys: new Set(citedKeys),
    manualReferenceTargetsByKey,
    manualReferenceTargetsByIndex,
    reusesManualBibliography: true,
  }
}

// While the document is built, each non-empty block starts with one private-use
// character holding its index. Removing them leaves the same LaTeX and tells
// which line every draft block starts on.
const BLOCK_MARK = 0xF0000
const BLOCK_MARK_LIMIT = 0xFFFD
const BLOCK_MARKS = /[\u{F0000}-\u{FFFFD}]/gu

function takeBlockLines(marked) {
  const lines = []
  let line = 1, from = 0
  for (const match of marked.matchAll(BLOCK_MARKS)) {
    for (let at = marked.indexOf('\n', from); at !== -1 && at < match.index; at = marked.indexOf('\n', at + 1)) line += 1
    from = match.index
    const index = match[0].codePointAt(0) - BLOCK_MARK
    lines[index] ??= line
  }
  return lines
}

export const abstractDefinition = String.raw`% Center the abstract heading and indent the justified body independently of surrounding alignment.
\makeatletter
\@ifundefined{abstract}{\newenvironment{abstract}{}{}}{}
\makeatother
\renewenvironment{abstract}{\par\begin{center}\normalfont\bfseries Abstract\end{center}\begin{quotation}\normalfont\leftskip=0pt\rightskip=0pt\parfillskip=0pt plus 1fil\parindent=1.5em\ignorespaces}{\par\end{quotation}\ignorespacesafterend}`

// Heading repair may split one draft block in two; map each result back to the draft.
function draftBlockIndexes(source, normalized) {
  if (source.length === normalized.length) return null
  return source.flatMap((node, index) => normalizeDocumentHeadings({ type: 'doc', content: [node] }).content.map(() => index))
}

export function toLatex(doc, title, templateSource = defaultDocumentTemplate, documentSettings = {}) {
  const settings = sanitizeSettings(documentSettings)
  const source = String(templateSource || defaultDocumentTemplate)
  const chaptered = isChaptered(source)
  const citationStyle = resolveCitationStyle(settings.citationStyle, source)
  const spaced = withCurlyQuotes(normalizeBibliographyMathNodes(normalizeDocumentSpacing(doc)))
  const normalized = normalizeDocumentHeadings(spaced)
  const blocks = normalized?.content || []
  const draftIndexes = draftBlockIndexes(spaced?.content || [], blocks)
  const hasCitations = citationOccurrences(normalized).some(keys => keys.length > 0)
  const manualCitationReuse = prepareManualCitationReuse(normalized, settings.bibliography, citationStyle)
  const context = { images: [], settings, citationStyle, ieee: source.includes('IEEEtran'), twoColumn: /IEEEtran|twocolumn/.test(source), chaptered, tableIndex: 0, tableLabels: new Set(), ...manualCitationReuse }
  const needsAutomaticBibliography = Boolean(settings.bibliography.trim() && hasCitations && !context.reusesManualBibliography)
  let inManualBibliography = false
  const pieces = blocks.map((node, index) => {
    if (node.type === 'heading') {
      inManualBibliography = isBibliographyHeadingNode(node)
      if (needsAutomaticBibliography && inManualBibliography) return ''
    }
    if (needsAutomaticBibliography && inManualBibliography) return ''
    const anchors = (context.manualReferenceTargetsByIndex.get(index) || [])
      .map(target => `\\hypertarget{${target}}{}`)
      .join('')
    const rendered = anchors + nodeLatex(node, context)
    if (inManualBibliography && node.type === 'paragraph' && textIn(node).trim()) {
      return `\\begin{samepage}\n${rendered.trim()}\n\\par\n\\end{samepage}\n`
    }
    return rendered
  })
  // Text that already uses these characters keeps them; it just gets no line map.
  const markable = blocks.length <= BLOCK_MARK_LIMIT && (!draftIndexes || draftIndexes.length === blocks.length)
    && ![source, title, settings.author, settings.date, settings.abstract, ...pieces].some(text => String(text ?? '').search(BLOCK_MARKS) !== -1)
  const body = (markable
    ? pieces.map((piece, index) => piece.trim() ? String.fromCodePoint(BLOCK_MARK + (draftIndexes ? draftIndexes[index] : index)) + piece : piece)
    : pieces).join('')
    .replace(/(?:[\t ]*\r?\n){3,}/g, '\n\n')
    .trim()
  let template = fitTemplateHeading(source, normalized, settings.automaticHeadings)
  if (settings.abstractEnabled && !template.includes('{{abstract}}')) {
    if (/\\begin\{abstract\}[\s\S]*?\\end\{abstract\}/.test(template)) template = template.replace(/\\begin\{abstract\}[\s\S]*?\\end\{abstract\}/, '{{abstract}}')
    else if (/\\maketitle\b/.test(template)) template = template.replace(/\\maketitle\b/, '\\maketitle\n{{abstract}}')
    else template = template.replace('{{content}}', '{{abstract}}\n{{content}}')
  }
  const abstractText = curlyQuotes(settings.abstract).split(/\n\s*\n/u).map(paragraph => latexEscape(paragraph.replace(/\s+/gu, ' ').trim())).join('\n\n')
  const values = {
    ...settings,
    title: latexEscape(curlyQuotes(title)),
    content: body,
    author: latexEscape(settings.author),
    date: latexEscape(settings.date),
    abstract: settings.abstractEnabled ? `\\begin{abstract}\n${abstractText}\n\\end{abstract}` : '',
    toc: settings.tableOfContents ? '\\tableofcontents\\newpage' : '',
  }
  let latex = template.replace(/\{\{([^{}]+)\}\}/g, (placeholder, key) =>
    Object.prototype.hasOwnProperty.call(values, key) ? String(values[key]) : placeholder,
  )
  if (settings.abstractEnabled) {
    latex = latex.replace(/\\begin\{document\}/, () => `${abstractDefinition}\n\\begin{document}`)
  }
  if (/\\(?:includegraphics|resizebox)\b/.test(latex)) latex = ensureLatexPackage(latex, 'graphicx')
  if (/\\(?:href|hyperlink|hypertarget|url|nolinkurl|ref|label|vietlatextablelabel|cite\w*)\b/.test(latex)) {
    latex = ensureLatexPackage(latex, 'hyperref')
    if (!/\\hypersetup\s*\{[^}]*\b(?:pdfborder|colorlinks)\s*=/is.test(latex)) {
      latex = latex.replace(/\\begin\{document\}/i, '\\hypersetup{pdfborder={0 0 0}}\n\\begin{document}')
    }
  }
  if (/\\nolinkurl\s*\{/.test(latex)) {
    latex = ensureLatexPackage(latex, 'url')
    if (!/\\urlstyle\s*\{/i.test(latex)) latex = latex.replace(/\\begin\{document\}/i, '\\urlstyle{rm}\n\\begin{document}')
  }
  if (/\\(?:toprule|midrule|bottomrule)\b/.test(latex)) latex = ensureLatexPackage(latex, 'booktabs')
  if (/\\(?:toprule|midrule|bottomrule|arraybackslash|extrarowheight)\b/.test(latex)) latex = ensureLatexPackage(latex, 'array')
  if (/\\rowcolor\b/.test(latex)) {
    latex = ensureLatexPackage(latex, 'xcolor')
    latex = ensureLatexPackage(latex, 'colortbl')
  }
  if (/\\begin\{longtable\}/.test(latex)) latex = ensureLatexPackage(latex, 'longtable')
  if (/\\vietlatextablelabel\s*\{/.test(latex)) latex = ensureLatexDefinition(latex, 'vietlatextablelabel', manualTableLabelDefinition)
  if (/\\multirow\b/.test(latex)) latex = ensureLatexPackage(latex, 'multirow')
  if (needsAutomaticBibliography) {
    latex = latex.replace(/\\end\{document\}/, () => citationStyle === 'apa' ? '\\printbibliography\n\\end{document}' : `\\bibliographystyle{${bibliographyStyleName(citationStyle)}}\n\\bibliography{references}\n\\end{document}`)
    latex = ensureCitationPackages(latex, citationStyle)
  }
  if (/\\vietlatexstrike\s*\{/.test(latex)) latex = ensureLatexDefinition(latex, 'vietlatexstrike', strikethroughDefinition)
  if (/\\(?:textcolor|vietlatexhl)\b/.test(latex)) latex = ensureLatexPackage(latex, 'xcolor')
  if (/\\vietlatexhl\s*\{/.test(latex)) latex = ensureLatexDefinition(latex, 'vietlatexhl', highlightDefinition)
  latex = withSymbolFallbacks(latex, needsAutomaticBibliography ? settings.bibliography : '')
  // Each block with the LaTeX it became, so an edited source can give untouched blocks back as they were.
  const sourceBlocks = []
  pieces.forEach((piece, index) => {
    const node = draftIndexes ? blocks[index] : doc.content[index]
    if (piece.trim()) sourceBlocks.push({ latex: piece.replace(/(?:[\t ]*\r?\n){3,}/g, '\n\n').trim(), paragraph: piece.endsWith('\n\n'), nodes: [node] })
    // A typed reference list that gives way to the BibTeX one prints nothing but stays in the draft.
    else if (sourceBlocks.length && textIn(node).trim()) sourceBlocks.at(-1).nodes.push(node)
  })
  const blockLines = markable ? takeBlockLines(latex) : null
  if (markable) latex = latex.replace(BLOCK_MARKS, '')
  return { latex, blockLines, sourceBlocks, images: context.images, imageAnchors: editorImageAnchors(normalized) }
}
