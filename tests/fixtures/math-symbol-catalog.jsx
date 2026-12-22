import { useCallback, useState } from 'react'
import { createRoot } from 'react-dom/client'
import ProjectTools from '../../src/components/review/ProjectTools.jsx'
import { createProject, createTask } from '../../src/services/workspace/WorkspaceData.js'

const project = createProject('Ký hiệu', createTask('Toán', { type: 'doc', content: [
  { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'Công thức' }] },
  { type: 'paragraph', content: [{ type: 'inlineMath', attrs: { latex: '\\alpha + x = \\mathbb{R}' } }] },
  { type: 'paragraph', content: [{ type: 'inlineMath', attrs: { latex: 'x^2 + \\alpha' } }] },
] }))
globalThis.__workspace = { projects: [project], activeProjectId: project.id }
globalThis.__opened = null

function Harness() {
  const [, setRevision] = useState(0)
  const read = useCallback(() => globalThis.__workspace, [])
  const apply = useCallback(next => {
    globalThis.__workspace = { ...globalThis.__workspace, projects: globalThis.__workspace.projects.map(item => item.id === next.id ? next : item) }
    setRevision(value => value + 1)
  }, [])
  const open = useCallback((projectId, row) => { globalThis.__opened = { projectId, row } }, [])
  return <ProjectTools tool="review" read={read} apply={apply} locked={false} open={open} close={() => {}} />
}

createRoot(globalThis.document.getElementById('root')).render(<Harness />)
