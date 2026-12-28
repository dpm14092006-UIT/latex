const { app, BrowserWindow, dialog, ipcMain, Menu, net, protocol, safeStorage, screen, session, shell } = require('electron')
const { existsSync, mkdirSync, readFileSync } = require('node:fs')
const { basename, isAbsolute, join, resolve } = require('node:path')
const { pathToFileURL } = require('node:url')
const { APP_HOST, APP_SCHEME, createRendererProtocolHandler, isTrustedDevRendererUrl } = require('./app/app-protocol.cjs')
const { createWorkspaceStore } = require('./storage/workspace-store.cjs')
const { createWorkspaceDatabase } = require('./storage/workspace-database.cjs')
const { createDatabaseClient } = require('./storage/database-client.cjs')
const { createRecoveryJournal } = require('./storage/recovery-journal.cjs')
const { writePdfFile } = require('./documents/pdf-file.cjs')
const { createSpellcheckStore } = require('./storage/spellcheck-store.cjs')
const { createGemini } = require('./integrations/gemini.cjs')
const { searchZotero } = require('./integrations/zotero.cjs')
const { safeExternalUrl } = require('./app/external-links.cjs')
const { startGoBackend } = require('./app/backend-client.cjs')
const { createUpdater } = require('./app/updater.cjs')
const { createPdfTempStore, createPdfWindowController, sweepStalePdfTempDirs } = require('./documents/pdf-window.cjs')
const { createPdfCache } = require('./documents/pdf-cache.cjs')
const { createPdfEngine } = require('./documents/pdf-engine.cjs')
const { detectScreenReader, readAccessibilityEnabled, writeAccessibilityEnabled } = require('./app/accessibility.cjs')
const { ignoreClosedLogOutput, keepErrorLog } = require('./app/log-output.cjs')

ignoreClosedLogOutput()

protocol.registerSchemesAsPrivileged([{
  scheme: APP_SCHEME.slice(0, -1),
  privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true },
}])

const RENDERER_URL = process.env.ELECTRON_RENDERER_URL || 'http://127.0.0.1:5176'
const DESKTOP_DIST = resolve(app.getAppPath(), 'dist')
const DESKTOP_URL = `${APP_SCHEME}//${APP_HOST}/index.html`
const usesBuiltRenderer = () => app.isPackaged || !process.env.ELECTRON_RENDERER_URL || process.argv.includes('--built-renderer') || process.env.VIETLATEX_BUILT_RENDERER === 'true' || process.env.VIETLATEX_TEST_PACKAGED_RENDERER === 'true'
let mainWindow
const compileControllers = new Map()
let workspaceStore
let workspaceDatabase
let spellcheckStore
let gemini
let backend
let backendShutdownPromise
let allowApplicationQuit = false
let quitRequested = false
let updater
let pdfWindow
let pdfCache
let pdfEngine

function configureUserDataPath() {
  if (process.env.VIETLATEX_USER_DATA) {
    const configuredPath = resolve(process.env.VIETLATEX_USER_DATA)
    mkdirSync(configuredPath, { recursive: true })
    app.setPath('userData', configuredPath)
    return
  }

  const defaultPath = app.getPath('userData')
  const locationPath = join(defaultPath, 'user-data-location.json')
  let location
  try {
    location = JSON.parse(readFileSync(locationPath, 'utf8'))
  } catch (error) {
    if (error.code === 'ENOENT') return
    throw new Error(`Không đọc được cấu hình vị trí dữ liệu ${locationPath}: ${error.message}`, { cause: error })
  }

  if (location?.version !== 1 || typeof location.path !== 'string' || !isAbsolute(location.path)) {
    throw new Error(`Cấu hình vị trí dữ liệu không hợp lệ: ${locationPath}`)
  }

  const configuredPath = resolve(location.path)
  mkdirSync(configuredPath, { recursive: true })
  app.setPath('userData', configuredPath)
}

try {
  configureUserDataPath()
} catch (error) {
  dialog.showErrorBox('Không mở được nơi lưu dữ liệu', error.message)
  process.exit(1)
}
keepErrorLog(join(app.getPath('userData'), 'logs'))
process.on('uncaughtExceptionMonitor', error => console.error('Lỗi chưa xử lý:', error))
app.on('render-process-gone', (_event, _contents, details) => console.error('Tiến trình giao diện dừng:', details.reason, details.exitCode))
app.on('child-process-gone', (_event, details) => console.error('Tiến trình phụ dừng:', details.type, details.reason, details.exitCode))
// Must be decided before the app is ready; see accessibility.cjs.
const accessibilityEnabled = readAccessibilityEnabled(app.getPath('userData'))
if (!accessibilityEnabled) app.commandLine.appendSwitch('disable-renderer-accessibility')
async function offerAccessibility(wanted, message) {
  const { response } = await dialog.showMessageBox(mainWindow, {
    type: 'question', buttons: ['Khởi động lại', 'Để sau'], defaultId: 0, cancelId: 1, noLink: true,
    title: 'Hỗ trợ trình đọc màn hình', message,
    detail: wanted ? 'Với tài liệu dài, ứng dụng có thể chạy chậm hơn khi bật hỗ trợ này. Ứng dụng sẽ lưu tài liệu trước khi khởi động lại.' : 'Ứng dụng sẽ lưu tài liệu trước khi khởi động lại.',
  })
  if (response !== 0) return
  writeAccessibilityEnabled(app.getPath('userData'), wanted)
  app.relaunch()
  app.quit()
}
let allowWindowClose = false
let startupComplete = false
let closeSavePending = false
let closeSaveTimer

if (process.platform === 'win32') app.setAppUserModelId('vn.vietlatex.studio')

Menu.setApplicationMenu(process.platform === 'darwin' ? Menu.buildFromTemplate([
  { role: 'appMenu' }, { role: 'editMenu' }, { role: 'windowMenu' },
]) : null)

function trustedRendererUrl(rawUrl) {
  try {
    const url = new URL(rawUrl)
    if (!usesBuiltRenderer()) return isTrustedDevRendererUrl(rawUrl, RENDERER_URL)
    return url.protocol === APP_SCHEME && url.host === APP_HOST && !url.username && !url.password && url.pathname === '/index.html' && !url.search && !url.hash
  } catch { return false }
}

function isTrustedSender(event) {
  const frame = event.senderFrame
  return Boolean(frame && frame === event.sender.mainFrame && trustedRendererUrl(frame.url))
}

function assertTrustedSender(event) {
  if (!isTrustedSender(event)) throw new Error('Yêu cầu không đến từ giao diện ứng dụng.')
}

// Electron grants every permission by default. The UI only needs clipboard
// access (copy buttons, MathLive paste); deny camera, location, notifications…
const RENDERER_PERMISSIONS = new Set(['clipboard-read', 'clipboard-sanitized-write'])
function registerPermissionPolicy() {
  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
    callback(RENDERER_PERMISSIONS.has(permission) && webContents === mainWindow?.webContents && trustedRendererUrl(details?.requestingUrl || webContents.getURL()))
  })
}

function registerRendererProtocol() {
  protocol.handle(APP_SCHEME.slice(0, -1), createRendererProtocolHandler({
    distDir: DESKTOP_DIST,
    fetchFile: filePath => net.fetch(pathToFileURL(filePath).href),
    readPicture: async hash => workspaceDatabase?.readFile(hash),
    // The development page has another origin.
    pageOrigin: usesBuiltRenderer() ? '' : new URL(RENDERER_URL).origin,
  }))
}

function finishWindowClose(saved) {
  if (!closeSavePending) return
  clearTimeout(closeSaveTimer)
  closeSaveTimer = undefined
  closeSavePending = false
  if (!saved) {
    quitRequested = false
    void updater?.cancelInstall().catch(error => console.error('Không dọn được bản cập nhật đã hủy:', error))
    dialog.showErrorBox('Tiến trình chưa được lưu', 'Ứng dụng chưa lưu xong tiến trình nên vẫn đang mở. Hãy kiểm tra dung lượng ổ đĩa rồi thử đóng lại.')
    return
  }
  allowWindowClose = true
  if (quitRequested) { void shutdownApplication(); return }
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.close()
}

function requestWindowFlush() {
  if (closeSavePending || !mainWindow || mainWindow.isDestroyed()) return
  closeSavePending = true
  // A crashed renderer can never answer; its unsaved state is already gone, so
  // close with what is on disk instead of leaving an unclosable window.
  if (mainWindow.webContents.isCrashed()) { finishWindowClose(true); return }
  mainWindow.webContents.send('workspace:flush-before-close')
  closeSaveTimer = setTimeout(() => finishWindowClose(false), 15_000)
  closeSaveTimer.unref?.()
}

// The page saves once more while it unloads. Close it before waiting for the
// stores, or the process exits halfway through that write.
function closeMainWindow() {
  const window = mainWindow
  if (!window || window.isDestroyed()) return Promise.resolve()
  allowWindowClose = true
  return new Promise(resolve => {
    const unresponsive = setTimeout(() => window.destroy(), 3000)
    window.once('closed', () => { clearTimeout(unresponsive); resolve() })
    window.close()
  })
}

async function shutdownApplication() {
  if (backendShutdownPromise) return backendShutdownPromise
  updater?.stop()
  for (const controller of compileControllers.values()) controller.abort()
  gemini?.cancel()
  pdfEngine?.cancel()
  backendShutdownPromise = Promise.resolve(backendRestartPromise).catch(() => {}).then(async () => {
    await closeMainWindow()
    // Wait for queued workspace writes (a save can arrive after the close flush)
    // and stop every service even if one of them fails.
    const results = await Promise.allSettled([workspaceDatabase?.close(), spellcheckStore?.whenIdle(), gemini?.whenIdle(), pdfEngine?.whenIdle(), backend?.stop()])
    for (const result of results) if (result.status === 'rejected') console.error('Không thể dừng dịch vụ sạch sẽ:', result.reason)
  }).finally(() => {
    allowApplicationQuit = true
    app.quit()
  })
  return backendShutdownPromise
}

function registerNativeActions() {
  ipcMain.handle('system:help', (event, topic) => {
    assertTrustedSender(event)
    const pages = { tex: process.platform === 'win32' ? 'https://miktex.org/download' : 'https://www.tug.org/mactex/', word: 'https://pandoc.org/installing.html', gemini: 'https://aistudio.google.com/app/apikey' }
    if (!Object.hasOwn(pages, topic)) throw new Error('Trang trợ giúp không hợp lệ.')
    return shell.openExternal(pages[topic])
  })
  const updateAction = action => async (event, ...args) => { assertTrustedSender(event); if (!updater) throw new Error('Dịch vụ cập nhật chưa sẵn sàng.'); return updater[action](...args) }
  ipcMain.handle('update:status', updateAction('status'))
  ipcMain.handle('update:check', (event) => updateAction('check')(event, { manual: true }))
  ipcMain.handle('update:download', updateAction('download'))
  ipcMain.handle('update:install', updateAction('install'))
  ipcMain.handle('update:skip', updateAction('skip'))
  ipcMain.handle('update:auto-check', (event, enabled) => updateAction('setAutoCheck')(event, enabled === true))
  ipcMain.handle('update:open-page', event => {
    assertTrustedSender(event)
    const page = safeExternalUrl(updater?.status().pageUrl || 'https://github.com/dpm14092006-UIT/latex/releases')
    if (!page) throw new Error('Trang phát hành không hợp lệ.')
    return shell.openExternal(page)
  })
  ipcMain.handle('workspace:backups', event => { assertTrustedSender(event); return workspaceDatabase.listBackups() })
  ipcMain.handle('spellcheck:load', event => { assertTrustedSender(event); return spellcheckStore.load() })
  const aiAction = action => async (event, ...args) => { assertTrustedSender(event); if (!gemini) throw new Error('Trợ lý AI chưa sẵn sàng.'); return gemini[action](...args) }
  ipcMain.handle('references:zotero', (event, args) => { assertTrustedSender(event); return searchZotero(args) })
  ipcMain.handle('ai:formula-image', aiAction('formulaImage'))
  for (const [channel, action] of Object.entries({ status: 'status', actions: 'actions', 'set-key': 'setKey', 'clear-key': 'clearKey', models: 'models', 'set-model': 'setModel', generate: 'generate', cancel: 'cancel' })) ipcMain.handle(`ai:${channel}`, aiAction(action))
  ipcMain.handle('spellcheck:mutate', async (event, action, input) => {
    assertTrustedSender(event)
    const result = await spellcheckStore.mutate(action, input)
    for (const window of BrowserWindow.getAllWindows()) if (!window.isDestroyed()) window.webContents.send('spellcheck:changed', result)
    return result
  })
  ipcMain.handle('workspace:backup', event => { assertTrustedSender(event); return workspaceDatabase.backup() })
  ipcMain.handle('workspace:pin-backup', (event, id, pinned) => { assertTrustedSender(event); return workspaceDatabase.setPinned(id, pinned) })
  ipcMain.handle('workspace:label-backup', (event, id, label) => { assertTrustedSender(event); return workspaceDatabase.setLabel(id, label) })
  ipcMain.handle('workspace:read-backup', (event, id) => { assertTrustedSender(event); return workspaceDatabase.readBackup(id) })
  ipcMain.handle('workspace:document-history', (event, id, title) => { assertTrustedSender(event); return workspaceDatabase.documentHistory(id, title) })
  ipcMain.handle('system:environment', async event => {
    assertTrustedSender(event)
    return { ...await (await getBackend()).environment(), version: app.getVersion(), platform: process.platform }
  })
  ipcMain.handle('latex:parse-source', (event, source) => { assertTrustedSender(event); return getBackend().then(client => client.parseLatexSource(source)) })
  ipcMain.handle('citation:doi', (event, doi) => { assertTrustedSender(event); return getBackend().then(client => client.lookupDoi(doi)) })
  ipcMain.handle('word:convert', (event, direction, input) => { assertTrustedSender(event); return getBackend().then(client => client.convertWord(direction, input)) })
  ipcMain.handle('pdf-engine:read', (event, bytes, pages) => { assertTrustedSender(event); return pdfEngine.read(bytes, pages) })
  ipcMain.handle('pdf-engine:cancel', event => { assertTrustedSender(event); pdfEngine.cancel() })
  ipcMain.handle('accessibility:toggle', async event => {
    assertTrustedSender(event)
    await offerAccessibility(!accessibilityEnabled, accessibilityEnabled ? 'Tắt hỗ trợ trình đọc màn hình?' : 'Bật hỗ trợ trình đọc màn hình?')
  })
  ipcMain.handle('workspace:load', async event => {
    assertTrustedSender(event)
    const asked = performance.now()
    const current = await workspaceDatabase.load()
    if (startupTrace) console.log(`[startup] workspace-load=${Math.round(performance.now() - asked)}ms at=${Math.round(process.uptime() * 1000)}ms`)
    followTheme(current)
    const documents = current?.documents ?? current?.projects?.flatMap?.(project => (project?.tasks ?? []).map(task => task?.id))
    if (documents) {
      void pdfCache?.retain(documents)
        .catch(error => console.error('Không dọn được PDF của tài liệu đã xóa:', error))
    }
    return current
  })
  ipcMain.handle('workspace:save', async (event, text, { whole, theme } = {}) => {
    assertTrustedSender(event)
    if (typeof text !== 'string') throw new Error('Dữ liệu tiến trình không hợp lệ.')
    followTheme({ theme })
    return workspaceDatabase.save(text, whole === true)
  })
  ipcMain.handle('files:read', async (event, hash) => {
    assertTrustedSender(event)
    const file = await workspaceDatabase.readFile(String(hash))
    return file && { mediaType: file.mediaType, data: file.bytes.toString('base64') }
  })
  ipcMain.handle('files:store', (event, bytes) => {
    assertTrustedSender(event)
    if (!(bytes instanceof Uint8Array)) throw new Error('Dữ liệu tệp không hợp lệ.')
    return workspaceDatabase.storeFile(bytes)
  })
  // ipcMain.on listeners have no caller to reject to: throwing here would be an
  // uncaught exception in the main process, so untrusted messages are ignored.
  ipcMain.on('workspace:close-ready', event => {
    if (isTrustedSender(event) && event.sender === mainWindow?.webContents) finishWindowClose(true)
  })
  ipcMain.on('workspace:close-failed', event => {
    if (isTrustedSender(event) && event.sender === mainWindow?.webContents) finishWindowClose(false)
  })
  ipcMain.on('latex:cancel', (event, id) => {
    if (isTrustedSender(event) && typeof id === 'string') compileControllers.get(id)?.abort()
  })
  ipcMain.handle('latex:compile', async (event, latex, images, id, assets, fresh) => {
    assertTrustedSender(event)
    if (typeof id !== 'string' || id.length === 0 || id.length > 128 || compileControllers.has(id)) {
      return { ok: false, error: 'Mã yêu cầu biên dịch không hợp lệ hoặc bị trùng.' }
    }
    const controller = new AbortController()
    compileControllers.set(id, controller)
    const traceStarted = startupTrace ? performance.now() : 0
    try {
      const readFile = async hash => (await workspaceDatabase.readFile(hash))?.bytes
      const pdf = await (await getBackend()).compileLatex(latex, images, id, assets, fresh === true, controller.signal, readFile)
      if (startupTrace) console.log(`[compile] at=${Math.round(process.uptime() * 1000)}ms took=${Math.round(performance.now() - traceStarted)}ms latex=${latex?.length || 0} pdf=${pdf?.byteLength || pdf?.length || 0} fresh=${fresh === true}`)
      return { ok: true, pdf, layout: pdf.layout }
    } catch (error) {
      return { ok: false, error: error.message || 'Không thể biên dịch PDF.', status: error.status || 500, log: error.log, line: error.line }
    } finally {
      if (compileControllers.get(id) === controller) compileControllers.delete(id)
    }
  })

  ipcMain.handle('latex:positions', async (event, digest) => {
    assertTrustedSender(event)
    return (await getBackend()).pdfPositions(String(digest))
  })
  ipcMain.handle('pdf-window:show', async (event, bytes, title) => {
    assertTrustedSender(event)
    if (!pdfWindow || backendShutdownPromise) throw new Error('Cửa sổ PDF chưa sẵn sàng.')
    await pdfWindow.show(bytes, title)
  })
  // Last compiled PDF per document, shown again when the app or document reopens.
  ipcMain.handle('pdf-cache:get', async (event, taskId) => { assertTrustedSender(event); return pdfCache?.get(taskId) ?? null })
  ipcMain.handle('pdf-cache:put', async (event, taskId, key, bytes) => {
    assertTrustedSender(event)
    try { return await pdfCache?.put(taskId, key, bytes instanceof Uint8Array ? bytes : null) ?? false } catch (error) { console.error('Không lưu được PDF gần nhất:', error); return false }
  })
  ipcMain.handle('pdf-window:close', event => { assertTrustedSender(event); return pdfWindow?.close() })

  ipcMain.handle('file:save-pdf', async (event, bytes, requestedName) => {
    assertTrustedSender(event)
    if (!ArrayBuffer.isView(bytes) || bytes.byteLength === 0 || bytes.byteLength > 75 * 1024 * 1024) {
      throw new Error('Dữ liệu PDF không hợp lệ hoặc vượt quá 75 MB.')
    }
    const name = basename(String(requestedName || 'tai-lieu.pdf').replace(/[\\/:*?"<>|]/g, '').trim() || 'tai-lieu.pdf')
    const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
      title: 'Lưu bản PDF',
      defaultPath: join(app.getPath('documents'), name.endsWith('.pdf') ? name : `${name}.pdf`),
      filters: [{ name: 'Tài liệu PDF', extensions: ['pdf'] }],
      properties: ['showOverwriteConfirmation', 'createDirectory'],
    })
    if (canceled || !filePath) return { saved: false, canceled: true }
    return writePdfFile(filePath, bytes)
  })
}

async function waitForRenderer() {
  for (let attempt = 0; attempt < 60; attempt++) {
    try {
      const response = await fetch(RENDERER_URL)
      if (response.ok) return
    } catch {
      // Keep retrying while the local Vite server starts.
    }
    await new Promise(resolveTimeout => setTimeout(resolveTimeout, 250))
  }
  throw new Error(`Máy giao diện chưa khởi động tại ${RENDERER_URL}.`)
}

// What shows at the edges while the window is being resized: the page's own colour.
let windowBackground = '#000000'
function followTheme(workspace) {
  const color = workspace?.theme === 'light' ? '#ffffff' : '#000000'
  if (color === windowBackground) return
  windowBackground = color
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.setBackgroundColor(color)
}

async function createMainWindow() {
  allowWindowClose = false
  closeSavePending = false
  const { width: workAreaWidth, height: workAreaHeight } = screen.getPrimaryDisplay().workAreaSize
  const minWidth = Math.min(940, workAreaWidth)
  const minHeight = Math.min(660, workAreaHeight)
  mainWindow = new BrowserWindow({
    width: Math.max(minWidth, Math.min(1460, Math.round(workAreaWidth * 0.94))),
    height: Math.max(minHeight, Math.min(980, Math.round(workAreaHeight * 0.92))),
    minWidth,
    minHeight,
    show: false,
    autoHideMenuBar: true,
    backgroundColor: windowBackground,
    title: `VietLaTeX Studio ${app.getVersion()}`,
    webPreferences: {
      preload: join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      additionalArguments: [
        ...(accessibilityEnabled ? [] : ['--vietlatex-no-accessibility']),
        ...(process.env.VIETLATEX_TEST_PACKAGED_RENDERER === 'true' && ['original', 'thumbnail'].includes(process.env.VIETLATEX_TEST_IMAGE_PREVIEW_MODE)
          ? [`--vietlatex-test-image-preview=${process.env.VIETLATEX_TEST_IMAGE_PREVIEW_MODE}`]
          : []),
      ],
    },
  })
  mainWindow.on('page-title-updated', event => event.preventDefault())
  mainWindow.once('ready-to-show', () => { traceStartup('ready-to-show'); if (startupTrace) console.log(`[startup] ${startupTrace.map(([label, ms]) => `${label}=${ms}ms`).join(' ')}`); if (process.env.VIETLATEX_TEST_HIDE_WINDOW !== 'true') mainWindow?.show() })
  mainWindow.on('close', event => {
    if (allowWindowClose) return
    event.preventDefault()
    requestWindowFlush()
  })
  // Windows logoff/shutdown emits neither before-quit nor close; hold the
  // session end briefly and run the same save-and-quit handshake (macOS
  // already gets before-quit for a system shutdown).
  mainWindow.on('query-session-end', event => {
    if (allowApplicationQuit || backendShutdownPromise) return
    event.preventDefault()
    quitRequested = true
    if (!allowWindowClose) requestWindowFlush()
    else void shutdownApplication()
  })
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    const externalUrl = safeExternalUrl(url)
    if (externalUrl) void shell.openExternal(externalUrl).catch(error => console.error('Không mở được liên kết ngoài:', error))
    return { action: 'deny' }
  })
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!trustedRendererUrl(url)) event.preventDefault()
  })
  mainWindow.webContents.on('will-redirect', (event, url) => {
    if (!trustedRendererUrl(url)) event.preventDefault()
  })
  mainWindow.webContents.on('render-process-gone', () => { if (closeSavePending) finishWindowClose(true) })
  // Registered before loading so a window closed or failing during load is released.
  const createdWindow = mainWindow
  createdWindow.on('closed', () => {
    if (mainWindow === createdWindow) mainWindow = null
    // The PDF window belongs to the editor; it never outlives it.
    pdfWindow?.closeWithMainWindow()
  })
  try {
    if (usesBuiltRenderer()) await createdWindow.loadURL(DESKTOP_URL)
    else {
      await waitForRenderer()
      await createdWindow.loadURL(RENDERER_URL)
      createdWindow.webContents.openDevTools({ mode: 'detach' })
    }
  } catch (error) {
    // The UI never loaded, so nothing can answer the close flush; without this the
    // blank window (and a quit after the startup error) waits 15 s and stays open.
    if (mainWindow === createdWindow) allowWindowClose = true
    throw error
  }
}

function nativeProgram(name) {
  const executable = process.platform === 'win32' ? `${name}.exe` : name
  if (app.isPackaged) return join(process.resourcesPath, 'backend', executable)
  return join(app.getAppPath(), 'build', 'backend', executable)
}

async function startBackend() {
  // Development can run Go directly when inspecting the backend.
  if (!app.isPackaged && process.env.VIETLATEX_DEV_BACKEND === 'go-run') {
    backend = await startGoBackend({
      executable: 'go',
      args: ['-C', 'backend', 'run', './cmd/vietlatex-backend', '--listen=127.0.0.1:0'],
      cwd: app.getAppPath(),
      appPath: app.getAppPath(),
    })
    return
  }
  // The Rust port, built by `cargo build --release` in rust/. Installers carry the Go one.
  const rust = !app.isPackaged && process.env.VIETLATEX_DEV_BACKEND === 'rust'
  const executable = rust
    ? join(app.getAppPath(), 'rust', 'target', 'release', process.platform === 'win32' ? 'vietlatex-backend.exe' : 'vietlatex-backend')
    : nativeProgram('vietlatex-backend')
  if (!existsSync(executable)) {
    throw new Error(`Không tìm thấy backend ${rust ? 'Rust' : 'Go'}: ${executable}. Hãy chạy ${rust ? 'cargo build --release trong thư mục rust' : 'npm run backend:build'} rồi mở lại ứng dụng.`)
  }
  backend = await startGoBackend({
    executable,
    cwd: app.isPackaged ? process.resourcesPath : app.getAppPath(),
    appPath: app.getAppPath(),
    resourcesPath: app.isPackaged ? process.resourcesPath : undefined,
  })
}

const BACKEND_RESTART_LIMIT = 3
const BACKEND_RESTART_WINDOW_MS = 60_000
const backendRestartTimes = []
let backendRestartPromise

async function getBackend() {
  if (backend && !backend.exitInfo) return backend
  if (backendShutdownPromise || allowApplicationQuit) throw new Error('Ứng dụng đang thoát; backend biên dịch không còn hoạt động.')
  if (backendRestartPromise) return backendRestartPromise
  const now = Date.now()
  while (backendRestartTimes.length && now - backendRestartTimes[0] > BACKEND_RESTART_WINDOW_MS) backendRestartTimes.shift()
  if (backendRestartTimes.length >= BACKEND_RESTART_LIMIT) {
    throw new Error('Backend biên dịch liên tục bị dừng (3 lần trong 60 giây). Hãy khởi động lại ứng dụng.')
  }
  backendRestartTimes.push(now)
  console.error('Backend Go đã dừng', backend?.exitInfo, '- đang khởi động lại.')
  backendRestartPromise = startBackend().then(() => backend).finally(() => { backendRestartPromise = undefined })
  return backendRestartPromise
}

// VIETLATEX_STARTUP_TRACE=1 prints how long each startup step took (diagnostics only).
const startupTrace = process.env.VIETLATEX_STARTUP_TRACE === '1' ? [] : null
const traceStartup = label => { startupTrace?.push([label, Math.round(process.uptime() * 1000)]) }
const hasSingleInstance = app.requestSingleInstanceLock()
if (!hasSingleInstance) app.quit()
else {
  app.on('second-instance', () => {
    if (!mainWindow) return
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.focus()
  })
  app.whenReady().then(async () => {
    try {
      traceStartup('ready')
      registerRendererProtocol()
      // Start the Go backend alongside the window; the first compile waits for it.
      backendRestartPromise = startBackend().then(() => backend).finally(() => { backendRestartPromise = undefined })
      if (startupTrace) backendRestartPromise.then(() => console.log(`[startup] backend-ready=${Math.round(process.uptime() * 1000)}ms`), () => {})
      backendRestartPromise.catch(error => {
        console.error('Không khởi động được backend Go:', error)
        dialog.showErrorBox('Chưa khởi động được bộ biên dịch', `${error.message}

Bạn vẫn có thể soạn thảo; biên dịch PDF sẽ thử khởi động lại backend.`)
      })
      traceStartup('backend-spawned')
      workspaceStore = createWorkspaceStore(app)
      workspaceDatabase = createWorkspaceDatabase({
        client: createDatabaseClient({ executable: nativeProgram('vietlatex-store'), folder: app.getPath('userData') }),
        files: workspaceStore,
        journal: createRecoveryJournal(app),
      })
      workspaceDatabase.prepare()
      spellcheckStore = createSpellcheckStore(app.getPath('userData'))
      // Desktop tests point the assistant at a local mock; packaged builds always use Google.
      const testGeminiApi = !app.isPackaged && /^http:\/\/127\.0\.0\.1:\d+$/.test(process.env.VIETLATEX_TEST_GEMINI_API || '') ? process.env.VIETLATEX_TEST_GEMINI_API : undefined
      gemini = createGemini({ directory: app.getPath('userData'), safeStorage, fetch: (url, init) => net.fetch(url, init), api: testGeminiApi })
      traceStartup('stores')
      updater = createUpdater({
        app, shell,
        fetch: (url, init) => net.fetch(url, init),
        directory: join(app.getPath('userData'), 'updates'),
        ...(process.env.VIETLATEX_UPDATE_FEED?.startsWith('https://') ? { feedUrl: process.env.VIETLATEX_UPDATE_FEED } : {}),
        onStatus: status => { if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) mainWindow.webContents.send('update:status', status) },
        // Keep a restore point of the final workspace before the app is replaced.
        beforeInstall: () => workspaceDatabase.backup('before_update'),
      })
      await updater.start({ automatic: app.isPackaged && process.env.VIETLATEX_DISABLE_UPDATE_CHECK !== 'true' })
      traceStartup('updater')
      const pdfTempStore = createPdfTempStore({ root: app.getPath('temp') })
      pdfCache = createPdfCache({ directory: join(app.getPath('userData'), 'pdf-cache') })
      pdfEngine = createPdfEngine({
        directory: join(app.getPath('userData'), 'pdf-engine'),
        temporary: app.getPath('temp'),
        fetch: (url, init) => net.fetch(url, init),
        ask: async options => (await dialog.showMessageBox(mainWindow, { type: 'question', title: 'Nhập PDF', noLink: true, defaultId: 0, cancelId: options.buttons.length - 1, ...options })).response,
        onProgress: text => { if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) mainWindow.webContents.send('pdf-engine:progress', text) },
      })
      pdfWindow = createPdfWindowController({
        BrowserWindow, screen, tempStore: pdfTempStore,
        onClosed: () => { if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) mainWindow.webContents.send('pdf-window:closed') },
      })
      registerNativeActions()
      registerPermissionPolicy()
      startupComplete = true
      traceStartup('before-window')
      await createMainWindow()
      traceStartup('window-loaded')
      // Synchronous disk work, so it waits until the window is up.
      sweepStalePdfTempDirs(app.getPath('temp'), { keep: pdfTempStore.directory })
      if (!accessibilityEnabled) void detectScreenReader().then(active => active && offerAccessibility(true, 'Phát hiện trình đọc màn hình đang chạy. Khởi động lại để ứng dụng đọc được nội dung tài liệu?')).catch(error => console.error('Không bật được hỗ trợ trình đọc màn hình:', error))
    } catch (error) {
      dialog.showErrorBox('Không thể mở VietLaTeX Studio', error.message || 'Lỗi khởi động ứng dụng.')
      app.quit()
    }
  })
  // macOS emits 'activate' on first launch too, possibly while startup is still
  // awaiting the stores (no IPC handlers yet, second window), or during quit.
  app.on('activate', () => { if (startupComplete && !backendShutdownPromise && BrowserWindow.getAllWindows().length === 0) createMainWindow().catch(error => dialog.showErrorBox('Không thể mở ứng dụng', error.message)) })
  app.on('before-quit', event => {
    if (allowApplicationQuit) return
    event.preventDefault()
    if (backendShutdownPromise) return
    quitRequested = true
    if (mainWindow && !mainWindow.isDestroyed() && !allowWindowClose) requestWindowFlush()
    else void shutdownApplication()
  })
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit() })
  app.on('will-quit', () => pdfWindow?.dispose())
  // Terminal/installer shutdown uses the same save-and-stop handshake as Cmd+Q.
  process.on('SIGTERM', () => app.quit())
  process.on('SIGINT', () => app.quit())
}
