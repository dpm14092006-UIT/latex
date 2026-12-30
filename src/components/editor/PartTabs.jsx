import { useEditorState } from '@tiptap/react'
import { ChevronDown } from 'lucide-react'
import { openPart, partsState, togglePartPage } from '../../editor/DocumentParts.js'
import PopoverMenu from '../shared/PopoverMenu.jsx'

const TABS = [['body', 'Bài viết'], ['appendix', 'Phụ lục'], ['references', 'Tài liệu tham khảo']]

/** Tabs for the text, the appendix and the reference list of one document; the PDF joins them in this order. */
export default function PartTabs({ editor, twoColumn, bibliography, onOpenReferences }) {
  const { active, newPage, filled } = useEditorState({
    editor,
    selector: ({ editor: current }) => {
      const { parts, active } = partsState(current.state)
      return { active, newPage: Boolean(parts.find(part => part.id === active)?.newPage), filled: parts.map(part => part.id).join() }
    },
  })
  const hasPart = id => id === 'body' || filled.split(',').includes(id)
  return <div className="part-tabs">
    <div role="tablist" aria-label="Phần của tài liệu">
      {TABS.map(([id, label]) => <button key={id} type="button" role="tab" aria-selected={active === id} className={hasPart(id) ? '' : 'is-empty'}
        onMouseDown={event => event.preventDefault()} onClick={() => openPart(editor, id, { newPage: !twoColumn })}>{label}</button>)}
    </div>
    {active !== 'body' && <PopoverMenu className="part-tabs-page" label="Vị trí trong PDF" title="Vị trí trong PDF" items={[
      { label: 'Tiếp ngay sau phần trước', current: !newPage, run: () => { if (newPage) togglePartPage(editor) } },
      { label: 'Bắt đầu ở trang mới', current: newPage, run: () => { if (!newPage) togglePartPage(editor) } },
    ]}>{newPage ? 'Trang mới' : 'Nối tiếp'}<ChevronDown size={11} /></PopoverMenu>}
    {active === 'references' && bibliography && <button type="button" className="part-tabs-note" onClick={onOpenReferences}>Tài liệu BibTeX được trích dẫn sẽ tự vào danh mục</button>}
  </div>
}
