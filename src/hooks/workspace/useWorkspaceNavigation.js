import { useRef, useState } from 'react'
import { sanitizeSettings } from '../../services/document/DocumentSettings.js'
import { builtInDocumentTemplates, starter } from '../../services/document/DocumentTemplates.js'
import { addTask, createProject, createTask, uniqueProjectName } from '../../services/workspace/WorkspaceData.js'
import { compileProject } from '../../services/workspace/ProjectCompilation.js'

const newFrame = () => ({ templateId: '', documentTitle: '', settings: sanitizeSettings({ abstractEnabled: true, automaticHeadings: false }) })

export function useWorkspaceNavigation({
  workspaceRef, writeWorkspace, saveCurrentTaskSnapshot, loadTaskIntoEditor,
  summaryModeRef, setSummaryMode, layoutMemory, isCompact, readLayoutMap,
  mode, setMode, setActiveTab, documentTemplates, activeProjectId,
}) {
  const [workspaceDialogType, setWorkspaceDialogType] = useState(null)
  const [workspaceFrame, setWorkspaceFrame] = useState(newFrame)
  const [workspaceItemName, setWorkspaceItemName] = useState('')
  const lastItemTypeRef = useRef(null)
  const focusEditorAfterDialogRef = useRef(false)

  const switchToTask = (projectId, taskId) => {
    saveCurrentTaskSnapshot()
    if (layoutMemory && !isCompact) {
      const remembered = readLayoutMap()[taskId]
      if (['write', 'split', 'source', 'source-split', 'preview'].includes(remembered)) setMode(remembered)
    }
    summaryModeRef.current = false
    setSummaryMode(false)
    const current = workspaceRef.current
    const project = current.projects.find(item => item.id === projectId)
    const task = project?.tasks.find(item => item.id === taskId)
    if (!project || !task) return
    const next = {
      ...current,
      activeProjectId: project.id,
      projects: current.projects.map(item => item.id === project.id ? { ...item, activeTaskId: task.id } : item),
    }
    writeWorkspace(next)
    loadTaskIntoEditor(task)
  }

  const clearItemForm = () => { setWorkspaceItemName(''); setWorkspaceFrame(newFrame()) }
  // Escape only closes the dialog: opened again, it still holds what was typed.
  const createItem = type => {
    if (type !== lastItemTypeRef.current) clearItemForm()
    lastItemTypeRef.current = type
    setWorkspaceDialogType(type)
  }
  const cancelItem = () => { clearItemForm(); setWorkspaceDialogType(null) }

  const createTaskIn = projectId => {
    const project = workspaceRef.current.projects.find(item => item.id === projectId)
    if (project && (projectId !== workspaceRef.current.activeProjectId || summaryModeRef.current)) switchToTask(project.id, project.activeTaskId)
    createItem('task')
  }

  const openSummary = () => {
    saveCurrentTaskSnapshot()
    const project = workspaceRef.current.projects.find(item => item.id === activeProjectId)
    summaryModeRef.current = true
    setSummaryMode(true)
    loadTaskIntoEditor(compileProject(project))
  }

  const createEntry = (type, name, frame, projectId) => {
    if (!name || !type) return
    saveCurrentTaskSnapshot()
    const current = workspaceRef.current
    let next
    const selectedTemplate = [...builtInDocumentTemplates, ...documentTemplates].find(item => item.id === frame.templateId)
    const task = createTask(type === 'project' ? frame.documentTitle.trim() || name : name, structuredClone(selectedTemplate?.starterDocument || (type === 'task' ? { type: 'doc', content: [{ type: 'paragraph' }] } : starter)))
    task.settings = sanitizeSettings(frame.settings)
    task.activeDocumentTemplateId = selectedTemplate?.id || ''
    task.sourceTrusted = !selectedTemplate?.untrusted
    if (type === 'project') {
      const project = createProject(uniqueProjectName(current.projects, name), task)
      next = { ...current, projects: [...current.projects, project], activeProjectId: project.id }
    } else next = addTask(current, task, projectId)
    summaryModeRef.current = false
    setSummaryMode(false)
    writeWorkspace(next)
    loadTaskIntoEditor(task)
    focusEditorAfterDialogRef.current = true
    setWorkspaceDialogType(null)
    setActiveTab('write')
    if (mode === 'source' || mode === 'preview') setMode('write')
    else if (mode === 'source-split') setMode('split')
    clearItemForm()
  }
  const createWorkspaceItem = () => createEntry(workspaceDialogType, workspaceItemName.trim(), workspaceFrame)
  // The start screen already has the name and template, so it skips the dialog.
  const createNamedTask = (name, templateId, projectId) => createEntry('task', name.trim().slice(0, 160), { templateId, settings: { abstractEnabled: Boolean(templateId), automaticHeadings: false } }, projectId)

  return {
    workspaceDialogType, setWorkspaceDialogType, workspaceFrame, setWorkspaceFrame,
    workspaceItemName, setWorkspaceItemName, focusEditorAfterDialogRef,
    switchToTask, createItem, cancelItem, createTaskIn, createWorkspaceItem, createNamedTask, openSummary,
  }
}
