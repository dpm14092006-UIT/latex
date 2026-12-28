// window.desktopAPI, as the page knows it. Every request goes through one
// command: the length of a JSON header, the header and then raw bytes, so
// documents and PDFs are never written out as JSON numbers.
(() => {
  if (window.top !== window || window.desktopAPI) return
  const { platform, accessibilityEnabled, pictures, legacy } = __SETTINGS__
  const encoder = new TextEncoder(), decoder = new TextDecoder()
  const toBytes = body => {
    if (typeof body === 'string') return encoder.encode(body)
    if (body instanceof ArrayBuffer) return new Uint8Array(body)
    if (ArrayBuffer.isView(body)) return new Uint8Array(body.buffer, body.byteOffset, body.byteLength)
    throw new Error('Dữ liệu gửi đi không hợp lệ.')
  }
  async function send(name, input = null, body = '') {
    const bytes = toBytes(body), header = encoder.encode(JSON.stringify([name, input]))
    const message = new Uint8Array(4 + header.length + bytes.length)
    new DataView(message.buffer).setUint32(0, header.length, true)
    message.set(header, 4)
    message.set(bytes, 4 + header.length)
    let answer
    try { answer = new Uint8Array(await window.__TAURI_INTERNALS__.invoke('call', message)) } catch (error) { throw new Error(typeof error === 'string' ? error : error?.message || String(error), { cause: error }) }
    const end = 4 + new DataView(answer.buffer).getUint32(0, true)
    return { value: JSON.parse(decoder.decode(answer.subarray(4, end))), bytes: answer.subarray(end) }
  }
  const ask = (name, input, body) => send(name, input, body).then(({ value }) => value)
  const parse = ({ bytes }) => JSON.parse(decoder.decode(bytes))

  // What the app tells the page. A close can be asked for before the page listens.
  const listeners = new Map()
  let flushWaiting = false
  const listen = name => callback => {
    if (typeof callback !== 'function') return () => {}
    if (!listeners.has(name)) listeners.set(name, new Set())
    listeners.get(name).add(callback)
    return () => { listeners.get(name).delete(callback) }
  }
  Object.defineProperty(window, '__desktopEvent', { value: (name, value) => {
    const callbacks = listeners.get(name)
    if (name === 'flush' && !callbacks?.size) flushWaiting = true
    for (const callback of callbacks ?? []) callback(value)
  } })
  const onFlush = listen('flush')

  // Small choices an Electron version of the app kept in its own browser storage.
  try { for (const [key, value] of Object.entries(legacy)) if (localStorage.getItem(key) === null) localStorage.setItem(key, value) } catch { /* the page starts without them */ }

  // The page offers files through <a download>. The app asks where to put them.
  const downloads = (anchor, event) => {
    if (!anchor?.hasAttribute?.('download') || !anchor.href.startsWith('blob:')) return false
    event?.preventDefault()
    const name = anchor.download
    void fetch(anchor.href).then(file => file.arrayBuffer()).then(bytes => ask('file:save', { name }, bytes))
      .catch(error => ask('app:alert', { message: 'Chưa lưu được tệp', detail: error.message }))
    return true
  }
  // Like the window before, without the menu of a browser.
  window.addEventListener('contextmenu', event => event.preventDefault())

  const click = HTMLAnchorElement.prototype.click
  HTMLAnchorElement.prototype.click = function () { if (!downloads(this)) click.call(this) }
  window.addEventListener('click', event => downloads(event.target?.closest?.('a'), event), true)

  const wordInput = (direction, input) => direction === 'import' ? toBytes(input) : typeof input === 'string' ? input : JSON.stringify(input)
  Object.defineProperty(window, 'desktopAPI', { value: Object.freeze({
    platform, accessibilityEnabled, pictures,
    spelling: Object.freeze({
      load: () => ask('spelling:load'),
      mutate: (action, input) => ask('spelling:mutate', { action, input }),
      onChange: listen('spelling'),
    }),
    searchZotero: ({ query, start, collectionKey, tag, searchField }) => ask('zotero:search', { query, start, collectionKey, tag, searchField })
      .then(found => ({ ...found, tags: found.tags.sort((a, b) => a.localeCompare(b, 'vi')) })),
    ai: Object.freeze({
      formulaImage: image => ask('ai:formula', image),
      status: () => ask('ai:status'),
      actions: () => ask('ai:actions'),
      setKey: key => ask('ai:set-key', String(key ?? '')),
      clearKey: () => ask('ai:clear-key'),
      models: () => ask('ai:models'),
      setModel: id => ask('ai:set-model', String(id ?? '')),
      generate: request => ask('ai:generate', { action: String(request?.action ?? ''), text: String(request?.text ?? ''), context: String(request?.context ?? '') }),
      cancel: () => ask('ai:cancel'),
    }),
    loadWorkspace: () => send('workspace:load').then(({ value, bytes }) => value && { ...value, json: bytes }),
    saveWorkspace: (text, { whole, theme } = {}) => ask('workspace:save', { whole: whole === true, theme }, text),
    readFile: hash => ask('files:read', String(hash)),
    storeFile: bytes => ask('files:store', null, bytes),
    updates: Object.freeze({
      status: () => ask('update:status'),
      check: () => ask('update:check'),
      download: () => ask('update:download'),
      install: () => ask('update:install'),
      skip: () => ask('update:skip'),
      setAutoCheck: enabled => ask('update:auto-check', enabled === true),
      openPage: () => ask('update:open-page'),
      onStatus: listen('update'),
    }),
    listBackups: () => ask('workspace:backups'),
    backupWorkspace: () => ask('workspace:backup'),
    pinBackup: (id, pinned) => ask('workspace:pin-backup', { id: String(id), pinned: pinned === true }),
    labelBackup: (id, label) => ask('workspace:label-backup', { id: String(id), label: String(label) }),
    documentHistory: (id, title) => send('workspace:history', { id: String(id), title: String(title) }).then(({ value, bytes }) => ({ ...value, json: bytes })),
    readBackup: id => send('workspace:read-backup', String(id)).then(answer => ({ ...parse(answer), ...answer.value })),
    environment: () => ask('system:environment'),
    openHelp: topic => ask('system:help', String(topic)),
    parseLatexSource: source => send('latex:parse', null, String(source ?? '')).then(answer => ({ ast: parse(answer) })),
    lookupDoi: doi => ask('citation:doi', String(doi ?? '')),
    convertWord: async (direction, input) => {
      const answer = await send('word:convert', String(direction), wordInput(direction, input))
      return direction.endsWith('import') ? { ast: parse(answer) } : { bytes: answer.bytes }
    },
    pdfEngine: Object.freeze({
      read: (bytes, pages) => ask('pdf-engine:read', Number.isSafeInteger(pages) && pages > 0 ? pages : 1, bytes),
      cancel: () => ask('pdf-engine:cancel'),
      onProgress: listen('pdf-engine'),
    }),
    onFlushBeforeClose: callback => {
      const stop = onFlush(callback)
      if (flushWaiting && typeof callback === 'function') { flushWaiting = false; queueMicrotask(callback) }
      return stop
    },
    completeClose: saved => { void ask('app:closed', saved === true) },
    pdfPositions: digest => send('latex:positions', String(digest ?? '')).then(answer => answer.bytes.length ? parse(answer) : null),
    compileLatex: async (latex, images, id, assets, fresh) => {
      const { value, bytes } = await send('latex:compile', id, JSON.stringify({ latex, images, assets, fresh: fresh === true, id }))
      return value.ok ? { ...value, pdf: bytes } : value
    },
    cancelCompile: id => { void ask('latex:cancel', id) },
    savePdf: (bytes, name) => ask('file:save-pdf', { name: String(name ?? '') }, bytes),
    toggleAccessibility: () => ask('accessibility:toggle'),
    pdfCache: Object.freeze({
      get: task => send('pdf-cache:get', String(task ?? '')).then(({ value, bytes }) => value && { ...value, bytes }),
      put: (task, key, bytes) => ask('pdf-cache:put', { task: String(task ?? ''), key: String(key ?? '') }, bytes ?? ''),
    }),
    pdfWindow: Object.freeze({
      show: (bytes, title) => ask('pdf-window:show', String(title ?? ''), bytes),
      close: () => ask('pdf-window:close'),
      onClosed: listen('pdf-window'),
    }),
  }) })
})()
