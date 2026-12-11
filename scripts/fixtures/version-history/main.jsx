/* global window, document */
// Mounts the version history dialog on its own for scripts/version-history-ui.mjs.
// The test injects window.desktopAPI and window.__versionFixture before load.
import { createRoot } from 'react-dom/client'
import StudioManager from '../../../src/components/StudioManager.jsx'
import '../../../src/styles.css'
import '../../../src/monochrome.css'
import '../../../src/obsidian.css'

const fixture = window.__versionFixture || {}
document.documentElement.dataset.theme = fixture.theme || 'light'
document.body.classList.add('mono-root')
window.__restoredDocuments = []
window.__restoredWorkspaces = []
createRoot(document.getElementById('root')).render(<StudioManager open initialTab="backup" onClose={() => {}}
  workspace={{ projects: [] }} currentTask={fixture.task || null} title={fixture.task?.title || ''}
  onRestoreDocument={fixture.noRestoreDocument ? undefined : async task => { window.__restoredDocuments.push(task) }}
  onRestore={async id => { window.__restoredWorkspaces.push(id) }}
  onExport={async () => 'export'} onImport={async () => 'import'} onSnapshot={async () => window.desktopAPI?.backupWorkspace?.()} />)
