import { cleanWorkspaceName } from '../../services/workspace/WorkspaceSanitizer.js'
import { createProject, createTask } from '../../services/workspace/WorkspaceData.js'
import { storeFiles } from '../../services/workspace/StoredFiles.js'
import { addCv, addCvVersion, setCvSections } from '../../services/workspace/CvWorkspace.js'

const blank = { type: 'doc', content: [{ type: 'paragraph' }] }

export function useCvActions({ workspaceRef, saveCurrentTaskSnapshot, activateWorkspace, onOpened }) {
  // The document on screen is saved first: it may be the CV being copied.
  const apply = (change, opens = true) => {
    saveCurrentTaskSnapshot()
    activateWorkspace(change(workspaceRef.current))
    if (opens) onOpened()
  }
  return {
    createCv: async ({ title, latex, assets }) => {
      const stored = await storeFiles(assets)
      apply(workspace => addCv(workspace, {
        ...createTask(title, blank), sourceDraft: latex, sourceEdited: true, sourceTrusted: false, assets: stored,
      }, createProject))
    },
    createCvVersion: (projectId, masterId, title, hidden) => apply(workspace => addCvVersion(workspace, projectId, masterId, { id: createTask().id, title: cleanWorkspaceName(title, 'Bản CV') }, hidden)),
    changeCvSections: (projectId, taskId, hidden) => apply(workspace => setCvSections(workspace, projectId, taskId, hidden), false),
  }
}
