import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'

const pageSpacersKey = new PluginKey('pagePagination')

// Page spacers are decorations: ProseMirror re-renders a block whose DOM attributes are changed by hand,
// which silently dropped hand-set spacers and let text run into the gap between pages.
// A block spacer pushes a whole block to the next page; a line spacer is a block-level widget placed
// at the first character of the line that no longer fits, so a paragraph continues on the next page.
// Every block holding one is marked so that the browser never skips it off screen (see styles.css).
function spacerDecorations(spacer) {
  const { from, to, space } = spacer
  if (spacer.kind === 'block') return [Decoration.node(from, to, { 'data-page-break-before': 'true', style: `--page-break-space: ${space}px` }, { spacedBlock: true })]
  const widget = Decoration.widget(from, () => {
    const element = document.createElement('span')
    element.className = 'studio-page-spacer'
    element.style.height = `${space}px`
    element.setAttribute('aria-hidden', 'true')
    element.contentEditable = 'false'
    return element
  }, { side: -1, ignoreSelection: true, key: `page-line-${from}-${space}` })
  return [widget, Decoration.node(spacer.block.from, spacer.block.to, { 'data-page-split': 'true' }, { spacedBlock: true })]
}

function apply(transaction, value) {
  const next = transaction.getMeta(pageSpacersKey)
  // Keep spacers in place until the next pass re-measures the edited layout.
  if (!next) return transaction.docChanged ? { ...value, decorations: value.decorations.map(transaction.mapping, transaction.doc) } : value
  const decorations = next.spacers.flatMap(spacerDecorations)
  if (next.keepMarks) {
    // The browser remembers the height a block had with its former spacer, so
    // such a block stays marked until a full pass measures every block again.
    const marked = new Set(decorations.filter(item => item.spec.spacedBlock).map(item => item.from))
    for (const { from, to } of value.decorations.find(undefined, undefined, spec => spec.spacedBlock || spec.formerBlock)) {
      if (!marked.has(from)) decorations.push(Decoration.node(from, to, { 'data-page-split': 'true' }, { formerBlock: true }))
    }
  }
  return { spacers: next.spacers, decorations: DecorationSet.create(transaction.doc, decorations) }
}

export function createPageSpacersPlugin() {
  return new Plugin({
    key: pageSpacersKey,
    state: { init: () => ({ spacers: [], decorations: DecorationSet.empty }), apply },
    props: { decorations: state => pageSpacersKey.getState(state)?.decorations },
  })
}

export const removePageSpacers = editor => editor.unregisterPlugin(pageSpacersKey)

export function setPageSpacers(view, spacers, { keepMarks }) {
  const current = pageSpacersKey.getState(view.state)?.spacers || []
  const unchanged = current.length === spacers.length && current.every((spacer, index) => {
    const next = spacers[index]
    return spacer.kind === next.kind && spacer.from === next.from && Math.abs(spacer.space - next.space) < 1
  })
  if (!unchanged) view.dispatch(view.state.tr.setMeta(pageSpacersKey, { spacers, keepMarks }).setMeta('addToHistory', false))
}

export function hasPageSpacer(state, from, to) {
  return pageSpacersKey.getState(state).decorations.find(from, to, spec => !spec.formerBlock).some(item => item.from < to && item.to > from)
}
