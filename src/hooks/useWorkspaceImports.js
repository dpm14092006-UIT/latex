import { importLatexProject } from '../services/ArchiveService.js'
import { readWord } from '../services/WordDocument.js'
import { createTask, mergeWorkspace } from '../services/WorkspaceData.js'
import { builtInDocumentTemplates } from '../services/DocumentTemplates.js'

export function useWorkspaceImports({
  workspaceRef, saveCurrentTaskSnapshot, activateWorkspace, setDocumentTemplates, setCustomTemplates, createTemplateId,
}) {
  const appendIncoming = async incoming => {
    saveCurrentTaskSnapshot()
    const templateIdMap = new Map()
    const additions = (incoming.documentTemplates || []).map(template => {
      const id = createTemplateId('layout-')
      templateIdMap.set(template.id, id)
      return { ...template, id, untrusted: true }
    })
    const imported = {
      ...incoming,
      projects: incoming.projects.map(project => ({
        ...project,
        tasks: project.tasks.map(task => ({
          ...task,
          activeDocumentTemplateId: templateIdMap.get(task.activeDocumentTemplateId)
            || (builtInDocumentTemplates.some(item => item.id === task.activeDocumentTemplateId) ? task.activeDocumentTemplateId : ''),
        })),
      })),
    }
    setDocumentTemplates(current => [...current, ...additions])
    setCustomTemplates(current => [...current, ...(incoming.customTemplates || []).map(template => ({ ...template, id: createTemplateId('custom-'), untrusted: true }))])
    activateWorkspace(mergeWorkspace(workspaceRef.current, imported))
  }

  // Imported files become tabs beside the open document instead of new projects.
  const addImportedDocument = task => {
    saveCurrentTaskSnapshot()
    const current = workspaceRef.current
    const projectId = current.projects.some(item => item.id === current.activeProjectId) ? current.activeProjectId : current.projects[0].id
    activateWorkspace({
      ...current,
      activeProjectId: projectId,
      projects: current.projects.map(item => item.id === projectId ? { ...item, tasks: [...item.tasks, task], activeTaskId: task.id } : item),
    })
  }

  const importLatex = async file => {
    const value = await importLatexProject(file)
    const task = { ...createTask(value.title), sourceDraft: value.latex, sourceEdited: true, sourceTrusted: false, assets: value.assets }
    addImportedDocument(task)
    return `Đã nhập ${value.title} và ${value.assets.length} tài nguyên. Xác nhận tin cậy để biên dịch.`
  }

  const importWord = async file => {
    const value = await readWord(file)
    addImportedDocument({ ...createTask(file.name.replace(/\.docx$/i, ''), value.document), sourceTrusted: false })
    return `Đã nhập bản thảo Word. ${value.warnings.join(' ')}`
  }

  return { appendIncoming, addImportedDocument, importLatex, importWord }
}
