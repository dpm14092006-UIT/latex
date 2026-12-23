import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { headingPrefix, numberButtons, numberKey, setHeadingNumber } from '../../editor/HeadingNumbers.js'
import { REFERENCE_REFRESH } from '../../editor/ReferenceNumbers.js'

export default function HeadingNumberTool({ editor, readOnly }) {
  const dialog = useRef(null)
  const input = useRef(null)
  const [target, setTarget] = useState(null)
  useEffect(() => {
    if (!editor || readOnly) return
    // First, so that its Enter runs before the one that splits a heading.
    editor.registerPlugin(numberButtons(pos => setTarget({ pos, doc: editor.state.doc }), () => editor.storage.referenceNumbers.numbering, REFERENCE_REFRESH), (plugin, plugins) => [plugin, ...plugins])
    return () => { if (!editor.isDestroyed) editor.unregisterPlugin(numberKey) }
  }, [editor, readOnly])
  useEffect(() => {
    if (!target) return
    dialog.current.showModal()
    input.current?.select()
  }, [target])
  const choose = () => {
    const { doc, selection: { $from, $to } } = editor.state
    const valid = $from.depth === 1 && $from.sameParent($to) && ['paragraph', 'heading'].includes($from.parent.type.name)
    setTarget({ doc, pos: valid ? $from.before() : null })
  }
  const node = target?.pos != null && target.doc === editor?.state.doc ? target.doc.nodeAt(target.pos) : null
  const number = node ? headingPrefix(node).number : ''
  const automatic = editor?.storage.referenceNumbers.numbering.automaticHeadings
  const apply = value => {
    if (node && target.doc === editor.state.doc) editor.view.dispatch(setHeadingNumber(editor.state, target.pos, value))
    dialog.current.close()
  }
  return <>
    <button type="button" className="studio-ribbon-tool" disabled={!editor || readOnly} onMouseDown={event => event.preventDefault()} onClick={choose}>Số mục</button>
    {target && createPortal(<dialog ref={dialog} className="studio-dialog heading-dialog" aria-labelledby="heading-dialog-title" onClose={() => { setTarget(null); editor?.commands.focus() }}>
      <form onSubmit={event => { event.preventDefault(); apply(input.current.value) }}>
        <header className="studio-dialog-head"><h2 id="heading-dialog-title">Số mục</h2></header>
        <div className="studio-dialog-body">
          {node ? <>
            <input ref={input} id="heading-number" className="field" aria-label="Số mục" defaultValue={number} required={!automatic} pattern="[0-9]{1,3}([.][0-9]{1,3}){0,2}" placeholder="3.1" title="Nhập 3, 3.1 hoặc 3.1.1" />
            <p className="studio-dialog-note">3 là tiêu đề cấp 1, 3.1 là cấp 2, 3.1.1 là cấp 3.{automatic && ' Để trống thì tiêu đề dùng số tự động.'}</p>
          </> : <p>Hãy chọn một tiêu đề hoặc một đoạn văn trong bản thảo.</p>}
        </div>
        <footer className="studio-dialog-foot">
          {number && <button type="button" className="sheet-action foot-start" onClick={() => apply('')}>Bỏ số</button>}
          <button type="button" className="sheet-outline" onClick={() => dialog.current.close()}>{node ? 'Hủy' : 'Đóng'}</button>
          {node && <button type="submit" className="sheet-primary">Áp dụng</button>}
        </footer>
      </form>
    </dialog>, globalThis.document.querySelector('.mono-root') || globalThis.document.body)}
  </>
}
