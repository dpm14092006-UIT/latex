// How long one autosave holds the page and the main process, in real Electron:
//   node tests/benchmarks/storage-ipc-bench.cjs
// Synthetic 16 MB workspace, hidden window, temporary folder.
const { spawnSync } = require('node:child_process')
const { mkdtempSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')

const SCHEMA = `PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;
  CREATE TABLE IF NOT EXISTS edit(document_id TEXT NOT NULL, revision INTEGER NOT NULL, patch TEXT NOT NULL, PRIMARY KEY(document_id, revision)) STRICT, WITHOUT ROWID;`

if (!process.versions.electron) {
  // Electron keeps its profile open until it exits, so the folder is removed here.
  const root = mkdtempSync(join(tmpdir(), 'vietlatex-ipc-bench-'))
  const env = { ...process.env, BENCH_ROOT: root }
  delete env.ELECTRON_RUN_AS_NODE
  const { status } = spawnSync(require('electron'), [__filename], { env, stdio: 'inherit', timeout: 60_000 })
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  process.exitCode = status ?? 1
} else if (process.type === 'utility') {
  const db = new (require('node:sqlite').DatabaseSync)(process.argv[2])
  db.exec(SCHEMA)
  const add = db.prepare('INSERT INTO edit VALUES(?,?,?)')
  let revision = 1_000_000
  process.parentPort.once('message', ({ ports: [port] }) => {
    port.on('message', ({ data }) => { add.run(data.id, ++revision, JSON.stringify(data.patch)); port.postMessage(revision) })
    port.start()
  })
  process.parentPort.on('message', ({ data }) => { if (data === 'close') { db.close(); process.exit(0) } })
} else {
  const { app, BrowserWindow, ipcMain, MessageChannelMain, utilityProcess } = require('electron')
  const root = process.env.BENCH_ROOT
  app.setPath('userData', join(root, 'electron'))
  const { createWorkspaceStore } = require('../../electron/storage/workspace-store.cjs')
  // The largest gap of a 1 ms timer is how long the main process could not answer.
  let last = performance.now(), gap = 0
  setInterval(() => { const now = performance.now(); gap = Math.max(gap, now - last); last = now }, 1)
  app.whenReady().then(async () => {
    const store = createWorkspaceStore({ getPath: () => root })
    const db = new (require('node:sqlite').DatabaseSync)(join(root, 'bench.db'))
    db.exec(SCHEMA)
    const add = db.prepare('INSERT INTO edit VALUES(?,?,?)')
    let revision = 0
    ipcMain.handle('whole', (_event, value) => store.save(value))
    ipcMain.handle('patch', (_event, value) => { add.run(value.id, ++revision, JSON.stringify(value.patch)); return revision })
    ipcMain.handle('gap', () => { const value = gap; gap = 0; last = performance.now(); return value })
    const window = new BrowserWindow({ show: false, webPreferences: { nodeIntegration: true, contextIsolation: false, backgroundThrottling: false } })
    await window.loadURL('data:text/html,<meta charset=utf-8>')
    const child = utilityProcess.fork(__filename, [join(root, 'utility.db')])
    const { port1, port2 } = new MessageChannelMain()
    child.postMessage('open', [port1])
    // The page asks for its port, so the port never arrives before the listener.
    ipcMain.once('port', event => event.sender.postMessage('port', null, [port2]))
    await window.webContents.executeJavaScript(`new Promise(done => {
      const { ipcRenderer } = require('electron')
      ipcRenderer.once('port', event => { window.storePort = event.ports[0]; storePort.start(); done(true) })
      ipcRenderer.send('port')
    })`)
    const result = await window.webContents.executeJavaScript(`(async () => {
      const { ipcRenderer } = require('electron')
      const text = seed => 'Phương trình vi phân mô tả sự thay đổi của hệ thống theo thời gian '.repeat(6) + seed
      const picture = seed => 'data:image/png;base64,' + Array.from({ length: 470 }, (_, i) => ((i * 7919 + seed * 104729) >>> 0).toString(36).padStart(8, 'A').repeat(127)).join('')
      const task = (id, blocks, pictures) => ({ id: 'task-' + id, title: 'T' + id, settings: {}, assets: [], sourceDraft: '', document: { type: 'doc', content: [
        ...Array.from({ length: blocks }, (_, i) => ({ type: 'paragraph', content: [{ type: 'text', text: text(i) }] })),
        ...Array.from({ length: pictures }, (_, i) => ({ type: 'imageBlock', attrs: { src: picture(id * 20 + i) } }))] } })
      const workspace = { version: 1, activeProjectId: 'p', savedAt: '', projects: [{ id: 'p', name: 'p', activeTaskId: 'task-0', tasks: [[300, 11], [300, 10], [200, 6], [70, 5], [20, 0]].map(([b, p], i) => task(i, b, p)) }] }
      const patch = { id: 'task-0', patch: { from: 3, remove: 1, insert: [workspace.projects[0].tasks[0].document.content[3]] } }
      const viaPort = value => new Promise(done => { storePort.onmessage = done; storePort.postMessage(value) })
      const middle = list => +list.sort((a, b) => a - b)[list.length >> 1].toFixed(2)
      const cases = { wholeWorkspace: [15, () => ipcRenderer.invoke('whole', workspace)], patchThroughMain: [100, () => ipcRenderer.invoke('patch', patch)], patchToUtility: [100, () => viaPort(patch)] }
      const out = { workspaceMB: +(new Blob([JSON.stringify(workspace)]).size / 1048576).toFixed(2) }
      for (const [name, [runs, save]] of Object.entries(cases)) {
        await save()
        const page = [], main = [], total = []
        for (let run = 0; run < runs; run++) {
          await new Promise(done => setTimeout(done, 20))
          await ipcRenderer.invoke('gap')
          const started = performance.now(), pending = save()
          page.push(performance.now() - started)
          await pending
          total.push(performance.now() - started)
          main.push(await ipcRenderer.invoke('gap'))
        }
        out[name] = { pageBlockedMs: middle(page), mainBlockedMs: middle(main), totalMs: middle(total) }
      }
      return out
    })()`)
    console.log(JSON.stringify({ electron: process.versions.electron, sqlite: process.versions.sqlite, ...result }, null, 2))
    child.postMessage('close')
    await new Promise(done => child.once('exit', done))
    db.close()
    app.exit(0)
  }).catch(error => { console.error(error); app.exit(1) })
}
