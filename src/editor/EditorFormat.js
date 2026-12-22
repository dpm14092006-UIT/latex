import { tableCaptionParts } from '../services/tables/TableCaptions.js'

const markNames = ['bold', 'italic', 'underline', 'superscript', 'subscript']
const alignments = ['left', 'center', 'right', 'justify']
const cached = new WeakMap()

function tableFields(attrs) {
  const { tableNumber, caption } = tableCaptionParts(attrs)
  return { tableNumber, tableCaption: caption, tableLabel: attrs.label || '' }
}

// Typing has an empty selection. Resolve local marks and ancestors once
// instead of asking Tiptap to scan the selection for each toolbar button.
function caretFormat({ selection: { $from }, storedMarks }) {
  const surrounding = $from.marks()
  const marks = storedMarks || surrounding
  const font = marks.find(mark => mark.type.name === 'textStyle')
    || (storedMarks && surrounding.find(mark => mark.type.name === 'textStyle'))
  const format = {
    fontSize: font?.attrs.fontSize || '', align: '', paragraphStyle: 'paragraph',
    inTable: false, bulletList: false, orderedList: false,
  }
  for (const name of markNames) format[name] = marks.some(mark => mark.type.name === name)
  for (let depth = $from.depth; depth > 0; depth--) {
    const node = $from.node(depth)
    const name = node.type.name
    if (!format.align && alignments.includes(node.attrs.textAlign)) format.align = node.attrs.textAlign
    if (name === 'heading') format.paragraphStyle = 'heading-' + node.attrs.level
    if (name === 'orderedList' || name === 'bulletList') format[name] = true
    if (name === 'table' && !format.inTable) Object.assign(format, { inTable: true }, tableFields(node.attrs))
  }
  return format
}

// Keep Tiptap's selection semantics for mixed marks, node and cell selections.
function rangeFormat(editor) {
  const inTable = editor.isActive('table')
  const level = [1, 2, 3].find(level => editor.isActive('heading', { level }))
  return {
    fontSize: editor.getAttributes('textStyle').fontSize || '',
    align: alignments.find(textAlign => editor.isActive({ textAlign })) || '',
    paragraphStyle: level ? 'heading-' + level : 'paragraph',
    inTable, ...(inTable ? tableFields(editor.getAttributes('table')) : {}),
    bulletList: editor.isActive('bulletList'), orderedList: editor.isActive('orderedList'),
    ...Object.fromEntries(markNames.map(name => [name, editor.isActive(name)])),
  }
}

export function editorFormat({ editor }) {
  if (!editor || editor.isDestroyed) return {}
  const state = editor.state
  const prior = cached.get(editor)
  // A selection holds its document. Identical immutable selection + stored
  // marks therefore also cover decoration-only pagination transactions.
  if (prior && prior.selection === state.selection && prior.storedMarks === state.storedMarks) return prior.format
  const format = state.selection.empty ? caretFormat(state) : rangeFormat(editor)
  cached.set(editor, { selection: state.selection, storedMarks: state.storedMarks, format })
  return format
}
