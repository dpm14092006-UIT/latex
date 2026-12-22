import { editWorkspace } from './WorkspaceData.js'

/**
 * Applies one document action to several documents: 'duplicate-task',
 * 'move-task' (`name` is the target folder id) or 'delete-task'.
 * Unlike a single copy, copying several leaves the open document open.
 */
export function editWorkspaceTasks(workspace, action, items, name = '') {
  const next = items.reduce((current, { projectId, taskId }) => editWorkspace(current, action, projectId, taskId, name), workspace)
  if (action !== 'duplicate-task') return next
  const opened = new Map(workspace.projects.map(project => [project.id, project.activeTaskId]))
  return { ...next, activeProjectId: workspace.activeProjectId, projects: next.projects.map(project => opened.has(project.id) ? { ...project, activeTaskId: opened.get(project.id) } : project) }
}
