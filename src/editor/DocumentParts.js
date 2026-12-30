// Shows a manuscript as up to three tabs: the text, its appendix and its
// reference list. All stay one document, in the order they print, so saving,
// LaTeX, versions and search see the whole of it; a tab only hides the blocks
// of the others. The part holding the caret is the one shown, so whatever
// moves the caret (search, outline, a click in the PDF) also opens its tab.
import { Extension } from '@tiptap/core'
import { Plugin, PluginKey, Selection, TextSelection } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import { isAppendixHeadingNode, isBibliographyHeadingNode } from '../services/latex/LatexNodeSerializer.js'

const partsKey = new PluginKey('documentParts')
const TITLES = { appendix: 'Appendix', references: 'References' }

const kinds = new WeakMap()
function headingKind(node) {
  if (!kinds.has(node)) {
    const json = node.toJSON()
    kinds.set(node, isBibliographyHeadingNode(json) ? 'references' : isAppendixHeadingNode(json) ? 'appendix' : '')
  }
  return kinds.get(node)
}

/** The parts of a document as ranges of top-level blocks, in document order. */
export function documentParts(doc) {
  const headings = []
  doc.forEach((node, _offset, index) => { if (node.type.name === 'heading') headings.push({ index, level: node.attrs.level, kind: headingKind(node) }) })
  // A reference list with ordinary sections after it ends a chapter, not the document.
  let references = null, level = Infinity
  for (const heading of headings.toReversed()) {
    if (heading.kind === 'references') { if (level > heading.level) references = heading; break }
    level = heading.kind === 'appendix' ? Infinity : Math.min(level, heading.level)
  }
  const appendices = headings.filter(({ kind }) => kind === 'appendix')
  const appendix = appendices.find(({ index }) => !references || index < references.index) || appendices[0]
  const parts = [references && { id: 'references', heading: references.index }, appendix && { id: 'appendix', heading: appendix.index }]
    .filter(Boolean).sort((a, b) => a.heading - b.heading)
  for (const part of parts) {
    part.newPage = part.heading > 0 && doc.child(part.heading - 1).type.name === 'pageBreak'
    part.from = part.heading - (part.newPage ? 1 : 0)
  }
  parts.unshift({ id: 'body', from: 0, heading: 0, newPage: false })
  parts.forEach((part, index) => { part.to = parts[index + 1]?.from ?? doc.childCount })
  return parts
}

function positionOf(doc, index) {
  let position = 0
  for (let at = 0; at < index; at += 1) position += doc.child(at).nodeSize
  return position
}

function build(state, enabled, carets = {}) {
  const { doc, selection } = state
  const parts = enabled ? documentParts(doc) : []
  if (parts.length < 2) return { enabled, parts, active: 'body', carets, decorations: DecorationSet.empty }
  const index = selection.$head.index(0)
  const active = parts.find(part => index < part.to) || parts.at(-1)
  const hidden = []
  doc.forEach((node, offset, at) => {
    if (at < active.heading || at >= active.to) hidden.push(Decoration.node(offset, offset + node.nodeSize, { class: 'is-other-part' }))
  })
  return { enabled, parts, active: active.id, carets: { ...carets, [active.id]: selection.head }, decorations: DecorationSet.create(doc, hidden) }
}

export const partsState = state => partsKey.getState(state)

/** Hides nothing while `enabled` is false, as in the read-only view of a whole folder. */
export function enableParts(editor, enabled) {
  if (editor.isDestroyed || partsState(editor.state).enabled === enabled) return
  editor.view.dispatch(editor.state.tr.setMeta(partsKey, { enabled }).setMeta('addToHistory', false))
}

const isEmptyPart = (doc, part) => {
  if (doc.child(part.heading).textContent !== TITLES[part.id]) return false
  for (let at = part.heading + 1; at < part.to; at += 1) if (doc.child(at).type.name !== 'paragraph' || doc.child(at).content.size) return false
  return true
}

/** Opens a tab. The appendix and the references get their heading the first time; one left empty is removed again. */
export function openPart(editor, id, { newPage = false } = {}) {
  const { state } = editor
  const { active, carets } = partsState(state)
  if (id === active) { editor.view.focus(); return }
  const { nodes } = state.schema
  const tr = state.tr
  const left = documentParts(state.doc).find(part => part.id === active)
  if (left && active !== 'body' && isEmptyPart(state.doc, left)) tr.delete(positionOf(state.doc, left.from), positionOf(state.doc, left.to))
  let parts = documentParts(tr.doc)
  let part = parts.find(item => item.id === id)
  let caret = carets[id] === undefined ? null : tr.mapping.map(carets[id])
  if (!part || part.from === part.to) {
    const references = parts.find(item => item.id === 'references')
    const at = id === 'body' ? 0 : positionOf(tr.doc, id === 'appendix' && references ? references.from : tr.doc.childCount)
    tr.insert(at, [
      ...(newPage && at ? [nodes.pageBreak.create()] : []),
      ...(id === 'body' ? [] : [nodes.heading.create({ level: 1 }, state.schema.text(TITLES[id]))]),
      nodes.paragraph.create(),
    ])
    parts = documentParts(tr.doc)
    part = parts.find(item => item.id === id)
    caret = null
  }
  const start = positionOf(tr.doc, part.heading), end = positionOf(tr.doc, part.to)
  if (caret === null || caret <= start || caret >= end) {
    const first = id === 'body' || part.heading + 1 >= part.to ? start : positionOf(tr.doc, part.heading + 1)
    tr.setSelection(Selection.near(tr.doc.resolve(first + 1)))
  } else tr.setSelection(Selection.near(tr.doc.resolve(caret)))
  editor.view.dispatch(tr.scrollIntoView())
  editor.view.focus()
}

/** Starts the open part on a new page, or lets it follow the text. */
export function togglePartPage(editor) {
  const { state } = editor
  const part = documentParts(state.doc).find(item => item.id === partsState(state).active)
  if (!part || part.id === 'body') return
  const at = positionOf(state.doc, part.from)
  editor.view.dispatch(part.newPage ? state.tr.delete(at, at + state.doc.child(part.from).nodeSize) : state.tr.insert(at, state.schema.nodes.pageBreak.create()))
}

const edgeKeys = {
  Backspace: ['up', 'backward'], ArrowUp: ['up', 'up'], ArrowLeft: ['up', 'left'],
  Delete: ['down', 'forward'], ArrowDown: ['down', 'down'], ArrowRight: ['down', 'right'],
}

// The caret stays inside the open tab: hidden blocks are neither reached with
// the arrows, joined with Backspace or Delete, nor taken in by "select all".
function handleKeyDown(view, event) {
  const { state } = view
  const { parts, active } = partsState(state)
  if (parts.length < 2 || event.isComposing) return false
  const part = parts.find(item => item.id === active)
  const start = positionOf(state.doc, part.heading), end = positionOf(state.doc, part.to)
  const mod = event.ctrlKey || event.metaKey
  const select = selection => { view.dispatch(state.tr.setSelection(selection).scrollIntoView()); return true }
  if (mod && !event.altKey && !event.shiftKey) {
    if (event.key.toLowerCase() === 'a') {
      const first = part.id === 'body' ? start : start + state.doc.child(part.heading).nodeSize
      return first >= end || select(TextSelection.between(state.doc.resolve(first), state.doc.resolve(end)))
    }
    if (event.key === 'Home') return select(Selection.near(state.doc.resolve(start), 1))
    if (event.key === 'End') return select(Selection.near(state.doc.resolve(end), -1))
  }
  const edge = edgeKeys[event.key]
  if (!edge) return false
  const { selection } = state
  const { $head } = selection
  const [side, direction] = edge
  // The heading marks where the part begins, so text below it does not join it.
  if (event.key === 'Backspace' && part.id !== 'body' && selection.empty && $head.depth === 1 && $head.parentOffset === 0 && $head.index(0) === part.heading + 1) return true
  if ($head.index(0) !== (side === 'up' ? part.heading : part.to - 1)) return false
  if (side === 'up' ? part.heading === 0 : part.to === state.doc.childCount) return false
  if (event.key === 'Backspace' || event.key === 'Delete') return selection.empty && (side === 'up'
    ? Selection.near(state.doc.resolve(start), 1).from === selection.from
    : Selection.near(state.doc.resolve(end), -1).to === selection.to)
  return !$head.parent.isTextblock || view.endOfTextblock(direction)
}

export const DocumentParts = Extension.create({
  name: 'documentParts',
  priority: 1100,
  addOptions() { return { readOnly: () => false } },
  addProseMirrorPlugins() {
    const { readOnly } = this.options
    return [new Plugin({
      key: partsKey,
      state: {
        init: (_, state) => build(state, !readOnly()),
        apply(tr, previous, _oldState, state) {
          const meta = tr.getMeta(partsKey)
          if (!tr.docChanged && !tr.selectionSet && !meta) return previous
          const carets = tr.docChanged ? Object.fromEntries(Object.entries(previous.carets).map(([id, position]) => [id, tr.mapping.map(position)])) : previous.carets
          return build(state, meta?.enabled ?? previous.enabled, carets)
        },
      },
      props: { decorations: state => partsKey.getState(state).decorations, handleKeyDown },
    })]
  },
})
