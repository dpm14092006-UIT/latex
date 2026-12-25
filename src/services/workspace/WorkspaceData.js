import { isValidDocument } from '../document/DocumentData.js'
import { starter } from '../latex/DocumentSerializer.js'
import { normalizeDocumentContent } from '../document/RichTextFormats.js'
import { sanitizeSettings } from '../document/DocumentSettings.js'
import { cleanWorkspaceName, sanitizeProjectSpellcheckWords, sanitizeWorkspace } from './WorkspaceSanitizer.js'
import { copyTasks, isCvProject, linkCvTasks } from './CvWorkspace.js'

export { sanitizeWorkspace }

const WORKSPACE_STORAGE_KEY = 'latex-workspace-v1'

export function makeId(prefix) {
  return `${prefix}${crypto.randomUUID()}`
}

// Like a file manager: a second "Thư mục mới" becomes "Thư mục mới (2)" so
// folders with the same name never sit side by side in the tree.
export function uniqueProjectName(projects, name, ignoreId = '') {
  const base = cleanWorkspaceName(name, 'Thư mục mới')
  const taken = new Set(projects.filter(project => project.id !== ignoreId).map(project => project.name.toLocaleLowerCase('vi')))
  if (!taken.has(base.toLocaleLowerCase('vi'))) return base
  for (let index = 2; ; index += 1) {
    const candidate = `${base.slice(0, 150)} (${index})`
    if (!taken.has(candidate.toLocaleLowerCase('vi'))) return candidate
  }
}

function clearLegacyWorkspaceKeys(store, keepDocument = false) {
  const keys = ['latex-title', 'latex-source', 'latex-source-mode', 'latex-active-document-template']
  if (!keepDocument) keys.unshift('latex-document')
  for (const key of keys) store.remove(key)
}

export function writeWorkspaceData(store, workspace) {
  if (store.writeJson(WORKSPACE_STORAGE_KEY, workspace)) {
    clearLegacyWorkspaceKeys(store)
    return true
  }
  if (store.writeJson('latex-document', workspace)) {
    clearLegacyWorkspaceKeys(store, true)
    return true
  }
  return false
}

function persistWorkspaceMigration(store, workspace, savedAt) {
  writeWorkspaceData(store, savedAt ? { ...workspace, savedAt } : workspace)
}

export function createTask(title = 'Tài liệu mới', document = starter) {
  return {
    id: makeId('task-'),
    title: cleanWorkspaceName(title, 'Tài liệu mới'),
    document: normalizeDocumentContent(document),
    sourceDraft: '',
    sourceEdited: false,
    sourceDraftBackup: false,
    activeDocumentTemplateId: '',
    updatedAt: Date.now(),
    settings: sanitizeSettings({ automaticHeadings: false }),
    assets: [],
    sourceTrusted: true,
  }
}

// The editor needs a task even when the folder is empty.
function isEmptyPlaceholder(task) {
  const blocks = task.document?.content
  return task.emptyPlaceholder === true && task.title === 'Tài liệu mới' && !task.sourceEdited && !task.sourceDraftBackup &&
    !task.notes?.length && !task.assets?.length && blocks?.length === 1 &&
    blocks[0].type === 'paragraph' && !blocks[0].content?.length
}

export function documentTasks(project) {
  return project.tasks.filter(task => !isEmptyPlaceholder(task))
}

export function editWorkspace(workspace, action, projectId, taskId, name = '') {
  const next = structuredClone(workspace)
  const project = next.projects.find(item => item.id === projectId)
  if (!project) return next
  const task = project.tasks.find(item => item.id === taskId)
  if (action === 'rename-project') project.name = uniqueProjectName(next.projects, cleanWorkspaceName(name, project.name), project.id)
  if (action === 'rename-task' && task) task.title = cleanWorkspaceName(name, task.title)
  if (action === 'include-compilation' && task) task.includeInCompilation = task.includeInCompilation === false
  if (action === 'page-break-compilation' && task) task.compilationPageBreak = !task.compilationPageBreak
  if ((action === 'move-task-left' || action === 'move-task-right') && task) {
    const index = project.tasks.indexOf(task)
    const target = index + (action === 'move-task-left' ? -1 : 1)
    if (target >= 0 && target < project.tasks.length) {
      project.tasks.splice(index, 1)
      project.tasks.splice(target, 0, task)
    }
  }
  if (action === 'duplicate-task' && task) {
    const copy = { ...structuredClone(task), id: makeId('task-'), title: `${task.title} — bản sao`, updatedAt: Date.now() }
    project.tasks.push(copy)
    project.activeTaskId = copy.id
    next.activeProjectId = project.id
  }
  if (action === 'move-task' && task) {
    // `name` carries the destination folder id. The moved document gets a new
    // id, exactly like duplicating and deleting by hand.
    const target = next.projects.find(item => item.id === name)
    if (target && target !== project) {
      const moved = { ...task, id: makeId('task-') }
      const wasOpen = next.activeProjectId === project.id && project.activeTaskId === task.id
      project.tasks = project.tasks.filter(item => item !== task)
      target.tasks = documentTasks(target)
      target.tasks.push(moved)
      if (target.tasks.length === 1) target.activeTaskId = moved.id
      if (wasOpen) {
        target.activeTaskId = moved.id
        next.activeProjectId = target.id
      }
      if (!project.tasks.length) next.projects = next.projects.filter(item => item !== project)
      else if (!project.tasks.some(item => item.id === project.activeTaskId)) project.activeTaskId = project.tasks[0].id
    }
  }
  if (action === 'duplicate-project') {
    const copy = { ...structuredClone(project), id: makeId('project-'), name: uniqueProjectName(next.projects, `${project.name} — bản sao`) }
    copy.tasks = copyTasks(copy.tasks, () => makeId('task-'))
    copy.activeTaskId = copy.tasks[0].id
    next.projects.push(copy)
    next.activeProjectId = copy.id
  }
  if (action === 'delete-task') {
    project.tasks = project.tasks.filter(item => item.id !== taskId)
    // A CV folder exists only while it holds a CV.
    if (!project.tasks.length && isCvProject(project)) return editWorkspace(workspace, 'delete-project', projectId)
    if (!project.tasks.length) project.tasks = [{ ...createTask(), emptyPlaceholder: true }]
    if (!project.tasks.some(item => item.id === project.activeTaskId)) project.activeTaskId = project.tasks[0].id
  }
  if (action === 'delete-project') {
    next.projects = next.projects.filter(item => item.id !== projectId)
    if (!next.projects.length) next.projects = [createProject()]
    if (!next.projects.some(item => item.id === next.activeProjectId)) next.activeProjectId = next.projects[0].id
  }
  for (const item of next.projects) item.tasks = linkCvTasks(item.tasks, isCvProject(item))
  return next
}

/** Adds and opens a document. It never lands among the CVs unless `keepFolder` says so. */
export function addTask(workspace, task, projectId = workspace.activeProjectId, keepFolder = false) {
  const wanted = workspace.projects.find(item => item.id === projectId)
  const folder = wanted && (keepFolder || !isCvProject(wanted)) ? wanted : workspace.projects.find(item => !isCvProject(item))
  if (!folder) {
    const project = createProject('Tài liệu của tôi', task)
    return { ...workspace, projects: [...workspace.projects, project], activeProjectId: project.id }
  }
  return {
    ...workspace, activeProjectId: folder.id,
    projects: workspace.projects.map(item => item === folder ? { ...item, tasks: linkCvTasks([...documentTasks(item), task], isCvProject(item)), activeTaskId: task.id } : item),
  }
}

export function mergeWorkspace(current, incoming) {
  const projects = incoming.projects.map(project => {
    const tasks = copyTasks(project.tasks, () => makeId('task-')).map(task => ({ ...task, sourceTrusted: false }))
    return { ...project, id: makeId('project-'), tasks, activeTaskId: tasks[0].id }
  })
  return { ...current, projects: [...current.projects, ...projects], activeProjectId: projects[0]?.id || current.activeProjectId }
}

export function createProject(name = 'Thư mục mới', task = createTask()) {
  return {
    id: makeId('project-'),
    name: cleanWorkspaceName(name, 'Thư mục mới'),
    tasks: [task],
    activeTaskId: task.id,
    mathSymbolMeanings: {},
    spellcheckWords: [],
  }
}

/** `checked` says that the projects already went through sanitizeWorkspace. */
export function loadWorkspace(store, restoredWorkspace = null, checked = false) {
  const restored = checked ? { projects: restoredWorkspace.projects, activeProjectId: restoredWorkspace.activeProjectId } : sanitizeWorkspace(restoredWorkspace)
  const restoredAt = Date.parse(restoredWorkspace?.savedAt || '') || 0
  const canonicalValue = store.readJson(WORKSPACE_STORAGE_KEY, null)
  const fallbackValue = store.readJson('latex-document', null)
  const canonicalAt = Date.parse(canonicalValue?.savedAt || '') || 0
  const fallbackAt = Date.parse(fallbackValue?.savedAt || '') || 0
  // Neither stored copy can win over a restored file at least as new as both,
  // so they are not sanitized then.
  if (restored && restoredAt >= Math.max(canonicalAt, fallbackAt)) return restored
  const canonicalWorkspace = sanitizeWorkspace(canonicalValue)
  const fallbackWorkspace = sanitizeWorkspace(fallbackValue)
  const useFallback = Boolean(fallbackWorkspace && (!canonicalWorkspace || fallbackAt > canonicalAt || (fallbackAt === canonicalAt && fallbackAt > 0)))
  const storedValue = useFallback ? fallbackValue : canonicalValue
  const stored = useFallback ? fallbackWorkspace : canonicalWorkspace
  const storedAt = Date.parse(storedValue?.savedAt || '') || 0
  if (restored && (!stored || restoredAt >= storedAt)) return restored

  if (stored) return stored

  const legacyDocument = restoredWorkspace?.document ?? store.readJson('latex-document', starter)
  const legacyTask = createTask(
    typeof restoredWorkspace?.title === 'string' ? restoredWorkspace.title : store.readText('latex-title', 'Chưa đặt tên'),
    isValidDocument(legacyDocument) ? legacyDocument : starter,
  )
  if (legacyDocument !== starter) legacyTask.settings = sanitizeSettings()
  legacyTask.sourceDraft = typeof restoredWorkspace?.sourceDraft === 'string' ? restoredWorkspace.sourceDraft : store.readText('latex-source', '')
  legacyTask.sourceEdited = typeof restoredWorkspace?.sourceEdited === 'boolean' ? restoredWorkspace.sourceEdited : store.readText('latex-source-mode') === 'manual'
  legacyTask.activeDocumentTemplateId = typeof restoredWorkspace?.activeDocumentTemplateId === 'string' ? restoredWorkspace.activeDocumentTemplateId : store.readText('latex-active-document-template', '')
  const project = createProject('Tài liệu của tôi', legacyTask)
  const workspace = { projects: [project], activeProjectId: project.id }
  persistWorkspaceMigration(store, workspace, restoredWorkspace?.savedAt)
  return workspace
}

export function updateWorkspaceTask(workspace, projectId, taskId, update) {
  return {
    ...workspace,
    projects: workspace.projects.map(project => project.id !== projectId ? project : {
      ...project,
      tasks: project.tasks.map(task => {
        if (task.id !== taskId) return task
        const next = { ...task, ...update }
        if (task.emptyPlaceholder && (update.updatedAt || !isEmptyPlaceholder(next))) delete next.emptyPlaceholder
        return next
      }),
    }),
  }
}

export function updateWorkspaceProject(workspace, projectId, update) {
  return {
    ...workspace,
    projects: workspace.projects.map(project => project.id !== projectId ? project : {
      ...project,
      ...update,
      spellcheckWords: update.spellcheckWords === undefined
        ? project.spellcheckWords || []
        : sanitizeProjectSpellcheckWords(update.spellcheckWords),
    }),
  }
}
