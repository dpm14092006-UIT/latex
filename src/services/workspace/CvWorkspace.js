// CVs live in their own folders (kind: 'cv'), apart from other documents.
// A CV without `cvBase` is a master; the others are versions made from one.
import { hideCvSections } from '../latex/CvSections.js'

export const isCvProject = project => project?.kind === 'cv'

/** Drops links that no longer point at a master in the same CV folder. */
export function linkCvTasks(tasks, isCv) {
  const masters = new Set(isCv ? tasks.filter(task => !task.cvBase).map(task => task.id) : [])
  return tasks.map(task => {
    if (!task.cvBase || masters.has(task.cvBase)) return task
    const rest = { ...task }
    delete rest.cvBase
    return rest
  })
}

/** Gives copied tasks new ids and keeps versions attached to the copied master. */
export function copyTasks(tasks, makeId) {
  const ids = new Map(tasks.map(task => [task.id, makeId()]))
  return tasks.map(task => ({ ...task, id: ids.get(task.id), ...(task.cvBase ? { cvBase: ids.get(task.cvBase) } : {}) }))
}

/** Every master with its versions, most recently edited group first. */
export function cvGroups(projects) {
  const edited = group => Math.max(...[group.master, ...group.versions].map(task => task.updatedAt || 0))
  return projects.filter(isCvProject).flatMap(project => project.tasks.filter(task => !task.cvBase).map(master => ({
    project, master, versions: project.tasks.filter(task => task.cvBase === master.id).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)),
  }))).sort((a, b) => edited(b) - edited(a))
}

export function addCv(workspace, task, createProject) {
  const folder = workspace.projects.find(isCvProject)
  const project = folder ? { ...folder, tasks: [...folder.tasks, task], activeTaskId: task.id } : { ...createProject('CV', task), kind: 'cv' }
  return {
    ...workspace, activeProjectId: project.id,
    projects: folder ? workspace.projects.map(item => item === folder ? project : item) : [...workspace.projects, project],
  }
}

/** A version starts as a copy of its master, with the chosen sections hidden. */
export function addCvVersion(workspace, projectId, masterId, version, hiddenSections) {
  return {
    ...workspace, activeProjectId: projectId,
    projects: workspace.projects.map(project => {
      const master = project.id === projectId && project.tasks.find(task => task.id === masterId)
      if (!master) return project
      const { notes: _notes, ...copy } = structuredClone(master)
      const task = { ...copy, ...version, cvBase: master.id, sourceDraft: hideCvSections(master.sourceDraft, hiddenSections), updatedAt: Date.now() }
      return { ...project, tasks: [...project.tasks, task], activeTaskId: task.id }
    }),
  }
}

export function setCvSections(workspace, projectId, taskId, hiddenSections) {
  return {
    ...workspace,
    projects: workspace.projects.map(project => project.id !== projectId ? project : {
      ...project,
      tasks: project.tasks.map(task => task.id !== taskId ? task : { ...task, sourceDraft: hideCvSections(task.sourceDraft, hiddenSections), updatedAt: Date.now() }),
    }),
  }
}
