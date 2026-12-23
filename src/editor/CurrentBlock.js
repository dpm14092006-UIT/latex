// The top-level block that holds the caret, its DOM box, and moving to a block.
import { Plugin, PluginKey, Selection } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import { foldSearchText } from '../services/editing/TextSearch.js'

const currentBlockKey = new PluginKey('currentBlock')

export const blockIndexOf = selection => Math.min(selection.$from.index(0), selection.$from.doc.childCount - 1)

export function blockPosition(doc, index) {
  if (index == null || index < 0 || index >= doc.childCount) return null
  let position = 0
  for (let at = 0; at < index; at += 1) position += doc.child(at).nodeSize
  return position
}

export function blockElement(editor, index) {
  if (!editor || editor.isDestroyed) return null
  const position = blockPosition(editor.state.doc, index)
  if (position == null) return null
  const dom = editor.view.nodeDOM(position)
  return dom?.nodeType === 1 ? dom : dom?.parentElement || null
}

export function blockIndexAtPoint(editor, x, y) {
  const found = editor.view.posAtCoords({ left: x, top: y })
  if (!found) return null
  const { doc } = editor.state
  return Math.min(doc.resolve(found.pos).index(0), doc.childCount - 1)
}

export function selectBlock(editor, index, { scroll = false } = {}) {
  const position = blockPosition(editor.state.doc, index)
  if (position == null) return
  if (editor.state.doc.child(index).isAtom) editor.commands.setNodeSelection(position)
  else editor.commands.setTextSelection(Selection.near(editor.state.doc.resolve(position + 1)).from)
  if (scroll) blockElement(editor, index)?.scrollIntoView({ block: 'center', behavior: 'instant' })
}

/** A label to suggest for a heading: "Giới thiệu chung" gives sec:gioi-thieu-chung. */
export function headingLabel(text) {
  const words = foldSearchText(text).split(/[^a-z0-9]+/).filter(Boolean)
  let label = words.shift()?.slice(0, 40) || 'ten-muc'
  for (const word of words) { if (label.length + word.length >= 40) break; label += `-${word}` }
  return `sec:${label}`
}

/** What the block card shows. Plain values only, so an unchanged caret does not re-render it. */
export function currentBlock({ editor }) {
  if (!editor || editor.isDestroyed) return null
  const { selection, doc } = editor.state
  const index = blockIndexOf(selection)
  const node = doc.child(index)
  return {
    index, type: node.type.name, label: node.attrs.label || '', labelHint: node.type.name === 'heading' ? headingLabel(node.textContent) : '',
    textSelected: !selection.empty && !selection.node && selection.$from.parent.isTextblock,
  }
}

export function createCurrentBlockPlugin() {
  return new Plugin({
    key: currentBlockKey,
    props: {
      decorations(state) {
        const index = blockIndexOf(state.selection)
        const from = blockPosition(state.doc, index)
        return DecorationSet.create(state.doc, [Decoration.node(from, from + state.doc.child(index).nodeSize, { class: 'is-current-block' })])
      },
    },
  })
}
export { currentBlockKey }
