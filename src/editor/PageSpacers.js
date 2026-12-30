import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'

const pageSpacersKey = new PluginKey('pagePagination')

// ProseMirror scans every root decoration for inline ranges on *each*
// forChild call. Page marks are exclusively node decorations and widgets.
// Keep the full set for mapping and drawing, but search only the shared
// child tree for decorations inside paragraphs.
class PageDecorations extends DecorationSet {
  constructor(set) {
    super(set.local, set.children)
    this.nested = new DecorationSet([], set.children)
  }

  forChild(offset, node) {
    return this.nested.forChild(offset, node)
  }
}

function pageDecorations(set) {
  // These fields are internal to prosemirror-view. Fall back to its public
  // implementation if their representation changes.
  return Array.isArray(set.local) && set.local.length && Array.isArray(set.children)
    ? new PageDecorations(set) : set
}

function spacerWidget(from, space, key = `page-line-${from}-${space}`) {
  return Decoration.widget(from, () => {
    const element = document.createElement('span')
    element.className = 'studio-page-spacer'
    element.style.height = `${space}px`
    element.setAttribute('aria-hidden', 'true')
    element.contentEditable = 'false'
    return element
  }, { side: -1, ignoreSelection: true, key })
}

// Page spacers are decorations: ProseMirror re-renders a block whose DOM attributes are changed by hand,
// which silently dropped hand-set spacers and let text run into the gap between pages.
// A block spacer pushes a whole block to the next page; a line spacer is a block-level widget placed
// at the first character of the line that no longer fits, so a paragraph continues on the next page.
// In two columns a widget between blocks, set across both columns, ends a page.
// Every block holding one is marked so that the browser never skips it off screen (see styles.css).
function spacerDecorations(spacer) {
  const { from, to, space, key } = spacer
  if (spacer.kind === 'column') return [spacerWidget(from, space, key)]
  if (spacer.kind === 'block') return [Decoration.node(from, to, { 'data-page-break-before': 'true', style: `--page-break-space: ${space}px` }, { spacedBlock: true })]
  return [spacerWidget(from, space, key), Decoration.node(spacer.block.from, spacer.block.to, { 'data-page-split': 'true' }, { spacedBlock: true })]
}

function apply(transaction, value) {
  const next = transaction.getMeta(pageSpacersKey)
  // Keep spacers in place until the next pass re-measures the edited layout.
  if (!next) return transaction.docChanged ? { ...value, decorations: pageDecorations(value.decorations.map(transaction.mapping, transaction.doc)) } : value
  const decorations = [...next.spacers.flatMap(spacerDecorations), ...next.blocks.map(block => Decoration.node(block.from, block.to, { class: block.class, style: block.style }))]
  const activeCount = decorations.length
  if (next.keepMarks) {
    // The browser remembers the height a block had with its former spacer, so
    // such a block stays marked until a full pass measures every block again.
    const marked = new Set(decorations.filter(item => item.spec.spacedBlock).map(item => item.from))
    for (const { from, to } of value.decorations.find(undefined, undefined, spec => spec.spacedBlock || spec.formerBlock)) {
      if (!marked.has(from)) decorations.push(Decoration.node(from, to, { 'data-page-split': 'true' }, { formerBlock: true }))
    }
  }
  return {
    spacers: next.spacers,
    blocks: next.blocks,
    hasFormerBlocks: decorations.length > activeCount,
    decorations: pageDecorations(DecorationSet.create(transaction.doc, decorations)),
  }
}

export function createPageSpacersPlugin() {
  return new Plugin({
    key: pageSpacersKey,
    state: { init: () => ({ spacers: [], blocks: [], decorations: DecorationSet.empty }), apply },
    props: { decorations: state => pageSpacersKey.getState(state)?.decorations },
  })
}

export const removePageSpacers = editor => editor.unregisterPlugin(pageSpacersKey)

export function setPageSpacers(view, spacers, { keepMarks, blocks = [], redraw = false }) {
  const state = pageSpacersKey.getState(view.state)
  const current = state?.spacers || []
  const sameBlocks = JSON.stringify(state?.blocks || []) === JSON.stringify(blocks)
  const unchanged = sameBlocks && current.length === spacers.length && current.every((spacer, index) => {
    const next = spacers[index]
    return spacer.kind === next.kind && spacer.from === next.from && Math.abs(spacer.space - next.space) < 1
  })
  // A full pass refreshes intrinsic heights even when all breaks stayed put.
  if (redraw || !unchanged || (!keepMarks && state?.hasFormerBlocks)) {
    view.dispatch(view.state.tr.setMeta(pageSpacersKey, { spacers, keepMarks, blocks }).setMeta('addToHistory', false))
  }
}

export function hasPageSpacer(state, from, to) {
  return pageSpacersKey.getState(state).decorations.find(from, to, spec => !spec.formerBlock).some(item => item.from < to && item.to > from)
}

export const pageSpacers = state => pageSpacersKey.getState(state)
