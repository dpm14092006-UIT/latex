const { contextBridge, ipcRenderer } = require('electron')
let closeFlushCallback
let pendingCloseFlush = false
const testImagePreviewMode = process.env.VIETLATEX_TEST_PACKAGED_RENDERER === 'true'
  ? process.argv.find(argument => argument.startsWith('--vietlatex-test-image-preview='))?.split('=')[1]
  : undefined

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
  saveWorkspace: (text, options) => ipcRenderer.invoke('workspace:save', text, options),
  readFile: hash => ipcRenderer.invoke('files:read', hash),
  storeFile: bytes => ipcRenderer.invoke('files:store', bytes),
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
  labelBackup: (id, label) => ipcRenderer.invoke('workspace:label-backup', id, label),
  documentHistory: (id, title) => ipcRenderer.invoke('workspace:document-history', id, title),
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
    onClosed: callback => {
      if (typeof callback !== 'function') return () => {}
      const listener = () => callback()
      ipcRenderer.on('pdf-window:closed', listener)
      return () => ipcRenderer.removeListener('pdf-window:closed', listener)
    },
  }),
}))
