// Editor behaviour shared by the main document editor: heading levels, loading
// a document without an undo step, and the input rules that turn typed LaTeX
// delimiters, Unicode sub/superscripts and numbered headings into structure.
import { Extension } from '@tiptap/core'
import { spreadsheetTransaction } from './SpreadsheetPaste.js'
import { EditorState, Plugin, PluginKey, Selection } from '@tiptap/pm/state'
import { isHistoryTransaction } from '@tiptap/pm/history'
import Heading from '@tiptap/extension-heading'
import { convertUnicodeScriptMath } from '../services/math/UnicodeScriptMath.js'
import { normalizeFormulaInput, standaloneLatexPaste, unicodeScriptFormulas } from '../services/math/MathInput.js'
import { isClipboardPasteTransaction, UNTRUSTED_LATEX_PASTE_META } from '../services/latex/UntrustedLatex.js'
import { delimitedMathReplacements, normalizeHeadingBlocks } from '../services/latex/DocumentSerializer.js'

// LaTeX và bộ kiểm tra workspace chỉ có ba cấp tiêu đề; h4–h6 dán từ web/Word hạ về cấp 3.
export const ThreeLevelHeading = Heading.extend({
  parseHTML() {
    return [1, 2, 3, 4, 5, 6].map(level => ({ tag: `h${level}`, attrs: { level: Math.min(level, 3) } }))
  },
}).configure({ levels: [1, 2, 3] })

// Loading another document must not join the undo history of the previous
// one: Ctrl+Z would bring the old task's text back and save it into this task.
export function loadEditorDocument(editor, content) {
  editor.chain().setMeta('compilationLoad', true).setMeta('addToHistory', false).setContent(content, { emitUpdate: false }).run()
  const { doc, plugins } = editor.state
  editor.view.updateState(EditorState.create({ doc, plugins, selection: Selection.atStart(doc) }))
}

// The serializer accepts display delimiters up to 200 paragraphs apart.
// Keep heading context for bibliography exclusions, but avoid converting
// thousands of unrelated paragraphs (or copying their tables) on each "$".
function mathWindow(doc, ranges) {
  if (!ranges?.length) return [0, doc.childCount - 1]
  let start = doc.childCount, end = 0
  for (const { from, to } of ranges) {
    start = Math.min(start, doc.content.findIndex(from).index)
    end = Math.max(end, doc.content.findIndex(to).index)
  }
  const first = Math.max(0, start - 200)
  const last = Math.min(end, doc.childCount - 1)
  for (let index = first; index <= last; index++) {
    const block = doc.child(index)
    if (block.type.name !== 'paragraph') continue
    const prefix = block.textContent.trimStart()
    if (!prefix.startsWith('[') && !prefix.startsWith('\\[') && !prefix.startsWith('$$')) continue
    const limit = index + (prefix.startsWith('[') ? 20 : 200)
    if (limit < start) continue
    start = Math.min(start, index)
    end = Math.max(end, limit)
  }
  return [start, Math.min(end, doc.childCount - 1)]
}

function findMathRanges(state, options) {
  const [first, last] = mathWindow(state.doc, options?.ranges)
  const nodes = [], blocks = []
  state.doc.forEach((node, position, index) => {
    if (index > last || (index < first && node.type.name !== 'heading')) return
    nodes[index] = { node, position }
    blocks[index] = node.toJSON()
  })
  return delimitedMathReplacements(blocks, options).map(({ start, end, nodes: replacement }) => ({
    from: nodes[start].position,
    to: nodes[end].position + nodes[end].node.nodeSize,
    replacement: replacement.map(node => state.schema.nodeFromJSON(node)),
  }))
}
export function convertDelimitedMath(state, options) {
  const ranges = findMathRanges(state, options)
  if (!ranges.length) return null
  const transaction = state.tr
  const { empty, head } = state.selection
  const caretRange = empty ? ranges.find(range => head > range.from && head < range.to) : null
  for (const range of [...ranges].reverse()) transaction.replaceWith(range.from, range.to, range.replacement)
  // Whole blocks are replaced, so the caret would map past them into the next
  // paragraph. The text after the caret is unchanged; keep its distance to the
  // end of the replaced range.
  if (caretRange) {
    const start = transaction.mapping.map(caretRange.from, -1)
    const end = transaction.mapping.map(caretRange.to, 1)
    const position = Math.max(start, Math.min(end, end - (caretRange.to - head)))
    transaction.setSelection(Selection.near(transaction.doc.resolve(position), -1))
  }
  return transaction
}

function changedDocumentRanges(transactions, doc) {
  const maps = transactions.flatMap(transaction => transaction.mapping.maps)
  const ranges = []
  maps.forEach((map, mapIndex) => {
    map.forEach((_oldStart, _oldEnd, newStart, newEnd) => {
      let from = newStart
      let to = newEnd
      for (let nextMap = mapIndex + 1; nextMap < maps.length; nextMap += 1) {
        from = maps[nextMap].map(from, -1)
        to = maps[nextMap].map(to, 1)
      }
      const limit = doc.content.size
      from = Math.max(0, Math.min(limit, from))
      to = Math.max(from, Math.min(limit, to))
      ranges.push({ from, to })
    })
  })
  return ranges
}

function changedTopLevelBlocks(transactions, doc) {
  if (!doc.childCount) return []
  const blocks = new Map()
  for (const { from, to } of changedDocumentRanges(transactions, doc)) {
    // findIndex returns one shared object, so the first result is copied.
    const startInfo = { ...doc.content.findIndex(from) }
    const endInfo = doc.content.findIndex(to)
    const startIndex = Math.max(0, startInfo.index - 1)
    const endIndex = Math.min(doc.childCount - 1, endInfo.index + 1)
    let position = startInfo.offset
    for (let index = startInfo.index - 1; index >= startIndex; index -= 1) {
      position -= doc.child(index).nodeSize
    }
    for (let index = startIndex; index <= endIndex; index += 1) {
      const node = doc.child(index)
      blocks.set(index, { index, from: position, node })
      position += node.nodeSize
    }
  }
  return [...blocks.values()]
}

function changedTextContainsFormulaDelimiter(ranges, doc) {
  return ranges.some(({ from, to }) => {
    const contextFrom = Math.max(0, from - 1)
    const contextTo = Math.min(doc.content.size, to + 1)
    return /[$\\[\]()]/u.test(doc.textBetween(contextFrom, contextTo, '\n', ' '))
  })
}

function joinsTextblocks(transactions) {
  return transactions.some(transaction => transaction.mapping.maps.some((map, index) => {
    let joined = false
    map.forEach((from, to, newFrom, newTo) => {
      if (to - from <= newTo - newFrom) return
      const before = transaction.docs[index]
      joined ||= before.resolve(from).parent !== before.resolve(to).parent
    })
    return joined
  }))
}

export const FormulaDelimiters = Extension.create({
  name: 'formulaDelimiters',
  addProseMirrorPlugins() {
    return [new Plugin({
      props: { handlePaste(view, event) {
        const text = event.clipboardData?.getData('text/plain') || event.clipboardData?.getData('text/tab-separated-values')
        const {$from} = view.state.selection
        if (!text || $from.parent.type.spec.code || $from.parent.type.name === 'codeBlock' || $from.marks().some(mark => mark.type.spec.code)) return false
        const parsed = standaloneLatexPaste(text, normalizeFormulaInput)
        if (text.includes('\t') && /[\r\n]/.test(text)) {
          // Prefer existing HTML/Word paste, including merged cells and formatting.
          const html = event.clipboardData.getData('text/html')
          if (/<table\b/i.test(html)) return false
          if (!html && !(parsed && /[\\$]/.test(text))) {
            const grid = spreadsheetTransaction(view.state, text)
            if (grid?.docChanged) {
              event.preventDefault()
              view.dispatch(grid)
              return true
            }
          }
        }
        if (!parsed) return false
        const name = parsed.type === 'inline' ? 'inlineMath' : 'blockMath'
        const mathNode = view.state.schema.nodes[name]
        if (!mathNode) return false
        const transaction = view.state.tr.replaceSelectionWith(mathNode.create({ latex: parsed.latex })).scrollIntoView()
        const generatedUnicode = unicodeScriptFormulas(text.trim()).some(formula => formula.source === text.trim())
        if (!generatedUnicode) transaction.setMeta(UNTRUSTED_LATEX_PASTE_META, true)
        if (!transaction.docChanged) return false
        event.preventDefault()
        view.dispatch(transaction)
        return true
      } },
      appendTransaction(transactions, _oldState, newState) {
        // History already contains the recognition step. Re-running it would
        // rewrite literal delimiters that undo intentionally brought back.
        if (transactions.some(isHistoryTransaction)) return null
        if (!transactions.some(transaction => transaction.docChanged)) return null
        const ranges = changedDocumentRanges(transactions, newState.doc)
        // Joining two paragraphs can complete "$x" + "y$" even when neither
        // delimiter is next to the deleted boundary. Inspect that local block.
        if (!changedTextContainsFormulaDelimiter(ranges, newState.doc) && !joinsTextblocks(transactions)) return null
        const pasted = transactions.some(isClipboardPasteTransaction)
        const conversion = convertDelimitedMath(newState, { bareFormulas: pasted, ranges })
        if (conversion && pasted) conversion.setMeta(UNTRUSTED_LATEX_PASTE_META, true)
        return conversion
      },
    })]
  },
})

export const UnicodeScriptRecognition = Extension.create({
  name: 'unicodeScriptRecognition',
  addProseMirrorPlugins() {
    let editorView
    let pendingRange = null
    return [new Plugin({
      view(view) { editorView = view; return { destroy() { editorView = null } } },
      props: { handleDOMEvents: { blur(view) {
        window.setTimeout(() => {
          if (!view.isDestroyed && !view.composing) view.dispatch(view.state.tr.setMeta('unicodeScriptsComplete', true))
        }, 0)
        return false
      } } },
      appendTransaction(transactions, oldState, newState) {
        if (editorView?.composing) return null
        if (transactions.some(isHistoryTransaction)) { pendingRange = null; return null }
        // Loading/switching a saved document must never rewrite its formulas.
        if (transactions.some(transaction => transaction.getMeta('preventUpdate') || transaction.getMeta('compilationLoad') || transaction.getMeta('unicodeScriptsSkip'))) {
          pendingRange = null
          return null
        }
        const changed = transactions.some(transaction => transaction.docChanged && !transaction.getMeta('unicodeScriptsConverted'))
        if (!changed && transactions.some(transaction => transaction.getMeta('unicodeScriptsConverted'))) {
          if (pendingRange) pendingRange = { from: newState.selection.from, to: newState.selection.to }
          return null
        }
        const complete = transactions.some(transaction => transaction.getMeta('unicodeScriptsComplete'))
        const moved = !oldState.selection.eq(newState.selection)
        if (!complete && !changed && !moved) return null
        if (!changed && !pendingRange) return null
        const ranges = changed ? changedDocumentRanges(transactions, newState.doc) : [pendingRange]
        const pasted = transactions.some(isClipboardPasteTransaction)
        pendingRange = changed && !complete && !pasted ? { from: newState.selection.from, to: newState.selection.to } : null
        const conversion = convertUnicodeScriptMath(newState, {
          ranges,
          deferAtCursor: !complete && !pasted,
        })
        return conversion?.setMeta('unicodeScriptsConverted', true) || null
      },
    })]
  },
})

export const HeadingRecognition = Extension.create({
  name: 'headingRecognition',
  addProseMirrorPlugins() {
    const typedKey = new PluginKey('headingRecognition')
    return [new Plugin({
      key: typedKey,
      // Where the paragraph being typed starts; opening or clicking through a document converts nothing.
      state: {
        init: () => null,
        apply(transaction, typed, _oldState, { selection: { $from } }) {
          const start = $from.depth ? $from.before(1) : null
          if (transaction.docChanged) return isHistoryTransaction(transaction) || transaction.getMeta('addToHistory') === false ? null : start
          return typed === start ? typed : null
        },
      },
      appendTransaction(transactions, oldState, newState) {
        const changed = transactions.some(transaction => transaction.docChanged)
        const left = changed ? null : typedKey.getState(oldState)
        if (!changed && (left == null || typedKey.getState(newState) != null)) return null
        const activeIndex = newState.selection.$from.depth ? newState.selection.$from.index(0) : -1
        const pasted = transactions.some(isClipboardPasteTransaction)
        const replacements = []
        const blocks = changed ? changedTopLevelBlocks(transactions, newState.doc)
          : [{ index: newState.doc.resolve(left).index(0), from: left, node: newState.doc.nodeAt(left) }]
        for (const { index, from, node } of blocks) {
          if (!['paragraph', 'heading'].includes(node.type.name)) continue
          // Ordinary typing defers heading recognition until the caret leaves
          // the paragraph. Only a soft line break could split it immediately.
          if (index === activeIndex && !pasted && node.type.name === 'paragraph'
            && !node.content.content.some(child => child.type.name === 'hardBreak')) continue
          const source = node.toJSON()
          const normalized = normalizeHeadingBlocks(source)
          if (index === activeIndex && node.type.name !== 'heading' && normalized.length === 1 && !pasted) continue
          if (normalized.length !== 1 || normalized[0] !== source) {
            const replacement = normalized.map(block => newState.schema.nodeFromJSON(block))
            replacements.push({
              from,
              to: from + node.nodeSize,
              nodes: replacement,
              updateAttributes: replacement.length === 1 && node.type.name === 'heading' && replacement[0].type === node.type,
            })
          }
        }
        if (!replacements.length) return null
        const transaction = newState.tr
        for (const replacement of replacements.reverse()) {
          if (replacement.updateAttributes) {
            transaction.setNodeMarkup(replacement.from, replacement.nodes[0].type, replacement.nodes[0].attrs, replacement.nodes[0].marks)
          } else {
            transaction.replaceWith(replacement.from, replacement.to, replacement.nodes)
          }
        }
        return transaction.docChanged ? transaction : null
      },
    })]
  },
})



// TipTap creates the editor view with its node views, then <EditorContent>
// installs them a second time. The getter returns new functions on every read,
// so ProseMirror sees changed node views and rebuilds the whole document's DOM
// (every paragraph and formula) right after it was first built, which forces a
// second full style and layout pass when a long document opens. The second
// install only matters for React node views; this editor has none (formulas,
// images and resizable tables are plain DOM), so it is skipped whenever the
// view already has a node view for every node type.
export const StableNodeViews = Extension.create({
  name: 'stableNodeViews',
  onBeforeCreate() {
    const editor = this.editor
    const install = editor.createNodeViews.bind(editor)
    editor.createNodeViews = () => {
      const installed = editor.view?.props?.nodeViews
      // Extensions without a node view appear as an `undefined` entry.
      const wanted = Object.entries(editor.extensionManager.nodeViews).filter(([, view]) => typeof view === 'function').map(([name]) => name)
      if (installed && wanted.every(name => typeof installed[name] === 'function')) return
      install()
    }
  },
})
