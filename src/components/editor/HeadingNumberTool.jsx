import { useEffect, useRef, useState } from 'react'
import { headingPrefix, numberButtons, numberKey, setHeadingNumber } from '../../editor/HeadingNumbers.js'

export default function HeadingNumberTool({ editor, readOnly }) {
  const dialog = useRef(null)
  const input = useRef(null)
  const [target, setTarget] = useState(null)
  useEffect(() => {
    if (!editor || readOnly) return
    editor.registerPlugin(numberButtons(pos => setTarget({ pos, doc: editor.state.doc })))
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
  const apply = value => {
    if (node && target.doc === editor.state.doc) editor.view.dispatch(setHeadingNumber(editor.state, target.pos, value))
    dialog.current.close()
  }
  return <>
    <button type="button" className="studio-ribbon-tool" disabled={!editor || readOnly} onMouseDown={event => event.preventDefault()} onClick={choose}>Số mục</button>
    <dialog ref={dialog} className="heading-dialog" aria-label="Số mục" onClose={() => { setTarget(null); editor?.commands.focus() }}>
      <form className="studio-dialog-body" onSubmit={event => { event.preventDefault(); apply(input.current.value) }}>
        {node ? <>
          <label htmlFor="heading-number">Số mục</label>
          <input id="heading-number" ref={input} defaultValue={headingPrefix(node).number} required pattern="[0-9]{1,3}([.][0-9]{1,3}){0,2}" placeholder="3.1" title="Nhập 3, 3.1 hoặc 3.1.1" />
          <p>Nhập 3, 3.1 hoặc 3.1.1 để đặt tiêu đề cấp 1, 2 hoặc 3.</p>
        </> : <p>Hãy chọn một tiêu đề hoặc một đoạn văn trong bản thảo.</p>}
        <div>
          {node && headingPrefix(node).number && <button type="button" className="sheet-outline" onClick={() => apply('')}>Bỏ số</button>}
          <button type="button" className="sheet-action" onClick={() => dialog.current.close()}>Hủy</button>
          {node && <button className="sheet-primary" type="submit">Áp dụng</button>}
        </div>
      </form>
    </dialog>
  </>
}
