// Shows in the draft the numbers LaTeX prints for cross-references and footnotes, and edits both.
import { Extension } from '@tiptap/core'
import { closeHistory } from '@tiptap/pm/history'
import { Fragment, Slice } from '@tiptap/pm/model'
import { NodeSelection, Plugin, PluginKey, TextSelection } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import { REFERENCE_KINDS, referenceName, referenceNumber, suggestLabel } from '../services/document/References.js'
import { headingCounters, headingPrefix, headingReference } from './HeadingNumbers.js'
import { isBibliographyHeadingNode } from '../services/latex/LatexNodeSerializer.js'
import { typedTableCaption } from '../services/tables/TableCaptions.js'

const referenceNumbersKey = new PluginKey('referenceNumbers')
export const REFERENCE_REFRESH = 'referenceRefresh'
const INLINE = ['crossReference', 'footnote']
const TAG = /\\tag\*?\s*\{([^{}]*)\}/u

// Nodes never change once made, so each block is read once and typing only reads the block it touches.
const blocks = new WeakMap()
function blockItems(block) {
  let items = blocks.get(block)
  if (items) return items
  items = []
  const visit = (node, offset) => { if (node.type.name === 'heading' ? node === block : REFERENCE_KINDS[node.type.name] || INLINE.includes(node.type.name)) items.push({ node, offset }) }
  visit(block, 0)
  block.descendants((node, offset) => visit(node, offset + 1))
  blocks.set(block, items)
  return items
}

const documentItems = doc => {
  const items = []
  doc.forEach((block, offset) => { for (const item of blockItems(block)) items.push({ node: item.node, pos: offset + item.offset }) })
  return items
}

const headingText = node => node.textBetween(0, node.content.size, '', leaf => leaf.type.name === 'inlineMath' ? leaf.attrs.latex : '')

/** What \ref prints for every target, plus the references and the numbered footnotes of the draft. */
export function numberReferences(doc, { chaptered = false, numberedEquations = false, automaticHeadings = false, ieee = false, twoColumn = ieee } = {}, items = documentItems(doc)) {
  const counted = automaticHeadings ? headingCounters(items.filter(({ node }) => node.type.name === 'heading').map(({ node }) => ({ level: node.attrs.level, text: node.textContent }))) : []
  const targets = [], references = [], footnotes = []
  let heading = 0, chapter = 0, equation = 0, footnote = 0
  for (const { node, pos } of items) {
    const type = node.type.name
    if (type === 'crossReference') { references.push({ node, pos }); continue }
    if (type === 'footnote') { footnotes.push({ node, pos, number: ++footnote }); continue }
    let number, name = ''
    if (type === 'heading') {
      const own = counted[heading++]
      if (!node.attrs.label && isBibliographyHeadingNode(node.toJSON())) continue
      const prefix = headingPrefix(node)
      number = prefix.number || (own ? headingReference(own, ieee) : '')
      name = headingText(node).slice(prefix.length)
      if (number && chaptered) {
        const path = own || prefix.number.split('.')
        chapter = Number(path[0])
        if (path.length === 1) equation = footnote = 0
      }
    } else if (type === 'blockMath') {
      if (!node.attrs.latex?.trim()) continue
      const tag = TAG.exec(node.attrs.latex)
      const next = equation + 1
      if (!tag && (numberedEquations || node.attrs.label)) equation = next
      number = tag ? tag[1] : `${chapter ? `${chapter}.` : ''}${next}`
    } else number = referenceNumber(type, node.attrs)
    name = referenceName(type, node.attrs, name)
    if (twoColumn && type === 'table' && !number && !name) {
      const at = doc.resolve(pos)
      const previous = at.depth === 0 && at.nodeBefore
      const caption = previous?.type?.name === 'paragraph' && typedTableCaption(node.attrs, previous.textContent)
      if (caption) { number = caption.tableNumber; name = caption.caption }
    }
    targets.push({ kind: REFERENCE_KINDS[type], pos, label: node.attrs.label || '', number, name })
  }
  return { targets, references, footnotes }
}

function referenceDecorations(doc, { numbering, labelElsewhere }) {
  const items = documentItems(doc)
  const shown = ({ node }) => INLINE.includes(node.type.name) || (node.type.name === 'blockMath' && (node.attrs.label || numbering.numberedEquations))
  if (!items.some(shown)) return DecorationSet.empty
  const { targets, references, footnotes } = numberReferences(doc, numbering, items)
  const byLabel = new Map(targets.filter(target => target.label).map(target => [target.label, target]))
  const attributes = ({ target: label }) => {
    const target = byLabel.get(label)
    // Like the PDF, a heading without a number is referred to by its title.
    const shown = target && (target.number || (target.kind === 'heading' && target.name))
    if (target) return { 'data-reference-number': shown || '??', title: target.name, ...(shown ? {} : { 'data-missing': '' }) }
    const elsewhere = labelElsewhere?.(label)
    return elsewhere ? { title: `Ở tài liệu “${elsewhere}”. Số chỉ có trong bản tổng hợp.` } : { 'data-reference-number': '??', 'data-missing': '', title: `Không tìm thấy nhãn ${label} trong bản thảo` }
  }
  return DecorationSet.create(doc, [
    // KaTeX already draws the number of a formula that carries its own \tag.
    ...targets.filter(({ kind, label, name }) => kind === 'equation' && (label || numbering.numberedEquations) && !TAG.test(name)).map(({ pos, number }) => Decoration.node(pos, pos + 1, { 'data-equation-number': `(${number})` })),
    ...references.map(({ node, pos }) => Decoration.node(pos, pos + node.nodeSize, attributes(node.attrs))),
    ...footnotes.map(({ node, pos, number }) => Decoration.node(pos, pos + node.nodeSize, { 'data-reference-number': String(number), title: node.attrs.text })),
  ])
}

// Pasting a copy must not leave two targets with one label; moving a block by cut or drag keeps it.
function withoutUsedLabels(slice, doc) {
  const used = new Set()
  doc.descendants(node => { if (REFERENCE_KINDS[node.type.name] && node.attrs.label) used.add(node.attrs.label) })
  if (!used.size) return slice
  const strip = fragment => {
    const nodes = []
    fragment.forEach(node => {
      const content = strip(node.content)
      const label = REFERENCE_KINDS[node.type.name] && used.has(node.attrs.label)
      nodes.push(label ? node.type.create({ ...node.attrs, label: '' }, content, node.marks) : content === node.content ? node : node.copy(content))
    })
    return nodes.every((node, index) => node === fragment.child(index)) ? fragment : Fragment.from(nodes)
  }
  const content = strip(slice.content)
  return content === slice.content ? slice : new Slice(content, slice.openStart, slice.openEnd)
}

export const ReferenceNumbers = Extension.create({
  name: 'referenceNumbers',
  addStorage() { return { numbering: {}, labelElsewhere: null, onOpen: null } },
  addProseMirrorPlugins() {
    const storage = this.storage
    const open = (node, pos) => {
      if (!INLINE.includes(node?.type.name) || !storage.onOpen) return false
      storage.onOpen(node.type.name, { pos, node })
      return true
    }
    return [new Plugin({
      key: referenceNumbersKey,
      state: {
        init: (_, { doc }) => referenceDecorations(doc, storage),
        apply: (tr, value) => tr.docChanged || tr.getMeta(REFERENCE_REFRESH) ? referenceDecorations(tr.doc, storage) : value,
      },
      props: {
        decorations: state => referenceNumbersKey.getState(state),
        handleClickOn: (view, pos, node) => open(node, pos),
        handleKeyDown: ({ state: { selection } }, event) => event.key === 'Enter' && selection instanceof NodeSelection && open(selection.node, selection.from),
        transformPasted: (slice, view) => view.dragging?.move ? slice : withoutUsedLabels(slice, view.state.doc),
      },
    })]
  },
})

/** Puts an inline node after the selected text, or in a paragraph of its own after a block that holds no text. */
export function insertInlineNode(tr, node) {
  const { $to, to } = tr.selection
  const { parent } = $to
  if (parent.inlineContent && parent.canReplaceWith($to.index(), $to.index(), node.type)) {
    tr.insert(to, node)
    return tr.setSelection(TextSelection.create(tr.doc, to + node.nodeSize)).scrollIntoView()
  }
  const after = $to.depth ? $to.after(1) : to
  tr.insert(after, tr.doc.type.schema.nodes.paragraph.create(null, node))
  return tr.setSelection(TextSelection.create(tr.doc, after + 1 + node.nodeSize)).scrollIntoView()
}

/** Inserts or changes a cross-reference; a target without a label gets one in the same step, so one undo takes back both. */
export function referTo(state, target, editing = null) {
  const tr = closeHistory(state.tr)
  let { label } = target
  if (!label) {
    const used = new Set(documentItems(state.doc).map(({ node }) => node.attrs.label))
    label = suggestLabel(target.kind, target.name, used)
    tr.setNodeAttribute(target.pos, 'label', label)
  }
  return editing ? tr.setNodeAttribute(editing.pos, 'target', label) : insertInlineNode(tr, state.schema.nodes.crossReference.create({ target: label }))
}

/** Gives a block the label typed for it, kept unique, and carries its references along. */
export function renameLabel(state, pos, value) {
  const node = state.doc.nodeAt(pos)
  const kind = REFERENCE_KINDS[node?.type.name]
  if (!kind) return null
  const items = documentItems(state.doc)
  const others = new Set(items.filter(item => item.pos !== pos).map(item => item.node.attrs.label).filter(Boolean))
  let label = value
  for (let number = 2; label && others.has(label); number += 1) label = `${value.slice(0, 95)}-${number}`
  if (label === (node.attrs.label || '')) return null
  const tr = closeHistory(state.tr).setNodeAttribute(pos, 'label', label)
  if (label && node.attrs.label) {
    for (const item of items) if (item.node.type.name === 'crossReference' && item.node.attrs.target === node.attrs.label) tr.setNodeAttribute(item.pos, 'target', label)
  }
  return tr
}
