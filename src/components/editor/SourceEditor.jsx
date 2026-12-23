import { useEffect, useRef } from 'react'
import { EditorState } from '@codemirror/state'
import { EditorView, keymap, lineNumbers, highlightActiveLine, drawSelection } from '@codemirror/view'
import { history, historyKeymap, defaultKeymap, indentWithTab, isolateHistory, redo, selectAll, undo } from '@codemirror/commands'
import { highlightSelectionMatches, openSearchPanel, searchKeymap } from '@codemirror/search'
import { HighlightStyle, StreamLanguage, syntaxHighlighting, bracketMatching } from '@codemirror/language'
import { tags } from '@lezer/highlight'
import { stex } from '@codemirror/legacy-modes/mode/stex'
import { acceptsSourceEdit } from '../../services/document/DocumentLimits.js'
import { sourceSpellingField, setSourceSpelling } from '../../services/spellcheck/SourceSpellcheckExtension.js'

// Keep CodeMirror confined to the lazy editor, including spelling actions.
class SourceView extends EditorView {
  showSpelling(errors) {
    this.dispatch({ effects: setSourceSpelling.of(errors) })
  }

  replaceSpelling(from, original, insert) {
    const to = from + original.length
    if (this.state.doc.sliceString(from, to) !== original) return false
    this.dispatch({ changes: { from, to, insert }, selection: { anchor: from + insert.length }, annotations: isolateHistory.of('full') })
    this.focus()
    return this.state.doc.sliceString(from, from + insert.length) === insert
  }

  selectSpelling(anchor, length) {
    this.dispatch({ selection: { anchor, head: anchor + length }, effects: EditorView.scrollIntoView(anchor, { y: 'center' }) })
  }

  // The Edit menu acts on the source while it is the view on screen.
  menuCommand(name) {
    ({ undo, redo, selectAll, find: openSearchPanel, replace: openSearchPanel })[name](this)
    if (name === 'replace') this.dom.querySelector('.cm-search [name="replace"]')?.focus()
    else if (name !== 'find') this.focus()
  }
}

const searchPhrases = {
  Find: 'Tìm', Replace: 'Thay bằng', next: 'Tiếp', previous: 'Trước', all: 'Chọn hết', 'match case': 'Phân biệt hoa thường',
  regexp: 'Biểu thức chính quy', 'by word': 'Nguyên từ', replace: 'Thay', 'replace all': 'Thay hết', close: 'Đóng',
  'current match': 'kết quả hiện tại', 'on line': 'ở dòng', 'replaced match on line $': 'đã thay ở dòng $', 'replaced $ matches': 'đã thay $ chỗ',
  'Go to line': 'Đến dòng', go: 'Đi',
}

// Two-colour syntax: structure is carried by weight and slant instead of hue.
const monochromeHighlight = HighlightStyle.define([
  { tag: [tags.keyword, tags.macroName, tags.function(tags.variableName), tags.tagName], fontWeight: 'var(--code-weight, 700)', color: 'var(--code-command, inherit)' },
  { tag: [tags.comment, tags.lineComment, tags.blockComment], fontStyle: 'italic', opacity: '.55' },
  { tag: [tags.bracket, tags.paren, tags.squareBracket, tags.brace], fontWeight: 'var(--code-weight, 700)', color: 'var(--code-mark, inherit)' },
  { tag: [tags.number, tags.bool], fontStyle: 'italic' },
  { tag: tags.invalid, textDecoration: 'line-through' },
])

export default function SourceEditor({ readOnly = false, value, onChange, onLimitError, errorLine, identity, onReady }) {
  const host = useRef(null), view = useRef(null), callback = useRef(onChange), external = useRef(false), lastLocalValue = useRef(value)
  const rejected = useRef(onLimitError)
  callback.current = onChange
  rejected.current = onLimitError
  useEffect(() => {
    lastLocalValue.current = value
    const instance = new SourceView({ parent: host.current, state: EditorState.create({ doc: value, extensions: [
      EditorView.lineWrapping,
      EditorState.readOnly.of(readOnly), EditorView.editable.of(!readOnly), EditorState.phrases.of(searchPhrases),
      lineNumbers(), highlightActiveLine(), drawSelection(), history(), bracketMatching(), highlightSelectionMatches(), sourceSpellingField,
      EditorState.transactionFilter.of(transaction => {
        if (!transaction.docChanged || external.current || acceptsSourceEdit(transaction.startState.doc.toString(), transaction.newDoc.toString())) return transaction
        rejected.current?.('Source LaTeX vượt giới hạn 800 KB. Thao tác vừa nhập chưa được áp dụng; hãy giảm nội dung trước khi biên dịch.')
        return []
      }),
      syntaxHighlighting(monochromeHighlight), StreamLanguage.define(stex),
      keymap.of([...defaultKeymap, ...historyKeymap, ...searchKeymap, indentWithTab]),
      EditorView.contentAttributes.of({ 'aria-label': 'Mã nguồn LaTeX đầy đủ', spellcheck: 'false' }),
      EditorView.theme({
        '&': { height: '100%', fontSize: '12px', backgroundColor: 'var(--bg)', color: 'var(--fg)' },
        '.cm-scroller': { overflow: 'auto', fontFamily: 'var(--font-mono)', lineHeight: '1.75' },
        '.cm-content': { caretColor: 'var(--fg)' },
        '.cm-gutters': { backgroundColor: 'var(--bg)', color: 'var(--fg)', borderRight: '1px solid var(--fg)' },
        '.cm-lineNumbers .cm-gutterElement': { padding: '0 10px 0 12px', fontSize: '10px' },
        '.cm-activeLine': { backgroundColor: 'transparent', boxShadow: 'inset 3px 0 0 var(--fg)' },
        '.cm-activeLineGutter': { color: 'var(--bg)', backgroundColor: 'var(--fg)' },
        '.cm-cursor': { borderLeftColor: 'var(--fg)', borderLeftWidth: '2px' },
        '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection': { backgroundColor: 'var(--fg) !important', color: 'var(--bg)' },
        '.cm-selectionMatch': { backgroundColor: 'transparent', outline: '1px dashed var(--fg)' },
        '&.cm-focused .cm-matchingBracket': { backgroundColor: 'transparent', outline: '1px solid var(--fg)' },
        '.cm-panels': { backgroundColor: 'var(--bg)', color: 'var(--fg)', borderTop: '1px solid var(--fg)' },
        '.cm-searchMatch': { backgroundColor: 'transparent', outline: '1px solid var(--fg)' },
        '.cm-panels.cm-panels-bottom': { borderTop: '1px solid var(--line)' },
        '.cm-panel.cm-search': { padding: '10px 44px 10px 16px', font: '13px/20px var(--font-sans)' },
        '.cm-panel.cm-search label': { display: 'inline-flex', alignItems: 'center', gap: '6px', margin: '4px 12px 4px 4px', fontSize: '12px', color: 'var(--muted)' },
        '.cm-panel.cm-search input[type=checkbox]': { width: '14px', height: '14px', margin: '0', accentColor: 'var(--fg)' },
        '.cm-panel.cm-search [name=close]': { top: '10px', right: '12px', width: '28px', height: '28px', fontSize: '18px', cursor: 'pointer' },
        '.cm-textfield': { width: '240px', height: '30px', margin: '4px 6px 4px 0', padding: '0 10px', border: '1px solid var(--line-strong)', borderRadius: '4px', fontSize: '13px' },
        '.cm-button': { height: '30px', margin: '4px 6px 4px 0', padding: '0 10px', border: '1px solid var(--line-strong)', borderRadius: '4px', backgroundImage: 'none', fontSize: '13px', cursor: 'pointer' },
        '.cm-button:hover': { backgroundColor: 'var(--hover)' },
      }),
      EditorView.updateListener.of(update => {
        if (!update.docChanged || external.current) return
        const nextValue = update.state.doc.toString()
        lastLocalValue.current = nextValue
        callback.current(nextValue)
      }),
    ] }) })
    view.current = instance
    onReady?.(instance)
    return () => { onReady?.(null); instance.destroy(); view.current = null }
  // The editor instance is recreated when the document identity changes; the following effect applies later value updates.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [identity, readOnly, onReady])
  useEffect(() => {
    const instance = view.current
    if (!instance || value === lastLocalValue.current) return
    if (value !== instance.state.doc.toString()) {
      external.current = true
      instance.dispatch({ changes: { from: 0, to: instance.state.doc.length, insert: value } })
      external.current = false
    }
    lastLocalValue.current = value
  }, [value])
  useEffect(() => {
    const instance = view.current
    if (!instance || !errorLine) return
    // A compile finishing in the background must not replace text the user has selected.
    if (!instance.state.selection.main.empty) return
    const line = instance.state.doc.line(Math.min(instance.state.doc.lines, Math.max(1, errorLine)))
    instance.dispatch({ selection: { anchor: line.from, head: line.to }, effects: EditorView.scrollIntoView(line.from, { y: 'center' }) })
  }, [errorLine])
  return <div ref={host} className="studio-source-editor min-h-0 flex-1 overflow-hidden" />
}
