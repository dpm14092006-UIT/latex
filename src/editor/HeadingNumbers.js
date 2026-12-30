import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import { inferredHeading } from '../services/document/DocumentHeadings.js'
import { isAppendixHeadingNode, isBibliographyHeadingNode } from '../services/latex/LatexNodeSerializer.js'

const ROMAN = [[10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']]

function roman(value) {
  let rest = value, text = ''
  for (const [size, sign] of ROMAN) while (rest >= size) { text += sign; rest -= size }
  return text
}
const letter = value => String.fromCharCode(64 + Math.min(26, value))

/** LaTeX's counters at each heading it numbers by itself, [2, 1] for 2.1; null for the others. Typed numbers move the count; the appendix starts it again, in letters. */
export function headingCounters(headings) {
  const counters = [0, 0, 0]
  let appendix = false
  return headings.map(({ level, text }) => {
    const node = { type: 'heading', content: [{ type: 'text', text }] }
    if (level > 3 || isBibliographyHeadingNode(node)) return null
    if (isAppendixHeadingNode(node)) { appendix = true; counters.fill(0); return null }
    const typed = inferredHeading(node)
    if (typed?.kind === 'numbered') {
      if (!typed.automaticNumbering || typed.depth > 3) return null
      typed.numbers.forEach((number, index) => { counters[index] = number })
      counters.fill(0, typed.numbers.length)
      return null
    }
    counters[level - 1] += 1
    counters.fill(0, level)
    return Object.assign(counters.slice(0, level), { appendix })
  })
}

/** The number LaTeX adds in front of each heading; IEEE prints II, A and 1. */
export function automaticNumbers(headings, ieee = false) {
  return headingCounters(headings).map(own => !own ? '' : ieee ? [own.appendix ? letter : roman, letter, String][own.length - 1](own.at(-1)) : headingReference(own))
}

/** What \\ref prints for a heading LaTeX numbers: IEEE writes II-A1 where other classes write 2.1.1. */
export function headingReference(counters, ieee = false) {
  const [section, subsection, subsubsection] = counters
  // Right under the appendix heading there is no section, and the letter counts the next level.
  if (counters.appendix && !section) return `${letter(subsection)}${subsubsection ? `${ieee ? '' : '.'}${subsubsection}` : ''}`
  if (!ieee) return [counters.appendix ? letter(section) : section, ...counters.slice(1)].join('.')
  return `${counters.appendix ? letter(section) : roman(section)}${subsection ? `-${letter(subsection)}` : ''}${subsubsection || ''}`
}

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

/** The number of each heading in the margin, as a button. `numbering` tells whether LaTeX counts the headings without one. */
export function numberButtons(open, numbering, refresh) {
  const build = doc => {
    const decorations = [], headings = []
    doc.forEach((node, pos) => { if (node.type.name === 'heading') headings.push({ node, pos, level: node.attrs.level, text: node.textContent }) })
    const { automaticHeadings, ieee } = numbering()
    const counted = automaticHeadings ? automaticNumbers(headings, ieee) : []
    headings.forEach(({ node, pos }, index) => {
      const { number, length } = headingPrefix(node)
      const shown = number || counted[index] || '#'
      if (length) decorations.push(Decoration.inline(pos + 1, pos + 1 + length, { class: 'heading-prefix' }))
      decorations.push(Decoration.widget(pos + 1, (view, getPos) => {
        const button = document.createElement('button')
        button.type = 'button'
        button.className = 'heading-number'
        button.dataset.number = shown
        button.title = number ? 'Sửa số mục ' + number : 'Đặt số mục'
        button.setAttribute('aria-label', button.title)
        button.onmousedown = event => event.preventDefault()
        button.onclick = () => open(getPos() - 1)
        return button
      }, { key: `number-${number}-${shown}`, side: -1, stopEvent: () => true }))
    })
    return DecorationSet.create(doc, decorations)
  }
  return new Plugin({
    key: numberKey,
    state: { init: (_, { doc }) => build(doc), apply: (tr, previous) => tr.docChanged || tr.getMeta(refresh) ? build(tr.doc) : previous },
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
