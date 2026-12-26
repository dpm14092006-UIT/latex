import { useCallback, useLayoutEffect, useRef } from 'react'
import { importLatexProject } from '../../services/workspace/ArchiveService.js'
import { readWord } from '../../services/exchange/WordDocument.js'
import { addTask, createTask, mergeWorkspace } from '../../services/workspace/WorkspaceData.js'
import { storeFiles } from '../../services/workspace/StoredFiles.js'
import { builtInDocumentTemplates } from '../../services/document/DocumentTemplates.js'

export function useWorkspaceImports({
  workspaceRef, saveCurrentTaskSnapshot, activateWorkspace, setDocumentTemplates, setCustomTemplates, createTemplateId,
}) {
  const appendIncoming = async incoming => {
    const projects = await storeFiles(incoming.projects)
    saveCurrentTaskSnapshot()
    const templateIdMap = new Map()
    const additions = (incoming.documentTemplates || []).map(template => {
      const id = createTemplateId('layout-')
      templateIdMap.set(template.id, id)
      return { ...template, id, untrusted: true }
    })
    const imported = {
      ...incoming,
      projects: projects.map(project => ({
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
  const addDocument = (task, keepFolder) => {
    saveCurrentTaskSnapshot()
    activateWorkspace(addTask(workspaceRef.current, task, undefined, keepFolder))
  }

  // Reading a file can take minutes. Adding its document must then save the tab
  // that is open at that moment, not the one open when the import began.
  const addDocumentRef = useRef(addDocument)
  useLayoutEffect(() => { addDocumentRef.current = addDocument })
  const addImportedDocument = useCallback(async (task, keepFolder = false) => {
    const stored = await storeFiles(task)
    addDocumentRef.current(stored, keepFolder)
  }, [])

  const importLatex = async file => {
    const value = await importLatexProject(file)
    const task = { ...createTask(value.title), sourceDraft: value.latex, sourceEdited: true, sourceTrusted: false, assets: value.assets }
    await addImportedDocument(task)
    return `Đã nhập ${value.title} và ${value.assets.length} tài nguyên. Xác nhận tin cậy để biên dịch.`
  }

  const importWord = async file => {
    const value = await readWord(file)
    await addImportedDocument({ ...createTask(file.name.replace(/\.docx$/i, ''), value.document), sourceTrusted: false })
    return `Đã nhập bản thảo Word. ${value.warnings.join(' ')}`
  }

  return { appendIncoming, addImportedDocument, importLatex, importWord }
}
