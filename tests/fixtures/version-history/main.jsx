/* global window, document */
// Mounts the version history dialog on its own for tests/ui/version-history-ui.mjs.
// The test injects window.desktopAPI and window.__versionFixture before load.
import { createRoot } from 'react-dom/client'
import { Editor } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import StudioManager from '../../../src/components/app/StudioManager.jsx'
import '../../../src/styles/styles.css'
import '../../../src/styles/monochrome.css'
import '../../../src/styles/obsidian.css'

const fixture = window.__versionFixture || {}
document.documentElement.dataset.theme = fixture.theme || 'light'
document.body.classList.add('mono-root')
const editor = fixture.editorDocument ? new Editor({
  element: document.body.appendChild(document.createElement('div')),
  extensions: [StarterKit.configure({ heading: { levels: [1, 2, 3] } })],
  content: fixture.editorDocument,
}) : null
window.__versionEditor = editor
window.__restoredDocuments = []
window.__restoredWorkspaces = []
createRoot(document.getElementById('root')).render(<StudioManager open initialTab="backup" onClose={() => {}}
  workspace={{ projects: [] }} currentTask={fixture.task || null} title={fixture.task?.title || ''}
  editor={editor}
  onRestoreDocument={fixture.noRestoreDocument ? undefined : async task => { window.__restoredDocuments.push(task) }}
  onRestore={async id => { window.__restoredWorkspaces.push(id) }}
  onExport={async () => 'export'} onImport={async () => 'import'} onSnapshot={async () => window.desktopAPI?.backupWorkspace?.()} />)
