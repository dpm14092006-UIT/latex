const { contextBridge, ipcRenderer } = require('electron')
let closeFlushCallback
let pendingCloseFlush = false
const testImagePreviewMode = process.env.VIETLATEX_TEST_PACKAGED_RENDERER === 'true'
  ? process.argv.find(argument => argument.startsWith('--vietlatex-test-image-preview='))?.split('=')[1]
  : undefined
// Sync is paused: the main process passes this flag only when VIETLATEX_ENABLE_SYNC=true.
const syncEnabled = process.argv.includes('--vietlatex-sync')

ipcRenderer.on('workspace:flush-before-close', () => {
  if (closeFlushCallback) closeFlushCallback()
  else pendingCloseFlush = true
})

contextBridge.exposeInMainWorld('desktopAPI', Object.freeze({
  platform: process.platform,
  spelling: Object.freeze({
    load: () => ipcRenderer.invoke('spellcheck:load'),
    mutate: (action, input) => ipcRenderer.invoke('spellcheck:mutate', action, input),
    onChange: callback => {
      if (typeof callback !== 'function') return () => {}
      const listener = (_event, value) => callback(value)
      ipcRenderer.on('spellcheck:changed', listener)
      return () => ipcRenderer.removeListener('spellcheck:changed', listener)
    },
  }),
  searchZotero: ({ query, start, collectionKey, tag, searchField }) => ipcRenderer.invoke('references:zotero', { query, start, collectionKey, tag, searchField }),
  ai: Object.freeze({
    formulaImage: image => ipcRenderer.invoke('ai:formula-image', image),
    status: () => ipcRenderer.invoke('ai:status'),
    actions: () => ipcRenderer.invoke('ai:actions'),
    setKey: key => ipcRenderer.invoke('ai:set-key', String(key ?? '')),
    clearKey: () => ipcRenderer.invoke('ai:clear-key'),
    models: () => ipcRenderer.invoke('ai:models'),
    setModel: id => ipcRenderer.invoke('ai:set-model', String(id ?? '')),
    generate: request => ipcRenderer.invoke('ai:generate', { action: String(request?.action ?? ''), text: String(request?.text ?? ''), context: String(request?.context ?? '') }),
    cancel: () => ipcRenderer.invoke('ai:cancel'),
  }),
  loadWorkspace: () => ipcRenderer.invoke('workspace:load'),
  saveWorkspace: workspace => ipcRenderer.invoke('workspace:save', workspace),
  ...(syncEnabled ? {
  syncStatus: () => ipcRenderer.invoke('sync:status'),
  onSyncTick: callback => {
    if (typeof callback !== 'function') return () => {}
    const listener = () => callback()
    ipcRenderer.on('sync:tick', listener)
    return () => ipcRenderer.removeListener('sync:tick', listener)
  },
  configureSync: (mode, workspace, code) => ipcRenderer.invoke('sync:configure', mode, workspace, code),
  exchangeSync: workspace => ipcRenderer.invoke('sync:exchange', workspace),
  publishSyncPdf: (workspace, input, bytes) => ipcRenderer.invoke('sync:pdf-publish', workspace, input, bytes),
  getSyncPdf: (workspace, input) => ipcRenderer.invoke('sync:pdf-get', workspace, input),
  acknowledgeSync: receipt => ipcRenderer.invoke('sync:acknowledge', receipt),
  resolveSync: (id, choice, currentRev) => ipcRenderer.invoke('sync:resolve', id, choice, currentRev),
  syncInvitation: address => ipcRenderer.invoke('sync:invitation', address),
  revokeSyncPeer: id => ipcRenderer.invoke('sync:revoke', id),
  setSyncKeepAwake: enabled => ipcRenderer.invoke('sync:keep-awake', enabled === true),
  enableProjectSync: (id, workspace, url) => ipcRenderer.invoke('sync:project-enable', id, workspace, url),
  joinProjectSync: (code, workspace) => ipcRenderer.invoke('sync:project-join', code, workspace),
  disconnectProjectSync: (id, workspace) => ipcRenderer.invoke('sync:project-disconnect', id, workspace),
  cancelProjectJoin: () => ipcRenderer.invoke('sync:project-cancel-join'),
  projectSyncInvitation: id => ipcRenderer.invoke('sync:project-invitation', id),
  approveProjectPeer: (id, device, allowed) => ipcRenderer.invoke('sync:project-approve', id, device, allowed === true),
  revokeProjectPeer: (id, device) => ipcRenderer.invoke('sync:project-revoke', id, device),
  resolveProjectSync: (id, conflict, choice, revision) => ipcRenderer.invoke('sync:project-resolve', id, conflict, choice, revision),
  keepProjectAwake: (id, enabled) => ipcRenderer.invoke('sync:project-keep-awake', id, enabled === true),
  syncFirewall: (address, refresh) => ipcRenderer.invoke('sync:firewall', address, refresh === true),
  } : {}),
  updates: Object.freeze({
    status: () => ipcRenderer.invoke('update:status'),
    check: () => ipcRenderer.invoke('update:check'),
    download: () => ipcRenderer.invoke('update:download'),
    install: () => ipcRenderer.invoke('update:install'),
    skip: () => ipcRenderer.invoke('update:skip'),
    setAutoCheck: enabled => ipcRenderer.invoke('update:auto-check', enabled),
    openPage: () => ipcRenderer.invoke('update:open-page'),
    onStatus: callback => {
      if (typeof callback !== 'function') return () => {}
      const listener = (_event, status) => callback(status)
      ipcRenderer.on('update:status', listener)
      return () => ipcRenderer.removeListener('update:status', listener)
    },
  }),
  listBackups: () => ipcRenderer.invoke('workspace:backups'),
  backupWorkspace: () => ipcRenderer.invoke('workspace:backup'),
  pinBackup: (id, pinned) => ipcRenderer.invoke('workspace:pin-backup', id, pinned),
  readBackup: id => ipcRenderer.invoke('workspace:read-backup', id),
  environment: () => ipcRenderer.invoke('system:environment'),
  openHelp: topic => ipcRenderer.invoke('system:help', topic),
  parseLatexSource: source => ipcRenderer.invoke('latex:parse-source', source),
  lookupDoi: doi => ipcRenderer.invoke('citation:doi', doi),
  convertWord: (direction, input) => ipcRenderer.invoke('word:convert', direction, input),
  pdfEngine: Object.freeze({
    read: (bytes, pages) => ipcRenderer.invoke('pdf-engine:read', bytes, pages),
    cancel: () => ipcRenderer.invoke('pdf-engine:cancel'),
    onProgress: callback => {
      if (typeof callback !== 'function') return () => {}
      const listener = (_event, text) => callback(text)
      ipcRenderer.on('pdf-engine:progress', listener)
      return () => ipcRenderer.removeListener('pdf-engine:progress', listener)
    },
  }),
  onFlushBeforeClose: callback => {
    if (typeof callback !== 'function') return () => {}
    closeFlushCallback = callback
    if (pendingCloseFlush) {
      pendingCloseFlush = false
      queueMicrotask(() => { if (closeFlushCallback === callback) callback() })
    }
    return () => { if (closeFlushCallback === callback) closeFlushCallback = undefined }
  },
  completeClose: saved => ipcRenderer.send(saved ? 'workspace:close-ready' : 'workspace:close-failed'),
  pdfPositions: digest => ipcRenderer.invoke('latex:positions', String(digest ?? '')),
  compileLatex: (latex, images, id, assets, fresh) => ipcRenderer.invoke('latex:compile', latex, images, id, assets, fresh),
  cancelCompile: id => ipcRenderer.send('latex:cancel', id),
  savePdf: (bytes, filename) => ipcRenderer.invoke('file:save-pdf', bytes, filename),
  accessibilityEnabled: !process.argv.includes('--vietlatex-no-accessibility'),
  ...(testImagePreviewMode === 'original' || testImagePreviewMode === 'thumbnail' ? { testImagePreviewMode } : {}),
  toggleAccessibility: () => ipcRenderer.invoke('accessibility:toggle'),
  pdfCache: Object.freeze({
    get: taskId => ipcRenderer.invoke('pdf-cache:get', String(taskId ?? '')),
    put: (taskId, key, bytes) => ipcRenderer.invoke('pdf-cache:put', String(taskId ?? ''), String(key ?? ''), bytes),
  }),
  pdfWindow: Object.freeze({
    show: (bytes, title) => ipcRenderer.invoke('pdf-window:show', bytes, String(title ?? '')),
    close: () => ipcRenderer.invoke('pdf-window:close'),
    isOpen: () => ipcRenderer.invoke('pdf-window:is-open'),
    onClosed: callback => {
      if (typeof callback !== 'function') return () => {}
      const listener = () => callback()
      ipcRenderer.on('pdf-window:closed', listener)
      return () => ipcRenderer.removeListener('pdf-window:closed', listener)
    },
  }),
}))
