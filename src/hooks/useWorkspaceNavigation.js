import { useRef, useState } from 'react'
import { sanitizeSettings } from '../services/DocumentSettings.js'
import { builtInDocumentTemplates, starter } from '../services/DocumentTemplates.js'
import { createProject, createTask, uniqueProjectName } from '../services/WorkspaceData.js'
import { compileProject } from '../services/ProjectCompilation.js'

export function useWorkspaceNavigation({
  workspaceRef, writeWorkspace, saveCurrentTaskSnapshot, loadTaskIntoEditor,
  summaryModeRef, setSummaryMode, layoutMemory, isCompact, readLayoutMap,
  mode, setMode, setActiveTab, documentTemplates, activeProjectId,
}) {
  const [workspaceDialogType, setWorkspaceDialogType] = useState(null)
  const [workspaceFrame, setWorkspaceFrame] = useState(() => ({ templateId: '', documentTitle: '', settings: sanitizeSettings({ abstractEnabled: true }) }))
  const [workspaceItemName, setWorkspaceItemName] = useState('')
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

  const createItem = (type, templateId = '') => {
    setWorkspaceItemName('')
    setWorkspaceFrame({ templateId, documentTitle: '', settings: sanitizeSettings({ abstractEnabled: true }) })
    setWorkspaceDialogType(type)
  }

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

  const createWorkspaceItem = () => {
    const name = workspaceItemName.trim()
    if (!name || !workspaceDialogType) return
    saveCurrentTaskSnapshot()
    const current = workspaceRef.current
    let next
    const selectedTemplate = [...builtInDocumentTemplates, ...documentTemplates].find(item => item.id === workspaceFrame.templateId)
    const task = createTask(workspaceDialogType === 'project' ? workspaceFrame.documentTitle.trim() || name : name, structuredClone(selectedTemplate?.starterDocument || (workspaceDialogType === 'task' ? { type: 'doc', content: [{ type: 'paragraph' }] } : starter)))
    task.settings = sanitizeSettings(workspaceFrame.settings)
    task.activeDocumentTemplateId = selectedTemplate?.id || ''
    task.sourceTrusted = !selectedTemplate?.untrusted
    if (workspaceDialogType === 'project') {
      const project = createProject(uniqueProjectName(current.projects, name), task)
      next = { ...current, projects: [...current.projects, project], activeProjectId: project.id }
    } else {
      const project = current.projects.find(item => item.id === current.activeProjectId)
      if (!project) return
      next = {
        ...current,
        projects: current.projects.map(item => item.id === project.id ? {
          ...item,
          tasks: [...item.tasks, task],
          activeTaskId: task.id,
        } : item),
      }
    }
    summaryModeRef.current = false
    setSummaryMode(false)
    writeWorkspace(next)
    loadTaskIntoEditor(task)
    focusEditorAfterDialogRef.current = true
    setWorkspaceDialogType(null)
    setActiveTab('write')
    if (mode === 'source' || mode === 'preview') setMode('write')
    else if (mode === 'source-split') setMode('split')
    setWorkspaceItemName('')
  }

  return {
    workspaceDialogType, setWorkspaceDialogType, workspaceFrame, setWorkspaceFrame,
    workspaceItemName, setWorkspaceItemName, focusEditorAfterDialogRef,
    switchToTask, createItem, createTaskIn, createWorkspaceItem, openSummary,
  }
}
