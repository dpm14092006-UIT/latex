import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import { inferredHeading } from '../services/document/DocumentHeadings.js'
import { isBibliographyHeadingNode } from '../services/latex/LatexNodeSerializer.js'

const ROMAN = [[10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']]

function roman(value) {
  let rest = value, text = ''
  for (const [size, sign] of ROMAN) while (rest >= size) { text += sign; rest -= size }
  return text
}

/** The number LaTeX prints before each heading; empty when the heading has none or already types its own. */
export function headingNumbers(headings, ieee = false) {
  const counters = [0, 0, 0]
  return headings.map(({ level, text }) => {
    const node = { type: 'heading', content: [{ type: 'text', text }] }
    if (level > 3 || isBibliographyHeadingNode(node)) return ''
    const typed = inferredHeading(node)
    if (typed?.kind === 'numbered') {
      if (typed.automaticNumbering && typed.depth <= 3) typed.numbers?.forEach((number, index) => { counters[index] = number; counters.fill(0, index + 1) })
      return ''
    }
    counters[level - 1] += 1
    counters.fill(0, level)
    if (ieee) return [roman(counters[0]), String.fromCharCode(64 + Math.min(26, counters[1])), String(counters[2])][level - 1]
    return counters.slice(0, level).join('.')
  })
}

const numbersKey = new PluginKey('headingNumbers')

/** Hangs the printed number of each heading in the margin of the draft. */
export function createHeadingNumbersPlugin(ieee) {
  const build = doc => {
    const found = []
    doc.forEach((node, offset) => { if (node.type.name === 'heading') found.push({ level: node.attrs.level, text: node.textContent, from: offset, to: offset + node.nodeSize }) })
    const numbers = headingNumbers(found, ieee)
    return DecorationSet.create(doc, found.flatMap(({ from, to }, index) => numbers[index] ? [Decoration.node(from, to, { 'data-number': numbers[index] })] : []))
  }
  return new Plugin({
    key: numbersKey,
    state: { init: (_, { doc }) => build(doc), apply: (transaction, value) => transaction.docChanged ? build(transaction.doc) : value },
    props: { decorations: state => numbersKey.getState(state) },
  })
}

export { numbersKey }
