import { latexEscape, ensureLatexPackage } from './LatexPrimitives.js'
import { figureCaptionParts } from '../document/References.js'
import { foldSearchText } from '../editing/TextSearch.js'
const editorImageStart = '%<vietlatex:editor-image:start>'
const editorImageEnd = '%<vietlatex:editor-image:end>'
const legacyEditorImagesStart = '%<vietlatex:editor-images:start>'
const legacyEditorImagesEnd = '%<vietlatex:editor-images:end>'
const validImageData = /^data:image\/(?:png|jpeg);base64,[A-Za-z0-9+/=]+$/u
const blockNodeTypes = new Set(['paragraph', 'heading', 'listItem', 'blockquote', 'tableCell', 'tableHeader'])

/** A picture and its caption. A label stands for the number its author wrote in the caption, as it does for tables. */
export function imageLatex({ filename, caption, label }) {
  const anchor = label ? `\\vietlatextablelabel{${latexEscape(figureCaptionParts(caption).number || '??')}}{${label}}` : ''
  return {
    graphic: `${anchor}\\includegraphics[width=0.9\\linewidth,keepaspectratio]{${filename}}`,
    captionLine: caption ? `\n\\par\\small\\textit{${latexEscape(caption)}}` : '',
  }
}

function collectImageTextSegments(node, segments) {
  if (!node) return
  if (node.type === 'imageBlock') {
    if (validImageData.test(String(node.attrs?.src || ''))) segments.push({ type: 'image' })
    return
  }
  if (node.type === 'text') {
    segments.push({ type: 'text', value: node.text || '' })
    return
  }

  const isBlock = blockNodeTypes.has(node.type)
  if (isBlock) segments.push({ type: 'text', value: ' ' })
  for (const child of node.content || []) collectImageTextSegments(child, segments)
  if (isBlock) segments.push({ type: 'text', value: ' ' })
}

export function editorImageAnchors(doc) {
  const segments = []
  collectImageTextSegments(doc, segments)
  return segments.flatMap((segment, index) => {
    if (segment.type !== 'image') return []
    const textAt = at => segments[at].type === 'text' ? segments[at].value : ' '
    let beforeText = '', afterText = ''
    for (let at = index - 1; at >= 0 && beforeText.length < 500; at--) beforeText = textAt(at) + beforeText
    for (let at = index + 1; at < segments.length && afterText.length < 500; at++) afterText += textAt(at)
    return [{ beforeText: beforeText.slice(-500), afterText: afterText.slice(0, 500) }]
  })
}

function skipLatexGroup(source, index, opening = '{', closing = '}') {
  while (/\s/u.test(source[index] || '')) index++
  if (source[index] !== opening) return index
  let depth = 0
  for (; index < source.length; index++) {
    if (source[index] === '\\') { index++; continue }
    if (source[index] === opening) depth++
    else if (source[index] === closing && --depth === 0) return index + 1
  }
  return index
}

const latexCommandsWithoutVisibleArguments = new Set([
  'begin', 'end', 'usepackage', 'RequirePackage', 'documentclass', 'title', 'author', 'date',
  'includegraphics', 'graphicspath', 'label', 'ref', 'pageref', 'cite', 'citep', 'citet',
  'bibliography', 'bibliographystyle', 'addbibresource', 'printbibliography', 'input', 'include', 'setlength', 'addtolength',
  'vspace', 'hspace', 'raisebox', 'rule', 'color', 'textcolor',
  'url', 'geometry', 'fontsize', 'selectlanguage',
])

function latexVisibleTokens(source) {
  const chars = []
  const offsets = []
  const append = (value, offset) => {
    for (let index = 0; index < value.length; index++) {
      chars.push(value[index])
      offsets.push(offset + index)
    }
  }

  for (let index = 0; index < source.length;) {
    const char = source[index]
    if (char === '%') {
      while (index < source.length && source[index] !== '\n') index++
      append(' ', index)
      continue
    }
    if (char === '\\') {
      const next = source[index + 1] || ''
      if (next === '\\') {
        append(' ', index)
        index += 2
        continue
      }
      if (/[A-Za-z@]/u.test(next)) {
        const commandMatch = /^[A-Za-z@]+/u.exec(source.slice(index + 1))
        const command = commandMatch?.[0] || ''
        index += command.length + 1
        if (['par', 'newline', 'linebreak', 'item'].includes(command)) append(' ', index)
        if (command === 'href') {
          index = skipLatexGroup(source, index)
          append(' ', index)
          continue
        }
        if (latexCommandsWithoutVisibleArguments.has(command)) {
          index = skipLatexGroup(source, index, '[', ']')
          index = skipLatexGroup(source, index)
          append(' ', index)
        }
        continue
      }
      if ('#$%&_{}'.includes(next)) append(next, index + 1)
      else append(' ', index)
      index += 2
      continue
    }
    if (char === '{' || char === '}') { index++; continue }
    if (char === '$') { append(' ', index); index++; continue }
    if (char === '~') { append(' ', index); index++; continue }
    append(char, index)
    index++
  }

  const text = chars.join('')
  const tokens = []
  for (const match of text.matchAll(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu)) {
    const start = match.index
    const end = start + match[0].length
    tokens.push({
      value: foldSearchText(match[0]),
      start: offsets[start],
      end: offsets[end - 1] + 1,
    })
  }
  return tokens
}

function anchorWords(value) {
  return [...String(value || '').matchAll(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu)]
    .map(match => foldSearchText(match[0]))
}

function findAnchorToken(tokens, words, side, afterToken = -1) {
  if (!words.length) return null
  const minimum = words.length >= 4 ? 4 : words.length
  for (let length = Math.min(10, words.length); length >= minimum; length--) {
    const sequence = side === 'before' ? words.slice(-length) : words.slice(0, length)
    const matches = []
    for (let start = 0; start <= tokens.length - sequence.length; start++) {
      if (start <= afterToken) continue
      if (sequence.every((word, offset) => tokens[start + offset].value === word)) {
        matches.push({ start, end: start + sequence.length - 1 })
      }
    }
    if (matches.length) return side === 'before' ? matches.at(-1) : matches[0]
  }
  return null
}

function findParagraphBoundary(source, start, end) {
  const gap = source.slice(start, end)
  const candidates = [
    { pattern: /\\end\s*\{\s*(?:quote|itemize|enumerate|center|table|figure|abstract)\s*\}/giu, place: 'after' },
    { pattern: /\r?\n[\t ]*\r?\n|\\par\b/giu, place: 'before' },
    { pattern: /\\begin\s*\{\s*(?:quote|itemize|enumerate|center|table|figure|abstract)\s*\}|\\(?:chapter|section|subsection|subsubsection|paragraph)\*?(?=\s*\{)/giu, place: 'before' },
  ]
  const matches = candidates.flatMap(candidate => {
    const match = candidate.pattern.exec(gap)
    return match ? [{ index: match.index + (candidate.place === 'after' ? match[0].length : 0) }] : []
  }).sort((left, right) => left.index - right.index)
  return matches.length ? start + matches[0].index : null
}

function findImageInsertionPoint(source, anchor) {
  const beforeWords = anchorWords(anchor?.beforeText)
  const afterWords = anchorWords(anchor?.afterText)
  if (!beforeWords.length && !afterWords.length) {
    const title = [...source.matchAll(/\\maketitle\b/giu)].at(-1)
    if (title) return title.index + title[0].length
    const begin = /\\begin\s*\{\s*document\s*\}/iu.exec(source)
    return begin ? begin.index + begin[0].length : null
  }

  const tokens = latexVisibleTokens(source)
  const before = findAnchorToken(tokens, beforeWords, 'before')
  const after = findAnchorToken(tokens, afterWords, 'after', before?.end ?? -1)
  const beforeEnd = before ? tokens[before.end].end : null
  const afterStart = after ? tokens[after.start].start : null

  if (beforeEnd !== null && afterStart !== null && beforeEnd < afterStart) {
    return findParagraphBoundary(source, beforeEnd, afterStart)
  }
  if (beforeEnd !== null) {
    const documentEnd = /\\end\s*\{\s*document\s*\}/giu.exec(source.slice(beforeEnd))
    const end = documentEnd ? beforeEnd + documentEnd.index : source.length
    return findParagraphBoundary(source, beforeEnd, end) ?? end
  }
  if (afterStart !== null) {
    const prefix = source.slice(0, afterStart)
    const separators = [...prefix.matchAll(/\r?\n[\t ]*\r?\n|\\par\b|\\(?:chapter|section|subsection|subsubsection|paragraph)\*?(?=\s*\{)/giu)]
    if (separators.length) {
      const last = separators.at(-1)
      return last.index + last[0].length
    }
    const title = [...prefix.matchAll(/\\maketitle\b/giu)].at(-1)
    if (title) return title.index + title[0].length
    const begin = /\\begin\s*\{\s*document\s*\}/iu.exec(prefix)
    return begin ? begin.index + begin[0].length : null
  }
  return null
}

function insertManagedImages(source, additions) {
  const groups = new Map()
  for (const addition of additions) {
    const blocks = groups.get(addition.index) || []
    blocks.push(addition.block)
    groups.set(addition.index, blocks)
  }
  let nextSource = source
  for (const [index, blocks] of [...groups.entries()].sort(([left], [right]) => right - left)) {
    const before = nextSource.slice(0, index).replace(/[\t ]+$/u, '')
    const after = nextSource.slice(index).replace(/^[\t ]+/u, '')
    nextSource = `${before}${before ? '\n\n' : ''}${blocks.join('\n\n')}${after ? '\n\n' : ''}${after}`
  }
  return nextSource
}

export function reconcileEditorImagesIntoLatexSource(source, images = [], anchors = []) {
  const rawSource = String(source || '')
  const legacyManagedBlock = new RegExp(`${legacyEditorImagesStart}[\\s\\S]*?${legacyEditorImagesEnd}\\s*`, 'g')
  const perImageManagedBlock = new RegExp(`${editorImageStart}[\\s\\S]*?${editorImageEnd}\\s*`, 'g')
  const cleanSource = rawSource.replace(legacyManagedBlock, '').replace(perImageManagedBlock, '')
  const referencedNames = new Set(
    [...cleanSource.matchAll(/\\includegraphics(?:\s*\[[^\]]*\])?\s*\{([^}]*)\}/giu)]
      .map(([, path]) => path.trim().replace(/\\/g, '/').split('/').pop()),
  )
  const validImages = Array.isArray(images)
    ? images.filter(image => /^image-\d+\.(?:png|jpg)$/u.test(image?.filename || ''))
    : []
  const additions = []
  const unplacedImages = []

  validImages.forEach((image, index) => {
    if (referencedNames.has(image.filename)) return
    const insertionIndex = findImageInsertionPoint(cleanSource, anchors[index])
    if (insertionIndex === null) {
      unplacedImages.push(image.filename)
      return
    }
    const caption = String(image.caption || '').replace(/\s+/gu, ' ').trim()
    // Source written by hand may not know the label command.
    const label = /\\(?:provide|new)command\{\\vietlatextablelabel\}/.test(cleanSource) ? image.label : ''
    const { graphic, captionLine } = imageLatex({ filename: image.filename, caption, label })
    const block = `${editorImageStart}\n\\begin{center}\n${graphic}${captionLine}\n\\end{center}\n${editorImageEnd}`
    additions.push({ index: insertionIndex, block })
  })

  const nextSource = insertManagedImages(cleanSource, additions)
  return {
    source: validImages.length ? ensureLatexPackage(nextSource, 'graphicx') : nextSource,
    unplacedImages,
  }
}
