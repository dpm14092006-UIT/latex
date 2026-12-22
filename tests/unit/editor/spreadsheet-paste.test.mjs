import assert from 'node:assert/strict'
import test from 'node:test'
import { getSchema } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { Table, TableCell, TableHeader, TableRow } from '@tiptap/extension-table'
import { EditorState, TextSelection } from '@tiptap/pm/state'
import { parseSpreadsheetText, spreadsheetTransaction } from '../../../src/editor/SpreadsheetPaste.js'
import { isValidDocument } from '../../../src/services/document/DocumentData.js'
import { isClipboardPasteTransaction } from '../../../src/services/latex/UntrustedLatex.js'
import { FormulaDelimiters } from '../../../src/editor/EditorExtensions.js'

const schema = getSchema([StarterKit, Table, TableCell, TableHeader, TableRow])
const state = EditorState.create({ schema })
const sample = '\uFEFFTên\tMã\tGhi chú\r\n"Hà\tNội"\t001\t"có ""dấu""\r\nxuống dòng"\r\nA\tB\t\r\n'

test('Excel TSV preserves accents, embedded delimiters, empty cells and leading zeros', () => {
  assert.deepEqual(parseSpreadsheetText(sample), [
    ['Tên', 'Mã', 'Ghi chú'], ['Hà\tNội', '001', 'có "dấu"\nxuống dòng'], ['A', 'B', ''],
  ])
  assert.deepEqual(parseSpreadsheetText('A\tB\nC\t'), [['A', 'B'], ['C', '']])
})

test('ambiguous, malformed or oversized text falls through intact', () => {
  for (const s of ['a\tb', 'a\nb', '\tx\n\ty', 'a\tb\nc', 'a\tb\nc\t"', 'a\tb\nc\t"x"y',
    'a\t'.repeat(256) + 'b\nx\ty', 'a\tb\n'.repeat(5001), 'a\tb\nc\t' + 'x'.repeat(1_000_000)]) {
    assert.equal(parseSpreadsheetText(s), null)
  }
})

test('spreadsheet produces a valid native table and never nests it inside another cell', () => {
  const tr = spreadsheetTransaction(state, sample)
  assert.equal(isClipboardPasteTransaction(tr), true)
  assert.equal(isValidDocument(tr.doc.toJSON()), true)
  const grid = tr.doc.firstChild
  assert.equal(grid.type.name, 'table')
  assert.equal(grid.child(1).child(2).firstChild.child(1).type.name, 'hardBreak')
  const nested = EditorState.create({ doc: tr.doc, selection: TextSelection.create(tr.doc, 4) })
  assert.equal(spreadsheetTransaction(nested, sample), null)
})

test('paste handler honors HTML and inserts spreadsheet formulas as literal text', () => {
  const handler = FormulaDelimiters.config.addProseMirrorPlugins()[0].props.handlePaste
  let result
  const view = { state, dispatch(tr) { result = tr } }
  const paste = (text, html) => handler(view, {
    clipboardData: { getData(type) { return type === 'text/html' ? html : text } },
    preventDefault() {},
  })
  assert.equal(paste(sample, '<table></table>'), false)
  assert.equal(paste(sample, '<p>Text</p>'), false)
  assert.equal(paste('a\tb\n=2+2\t3', ''), true)
  assert.equal(result.doc.firstChild.child(1).child(0).textContent, '=2+2')
})
