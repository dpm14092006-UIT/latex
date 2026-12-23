// Marks every match of the find bar in the manuscript, the chosen one stronger.
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'

export const findHighlightKey = new PluginKey('findHighlight')

export const showFindMatches = (editor, matches, current) => editor.view.dispatch(editor.state.tr.setMeta(findHighlightKey, { matches, current }).setMeta('addToHistory', false))

export function createFindHighlightPlugin() {
  return new Plugin({
    key: findHighlightKey,
    state: {
      init: () => DecorationSet.empty,
      apply(transaction, decorations) {
        const next = transaction.getMeta(findHighlightKey)
        if (!next) return decorations.map(transaction.mapping, transaction.doc)
        return DecorationSet.create(transaction.doc, next.matches.map(({ from, to }, index) => Decoration.inline(from, to, { class: index === next.current ? 'find-match is-current' : 'find-match' })))
      },
    },
    props: { decorations(state) { return findHighlightKey.getState(state) } },
  })
}
