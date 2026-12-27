import { normalizeDocumentSpacing } from '../document/DocumentSpacing.js'
import { normalizeHeadingBlocks } from '../document/DocumentHeadings.js'
import { withCurlyQuotes } from './TypographicQuotes.js'
import { normalizeBibliographyMathNodes } from './DocumentMathNormalizer.js'
import { nodeLatex } from './LatexNodeSerializer.js'
import { hasFallbackSymbols } from './TextSymbols.js'

// Retain command spellings, immediate braces and environment names, without
// duplicating the package rules in DocumentLatex. Raw controls use full scans.
const packageCommands = /\\begin\{[^}]*\}|\\[A-Za-z][A-Za-z0-9_]*\*?(?:\s*\{)?/g
const documentControls = /\\(?:begin\{document\}|end\{document\}|documentclass\b|hypersetup\b|urlstyle\b|providecommand\b|newcommand\b|usepackage\b|RequirePackage\b)/i

// Only immutable editor snapshots enter this cache. Each weak key has one
// result, and the current settings/context replaces the rendering cache.
export function incrementalLatex() {
  const spacing = new WeakMap(), quotes = new WeakMap(), headings = new WeakMap()
  const features = new WeakMap()
  const sources = new WeakMap()
  let rendered = new WeakMap(), contextKey, frameSymbols, bodySymbols, bodyMarkers, bodyControls, signals
  const memo = (cache, node, transform) => {
    if (!cache.has(node)) cache.set(node, transform(node))
    return cache.get(node)
  }

  function normalize(doc) {
    if (doc?.type !== 'doc' || !Array.isArray(doc.content) || doc.content.some(node => !node || typeof node !== 'object' || node.type === 'text')) return null
    const spaced = { ...doc, content: doc.content.map(node => memo(spacing, node, normalizeDocumentSpacing)) }
    const bibliography = normalizeBibliographyMathNodes(spaced)
    const quoted = { ...bibliography, content: bibliography.content.map(node => memo(quotes, node, withCurlyQuotes)) }
    const groups = quoted.content.map(node => memo(headings, node, normalizeHeadingBlocks))
    const content = groups.flat()
    return {
      spaced: quoted,
      normalized: { ...quoted, content },
      draftIndexes: content.length === quoted.content.length ? null : groups.flatMap((group, index) => group.map(() => index)),
    }
  }

  function begin(context, source, revision) {
    const key = JSON.stringify([source, context.settings, context.citationStyle,
      [...context.citationNumbers], [...context.manualCitationKeys],
      [...context.manualReferenceTargetsByKey], [...context.manualReferenceTargetsByIndex], revision])
    if (key !== contextKey) {
      contextKey = key; rendered = new WeakMap()
      frameSymbols = hasFallbackSymbols(source) || hasFallbackSymbols(JSON.stringify(context.settings))
    }
    bodySymbols = false
    bodyMarkers = false
    bodyControls = false
    signals = new Set()
  }

  function remember(record) {
    bodySymbols ||= record.symbols
    bodyMarkers ||= record.markers
    bodyControls ||= record.controls
    for (const command of record.signals) signals.add(command)
  }

  function render(node, context) {
    if (!node || typeof node !== 'object') return nodeLatex(node, context)
    const flags = memo(features, node, function visit(block) {
      let images = block?.type === 'imageBlock', tables = block?.type === 'table'
      for (const child of block?.content || []) {
        const nested = memo(features, child, visit)
        images ||= nested.images
        tables ||= nested.tables
      }
      return { images, tables }
    })
    const old = rendered.get(node)
    if (old && !flags.images && !flags.tables) {
      remember(old)
      return old.latex
    }
    const before = [flags.images ? context.images.length : '', flags.tables ? context.tableIndex : '',
      flags.tables ? [...context.tableLabels].join('\0') : ''].join('|')
    if (old && old.before === before) {
      remember(old)
      for (const image of old.images) context.images.push({ ...image })
      if (flags.tables) {
        context.tableIndex = old.tableIndex
        for (const label of old.labels) context.tableLabels.add(label)
      }
      return old.latex
    }
    const imageCount = context.images.length
    const labels = flags.tables ? new Set(context.tableLabels) : null
    const latex = nodeLatex(node, context)
    const symbols = hasFallbackSymbols(latex)
    const markers = /[\u{F0000}-\u{FFFFD}]/u.test(latex)
    const images = context.images.slice(imageCount).map(image => ({ ...image }))
    const added = flags.tables ? [...context.tableLabels].filter(label => !labels.has(label)) : []
    const record = { latex, before, images, labels: added, tableIndex: context.tableIndex, symbols, markers,
      controls: documentControls.test(latex), signals: [...new Set([...latex.matchAll(packageCommands)].map(match => match[0]))] }
    remember(record)
    rendered.set(node, record)
    return latex
  }

  function sourceInfo(node, piece) {
    const old = sources.get(node)
    if (old?.piece === piece) return old
    const collapsed = piece.replace(/(?:[\t ]*\r?\n){3,}/g, '\n\n')
    const value = { piece, collapsed, latex: collapsed.trim(), paragraph: piece.endsWith('\n\n'),
      newlines: (collapsed.match(/\n/g) || []).length }
    if (node && typeof node === 'object') sources.set(node, value)
    return value
  }

  return { normalize, begin, render, needsSymbols: title => frameSymbols || bodySymbols || hasFallbackSymbols(title),
    safeBody: () => !bodyControls, packageSignals: () => [...signals].join('\n'), hasMarkers: () => bodyMarkers, sourceInfo,
    addCommands: text => { for (const match of text.matchAll(packageCommands)) signals.add(match[0]) },
    hasImageNodes: blocks => blocks.some(node => features.get(node)?.images ?? true) }
}
