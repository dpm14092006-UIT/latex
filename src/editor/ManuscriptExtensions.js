import { Extension } from '@tiptap/core'
import { ImageBlock } from '../services/images/ImageBlock.js'
import { Plugin, Selection } from '@tiptap/pm/state'
import StarterKit from '@tiptap/starter-kit'
import Placeholder from '@tiptap/extension-placeholder'
import { CachedBlockMath as BlockMath, CachedInlineMath as InlineMath } from '../services/math/CachedMath.js'
import { TableRow, TableCell, TableHeader } from '@tiptap/extension-table'
import TextAlign from '@tiptap/extension-text-align'
import { AcademicAttributes, AcademicTable, Citation, CrossReference, Footnote } from '../services/document/AcademicNodes.js'
import { richTextExtensions } from '../services/document/RichTextExtensions.js'
import { DocumentParts } from './DocumentParts.js'
import { ReferenceNumbers } from './ReferenceNumbers.js'
import { FormulaDelimiters, HeadingRecognition, StableNodeViews, ThreeLevelHeading, UnicodeScriptRecognition } from './EditorExtensions.js'

// The browser puts the caret in a table's or image's non-editable controls when
// that block opens or ends the document, and typing is then lost.
const DocumentEdgeNavigation = Extension.create({
  name: 'documentEdgeNavigation',
  addKeyboardShortcuts() {
    const move = end => () => {
      const { state, view } = this.editor
      const block = end ? state.doc.lastChild : state.doc.firstChild
      if (!block || block.isTextblock) return false
      view.dispatch(state.tr.setSelection(end ? Selection.atEnd(state.doc) : Selection.atStart(state.doc)).scrollIntoView())
      // Also place the DOM caret when the selection itself did not change.
      view.focus()
      return true
    }
    return { 'Mod-Home': move(false), 'Mod-End': move(true), 'Cmd-ArrowUp': move(false), 'Cmd-ArrowDown': move(true) }
  },
})

export function manuscriptExtensions(summaryModeRef, editFormula) {
  return [
    StableNodeViews,
    DocumentEdgeNavigation,
    DocumentParts.configure({ readOnly: () => summaryModeRef.current }),
    Extension.create({
      name: 'compilationReadOnly',
      addProseMirrorPlugins() {
        return [new Plugin({ filterTransaction: transaction => !summaryModeRef.current || !transaction.docChanged || transaction.getMeta('compilationLoad') === true })]
      },
    }),
    StarterKit.configure({ heading: false, orderedList: false }),
    ThreeLevelHeading,
    Placeholder.configure({ placeholder: 'Bắt đầu viết nội dung của bạn…' }),
    BlockMath.configure({
      // Editing starts from the node's LaTeX; a leftover "Gõ thường" mode would show the previous plain text instead.
      katexOptions: { throwOnError: false, displayMode: true },
      onClick: (node, pos) => editFormula(node.attrs.latex, pos, 'block'),
    }),
    InlineMath.configure({
      katexOptions: { throwOnError: false, displayMode: false },
      onClick: (node, pos) => editFormula(node.attrs.latex, pos, 'inline'),
    }),
    TextAlign.configure({ types: ['heading', 'paragraph'], alignments: ['left', 'center', 'right', 'justify'] }),
    ...richTextExtensions,
    AcademicAttributes, Citation, CrossReference, Footnote, ReferenceNumbers,
    AcademicTable.configure({ resizable: true }),
    TableRow,
    TableHeader,
    TableCell,
    ImageBlock,
    FormulaDelimiters,
    UnicodeScriptRecognition,
    HeadingRecognition,
  ]
}
