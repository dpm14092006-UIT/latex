import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'

export const numberKey = new PluginKey('manualHeadingNumber')

export function headingPrefix(node) {
  const match = /^\s*(\d{1,3}(?:\.\d{1,3}){0,2})[.)]?\s+/.exec(node.textBetween(0, node.content.size, '', '\uFFFC'))
  return { number: match?.[1] || '', length: match?.[0].length || 0 }
}

export function setHeadingNumber(state, pos, value) {
  const node = state.doc.nodeAt(pos)
  const level = value ? value.split('.').length : node.attrs.level || 1
  const { length } = headingPrefix(node)
  const tr = state.tr.setNodeMarkup(pos, state.schema.nodes.heading, { ...node.attrs, level })
  return tr.insertText(value ? value + ' ' : '', pos + 1, pos + 1 + length)
}

export function numberButtons(open) {
  const build = doc => {
    const decorations = []
    doc.forEach((node, pos) => {
      if (node.type.name !== 'heading') return
      const { number, length } = headingPrefix(node)
      if (length) decorations.push(Decoration.inline(pos + 1, pos + 1 + length, { class: 'heading-prefix' }))
      decorations.push(Decoration.widget(pos + 1, (view, getPos) => {
        const button = document.createElement('button')
        button.type = 'button'
        button.className = 'heading-number'
        button.dataset.number = number || '#'
        button.title = number ? 'Sửa số mục ' + number : 'Đặt số mục'
        button.setAttribute('aria-label', button.title)
        button.onmousedown = event => event.preventDefault()
        button.onclick = () => open(getPos() - 1)
        return button
      }, { key: 'number-' + number, side: -1, stopEvent: () => true }))
    })
    return DecorationSet.create(doc, decorations)
  }
  return new Plugin({
    key: numberKey,
    state: { init: (_, { doc }) => build(doc), apply: (tr, previous) => tr.docChanged ? build(tr.doc) : previous },
    props: {
      decorations: state => numberKey.getState(state),
      // Enter before the title opens a line above; the number is hidden there and must stay with its title.
      handleKeyDown(view, event) {
        const { selection: { empty, $from }, schema, tr } = view.state
        if (event.key !== 'Enter' || event.shiftKey || event.isComposing || !empty || $from.depth !== 1 || $from.parent.type.name !== 'heading') return false
        const { length } = headingPrefix($from.parent)
        if (!length || $from.parentOffset > length || length === $from.parent.content.size) return false
        view.dispatch(tr.insert($from.before(), schema.nodes.paragraph.create()).scrollIntoView())
        return true
      },
    },
  })
}
