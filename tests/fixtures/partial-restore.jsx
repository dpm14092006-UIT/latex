import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Editor } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { EditorContent } from '@tiptap/react'
import PartialRestore from '../../src/components/versions/PartialRestore.jsx'

const paragraph = text => ({ type: 'paragraph', content: [{ type: 'text', text }] })
const heading = text => ({ type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text }] })
const historicalTask = { id: 'task', title: 'Bản thảo', sourceEdited: false, document: { type: 'doc', content: [heading('Chương I'), paragraph('Đoạn cũ'), heading('Chương II'), paragraph('Nội dung cũ') ] } }
const currentTask = { ...historicalTask, document: { type: 'doc', content: [heading('Chương I'), paragraph('Đoạn hiện tại'), heading('Chương II'), paragraph('Giữ nguyên chương sau')] } }
function Fixture() {
  const [editor, setEditor] = useState(null)
  const [, setRevision] = useState(0)
  useEffect(() => {
    const instance = new Editor({ extensions: [StarterKit], content: currentTask.document })
    setEditor(instance)
    return () => instance.destroy()
  }, [])
  if (!editor) return <p>Editor loading</p>
  return <>
    <EditorContent editor={editor} />
    <PartialRestore historicalTask={historicalTask} currentTask={currentTask} editor={editor} safeMatch onChanged={() => setRevision(value => value + 1)} />
  </>
}

createRoot(globalThis.document.getElementById('root')).render(<Fixture />)
