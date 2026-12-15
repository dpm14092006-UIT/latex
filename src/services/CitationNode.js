import { Node } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { ReplaceStep } from '@tiptap/pm/transform'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import { citationKeys, citationLabel, citationNumbers, describeEntry } from './Bibliography.js'

export const citationPluginKey = new PluginKey('citationNumbers')
export const CITATION_REFRESH = 'citationRefresh'

function citationPositions(doc) {
  const positions = []
  doc.descendants((node, pos) => {
    if (node.type.name === 'citation') positions.push({ pos, size: node.nodeSize, key: node.attrs.key, mode: node.attrs.mode, sourceText: node.attrs.sourceText || '' })
  })
  return positions
}

const citationSignature = positions => JSON.stringify(positions.map(({ key, mode, sourceText }) => [key, mode, sourceText]))

// A plain replacement (including Enter or Backspace) only changes citation
// numbering if a citation entered or left the replaced range. Check each step
// against its own starting document. Structural/attribute edits use the full path.
function preservesCitations(tr, empty) {
  let touched = false
  const check = node => {
    if (node.type.name === 'citation') touched = true
    return !touched
  }
  return tr.steps.every((step, i) => {
    if (!(step instanceof ReplaceStep)) return false
    if (step.slice.content.size) step.slice.content.descendants(check)
    if (!empty && step.from !== step.to) tr.docs[i].nodesBetween(step.from, step.to, check)
    return !touched
  })
}

// Ordinary typing maps previous decorations instead of re-deriving labels
// (the full rebuild costs tens of milliseconds per keystroke with hundreds of citations).
function citationState(doc, storage, previous = null, mapping = null) {
  const positions = citationPositions(doc)
  const signature = citationSignature(positions)
  if (previous && mapping && previous.signature === signature) {
    const decorations = previous.decorations.map(mapping, doc)
    const mapped = decorations.find().map(decoration => decoration.from).sort((a, b) => a - b)
    if (mapped.length === positions.length && mapped.every((from, index) => from === positions[index].pos)) return { decorations, signature }
  }
  return { decorations: citationDecorations(doc, storage, positions), signature }
}

function citationDecorations(doc, storage, citations) {
  const positions = citations.map(item => ({ ...item, keys: citationKeys(item.key) }))
  const occurrences = positions.map(item => item.keys)
  const entries = storage.entries || []
  const byKey = new Map(entries.map(entry => [entry.key, entry]))
  const numbers = citationNumbers(occurrences, entries, storage.style)
  return DecorationSet.create(doc, positions.map(({ pos, size, keys, mode, sourceText }) => {
    const missing = keys.filter(key => !byKey.has(key))
    const title = keys.map(key => {
      const entry = byKey.get(key)
      if (!entry) return `${key}: chưa có trong danh mục tài liệu`
      const info = describeEntry(entry)
      return `${numbers.get(key) ? `[${numbers.get(key)}] ` : ''}${[info.authors, info.year, info.title].filter(Boolean).join(' · ')}`
    }).join('\n')
    const attrs = { title }
    // Automatically linked citations keep the exact source phrase in the
    // editor. Their formatted bibliography label is generated only on export.
    if (!sourceText) attrs['data-citation-label'] = citationLabel(keys, numbers, byKey, storage.style, mode)
    if (missing.length) attrs['data-citation-missing'] = 'true'
    return Decoration.node(pos, pos + size, attrs)
  }))
}

export const Citation = Node.create({
  name: 'citation', group: 'inline', inline: true, atom: true, selectable: true,
  addStorage() { return { entries: [], style: 'apa', onOpen: null } },
  addAttributes() {
    return {
      key: { default: '', parseHTML: element => element.getAttribute('data-key') || '' },
      mode: { default: 'parenthetical', parseHTML: element => element.getAttribute('data-citation-mode') === 'narrative' ? 'narrative' : 'parenthetical' },
      sourceText: {
        default: '',
        parseHTML: element => element.getAttribute('data-citation-source') || '',
        renderHTML: attributes => attributes.sourceText ? { 'data-citation-source': attributes.sourceText } : {},
      },
      sourceParts: {
        default: null,
        parseHTML: element => {
          try {
            const value = JSON.parse(element.getAttribute('data-citation-parts') || 'null')
            return Array.isArray(value) ? value : null
          } catch { return null }
        },
        renderHTML: attributes => Array.isArray(attributes.sourceParts) ? { 'data-citation-parts': JSON.stringify(attributes.sourceParts) } : {},
      },
    }
  },
  parseHTML() { return [{ tag: 'span[data-type="citation"]' }] },
  renderHTML({ node, HTMLAttributes }) {
    return ['span', {
      ...HTMLAttributes,
      'data-type': 'citation',
      'data-key': node.attrs.key,
      'data-citation-mode': node.attrs.mode,
      class: 'academic-reference academic-citation',
    }, ['span', { class: 'academic-citation-key' }, node.attrs.sourceText || `[@${node.attrs.key}]`]]
  },
  renderText({ node }) { return node.attrs.sourceText || `[@${node.attrs.key}]` },
  addKeyboardShortcuts() {
    return { 'Mod-Shift-c': () => { this.storage.onOpen?.(); return Boolean(this.storage.onOpen) } }
  },
  addProseMirrorPlugins() {
    const storage = this.storage
    return [new Plugin({
      key: citationPluginKey,
      state: {
        init: (_, state) => citationState(state.doc, storage),
        apply: (tr, value) => {
          if (tr.getMeta(CITATION_REFRESH)) return citationState(tr.doc, storage)
          if (!tr.docChanged) return value
          const empty = value.decorations === DecorationSet.empty
          if (preservesCitations(tr, empty)) {
            return empty ? value : { ...value, decorations: value.decorations.map(tr.mapping, tr.doc) }
          }
          return citationState(tr.doc, storage, value, tr.mapping)
        },
      },
      props: {
        decorations: state => citationPluginKey.getState(state).decorations,
        handleClickOn: (view, pos, node) => {
          if (node.type.name !== 'citation' || !storage.onOpen) return false
          storage.onOpen({ pos, keys: citationKeys(node.attrs.key), mode: node.attrs.mode, node })
          return true
        },
      },
    })]
  },
})
