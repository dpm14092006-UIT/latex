const test = require('node:test')
const assert = require('node:assert/strict')
const { mkdtemp, rm, readFile, readdir, writeFile, utimes, access } = require('node:fs/promises')
const http = require('node:http')
const net = require('node:net')
const dgram = require('node:dgram')
const { join } = require('node:path')
const { tmpdir } = require('node:os')
const { randomUUID } = require('node:crypto')
const { createLanSync, lanAddresses } = require('../../../electron/sync/lan-sync.cjs')
const { discover } = require('../../../electron/sync/lan-discovery.cjs')
const { seal, unseal, secret, request, validateEndpoint, readBody, requestTimeoutForWireBytes, MAX_WIRE_BYTES, MAX_REQUEST_TIMEOUT_MS } = require('../../../electron/sync/lan-sync-transport.cjs')

const doc = text => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] })
const workspace = (prefix, text) => ({ version: 1, projects: [{ id: `project-${prefix}`, name: prefix, activeTaskId: `task-${prefix}`, tasks: [{ id: `task-${prefix}`, title: prefix, document: doc(text), sourceDraft: '', sourceEdited: false, sourceTrusted: true, assets: [], settings: {} }] }], activeProjectId: `project-${prefix}`, customTemplates: [], documentTemplates: [] })
const task = (value, id) => value.projects.flatMap(project => project.tasks).find(item => item.id === id)

async function setup(t, options = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'vietlatex-lan-test-'))
  const services = []
  t.after(async () => { for (const service of services) await service.stop(); await rm(directory, { recursive: true, force: true }) })
  const create = async (name, options = {}) => { const service = createLanSync({ directory: join(directory, name), name, ...options }); await service.init(); services.push(service); return service }
  const host = await create('host', options), client = await create('client', options)
  let a = workspace('a', 'Alpha'), b = workspace('b', 'Beta')
  await host.configure('host', a)
  const code = (await host.invitation('127.0.0.1')).code
  await client.configure('client', b, code)
  // Like the renderer: an idle poll returns no workspace and needs no acknowledgement.
  const sync = async (service, value) => { const result = await service.exchange(value); if (!result.workspace) return value; await service.acknowledge(result.receipt); return result.workspace }
  b = await sync(client, b); a = await sync(host, a)
  return { directory, host, client, a, b, sync, create }
}

test('encrypted transport rejects tampering, wrong keys, wrong direction and non-LAN endpoints', () => {
  const key = secret(), wire = seal({ text: 'Nội dung tiếng Việt' }, key, 'request:/exchange')
  assert.equal(unseal(wire, key, 'request:/exchange').text, 'Nội dung tiếng Việt')
  assert.throws(() => unseal(wire, secret(), 'request:/exchange'))
  assert.throws(() => unseal(wire, key, 'response:/exchange'))
  const changed = JSON.parse(wire); changed.data = Buffer.from('changed').toString('base64')
  assert.throws(() => unseal(JSON.stringify(changed), key, 'request:/exchange'))
  assert.throws(() => validateEndpoint('8.8.8.8', 4317))
  assert.throws(() => validateEndpoint('example.com', 4317))
  assert.throws(() => validateEndpoint('192.168.1.1', 0))
})

test('LAN request deadline scales with encrypted payload size and has a hard cap', () => {
  assert.equal(requestTimeoutForWireBytes(0), 30_000)
  assert.equal(requestTimeoutForWireBytes(1024 * 1024), 34_000)
  assert.ok(requestTimeoutForWireBytes(MAX_WIRE_BYTES) > 30_000)
  assert.ok(requestTimeoutForWireBytes(MAX_WIRE_BYTES) < MAX_REQUEST_TIMEOUT_MS)
  assert.equal(requestTimeoutForWireBytes(MAX_WIRE_BYTES * 100), MAX_REQUEST_TIMEOUT_MS)
})

test('two LAN services merge independent projects, preserve IDs/assets/templates and keep trust local', async t => {
  const { host, client, a, b, sync } = await setup(t)
  assert.equal(a.projects.length, 2)
  assert.equal(b.projects.length, 2)
  assert.equal(task(b, 'task-a').sourceTrusted, false)
  assert.equal(task(b, 'task-b').sourceTrusted, true)
  task(a, 'task-a').assets = [{ filename: 'data.txt', data: Buffer.from('Dữ liệu').toString('base64') }]
  a.documentTemplates.push({ id: 'layout-demo', name: 'Mẫu', source: '\\documentclass{article}{{content}}', untrusted: false })
  const nextA = await sync(host, a), nextB = await sync(client, b)
  assert.deepEqual(task(nextB, 'task-a').assets, task(nextA, 'task-a').assets)
  assert.equal(nextB.documentTemplates[0].untrusted, true)
  task(nextA, 'task-a').document = doc('Changed A')
  task(nextB, 'task-b').document = doc('Changed B')
  await sync(host, nextA)
  const merged = await sync(client, nextB)
  assert.match(JSON.stringify(task(merged, 'task-a').document), /Changed A/)
  assert.match(JSON.stringify(task(merged, 'task-b').document), /Changed B/)
  assert.equal(client.status().conflicts.length, 0)
})

test('note changes merge across paired devices without replacing the manuscript or revoking local trust', async t => {
  const { host, client, a, b, sync } = await setup(t)
  const note = { id:'n1', text:'Xem lại', done:false, todo:true, anchor:null }
  task(a,'task-a').notes = [note]
  task(b,'task-a').notes = [{...note, id:'n2'}]
  let first = await sync(host, a)
  let second = await sync(client, b)
  first = await sync(host, first)
  assert.deepEqual(task(first,'task-a').notes.map(item => item.id), ['n1','n2'])
  assert.equal(task(first,'task-a').sourceTrusted,true)
  task(first,'task-a').document = doc('Latest text')
  task(second,'task-a').notes = [{ ...task(second,'task-a').notes[0], done:true }]
  first = await sync(host, first)
  second = await sync(client, second)
  first = await sync(host, first)
  assert.deepEqual(task(first,'task-a').notes, [{...note, done:true}])
  assert.deepEqual(task(second,'task-a').document,doc('Latest text'))
  assert.equal(client.status().conflicts.length,0)
  task(second,'task-a').notes = [{...note,text:''}]
  await assert.rejects(sync(client,second),/ghi chú/)
})

test('a legacy peer that omits shared notes cannot erase them while updating a task', async t => {
  const { host, client, a, b, sync } = await setup(t)
  const note = { id: 'shared-note', text: 'Giữ lại', done: false, todo: true, anchor: null }
  task(a, 'task-a').notes = [note]
  await sync(host, a)
  let received = await sync(client, b)

  delete task(received, 'task-a').notes
  task(received, 'task-a').document = doc('Sửa từ bản cũ không biết ghi chú')
  const merged = await sync(client, received)

  assert.deepEqual(task(merged, 'task-a').notes, [note])
  assert.deepEqual(task(await sync(host, merged), 'task-a').notes, [note])
  assert.equal(host.status().conflicts.length, 0)
})

test('concurrent edits survive retries and restart; keep-both produces an editable copy', async t => {
  const { directory, host, client, a, b, sync, create } = await setup(t)
  task(a, 'task-a').document = doc('MacBook A edit')
  task(b, 'task-a').document = doc('Mac edit')
  await sync(host, a)
  // Do not acknowledge to simulate a crash after the host commits the request.
  const response = await client.exchange(b)
  assert.equal(response.status.conflicts.length, 1)
  await client.exchange(b)
  assert.equal(client.status().conflicts.length, 1, 'retry cannot duplicate conflicts')
  await client.stop()
  const restarted = await create('client')
  await restarted.exchange(b)
  const conflict = restarted.status().conflicts[0]
  await restarted.resolve(conflict.id, 'both', conflict.currentRev)
  const merged = await sync(restarted, b)
  const texts = merged.projects.flatMap(project => project.tasks).map(item => JSON.stringify(item.document))
  assert.ok(texts.some(text => text.includes('MacBook A edit')))
  assert.ok(texts.some(text => text.includes('Mac edit')))
  const persisted = JSON.parse(await readFile(join(directory, 'host', 'lan-sync-v1.json'), 'utf8'))
  assert.equal(persisted.conflicts.length, 0)
})

test('edits to different paragraphs and fields of one document merge across devices without a conflict', async t => {
  const { host, client, a, b, sync } = await setup(t)
  const paragraphs = (...texts) => ({ type: 'doc', content: texts.map(text => doc(text).content[0]) })
  task(a, 'task-a').document = paragraphs('Mở đầu', 'Phương pháp', 'Kết quả')
  let hostView = await sync(host, a)
  let clientView = await sync(client, b)
  assert.deepEqual(task(clientView, 'task-a').document, task(hostView, 'task-a').document)
  task(hostView, 'task-a').document = paragraphs('Mở đầu — máy chủ', 'Phương pháp', 'Kết quả')
  task(clientView, 'task-a').document = paragraphs('Mở đầu', 'Phương pháp', 'Kết quả — máy khách')
  task(clientView, 'task-a').title = 'Chương 1'
  hostView = await sync(host, hostView)
  clientView = await sync(client, clientView)
  hostView = await sync(host, hostView)
  assert.equal(client.status().conflicts.length, 0)
  assert.equal(host.status().conflicts.length, 0)
  for (const view of [hostView, clientView]) {
    assert.deepEqual(task(view, 'task-a').document, paragraphs('Mở đầu — máy chủ', 'Phương pháp', 'Kết quả — máy khách'))
    assert.equal(task(view, 'task-a').title, 'Chương 1')
  }
})

test('two devices editing different sentences of one paragraph merge without a conflict', async t => {
  const { host, client, a, b, sync } = await setup(t)
  task(a, 'task-a').document = doc('Câu một. Câu hai. Câu ba.')
  let hostView = await sync(host, a)
  let clientView = await sync(client, b)
  task(hostView, 'task-a').document = doc('Câu một của máy chủ. Câu hai. Câu ba.')
  task(clientView, 'task-a').document = doc('Câu một. Câu hai. Câu ba của máy khách.')
  hostView = await sync(host, hostView)
  clientView = await sync(client, clientView)
  hostView = await sync(host, hostView)
  assert.equal(client.status().conflicts.length, 0)
  for (const view of [hostView, clientView]) assert.deepEqual(task(view, 'task-a').document, doc('Câu một của máy chủ. Câu hai. Câu ba của máy khách.'))

  task(hostView, 'task-a').document = doc('Câu một sửa lần nữa. Câu hai. Câu ba của máy khách.')
  task(clientView, 'task-a').document = doc('Câu một bị sửa khác. Câu hai. Câu ba của máy khách.')
  await sync(host, hostView)
  await sync(client, clientView)
  assert.equal(client.status().conflicts.length, 1, 'the same sentence edited on both devices stays a conflict')
})

test('two devices adding documents to one project and renaming it merge without a conflict', async t => {
  const { host, client, a, b, sync } = await setup(t)
  const project = (view, id) => view.projects.find(item => item.id === id)
  const extra = (id, text) => ({ ...structuredClone(task(a, 'task-a')), id, title: id, document: doc(text) })
  project(a, 'project-a').tasks.push(extra('task-host', 'Host document'))
  project(b, 'project-a').tasks.push(extra('task-client', 'Client document'))
  project(b, 'project-a').name = 'Dự án đổi tên'
  let hostView = await sync(host, a)
  let clientView = await sync(client, b)
  hostView = await sync(host, hostView)
  assert.equal(client.status().conflicts.length, 0)
  for (const view of [hostView, clientView]) {
    assert.equal(project(view, 'project-a').name, 'Dự án đổi tên')
    assert.deepEqual(project(view, 'project-a').tasks.map(item => item.id), ['task-a', 'task-host', 'task-client'])
  }
})

test('two devices editing different fields of one template merge without a conflict', async t => {
  const { host, client, a, b, sync } = await setup(t)
  a.documentTemplates.push({ id: 'layout-shared', name: 'Mẫu', source: '\\documentclass{article}{{content}}', untrusted: false })
  const hostView = await sync(host, a)
  let clientView = await sync(client, b)
  hostView.documentTemplates.find(item => item.id === 'layout-shared').name = 'Mẫu luận văn'
  clientView.documentTemplates.find(item => item.id === 'layout-shared').source = '\\documentclass{report}{{content}}'
  await sync(host, hostView)
  clientView = await sync(client, clientView)
  assert.equal(client.status().conflicts.length, 0)
  const merged = clientView.documentTemplates.find(item => item.id === 'layout-shared')
  assert.deepEqual([merged.name, merged.source], ['Mẫu luận văn', '\\documentclass{report}{{content}}'])
})

test('delta sync sends one paragraph each way and falls back to whole records when a base is gone', async t => {
  const { host, client, a, b, sync } = await setup(t)
  const long = (...edits) => ({ type: 'doc', content: Array.from({ length: 300 }, (_, index) => doc(edits.find(([at]) => at === index)?.[1] || `Đoạn ${index} của chương có nội dung đủ dài để đo kích thước gói.`).content[0]) })
  const http = require('node:http'), original = http.request, wire = { sent: 0, received: 0 }
  http.request = (options, callback) => { wire.sent += Number(options.headers?.['Content-Length'] || 0); return original(options, response => { wire.received += Number(response.headers['content-length'] || 0); callback?.(response) }) }
  t.after(() => { http.request = original })
  task(a, 'task-a').document = long()
  let hostView = await sync(host, a)
  let clientView = await sync(client, b)
  clientView = await sync(client, clientView)
  const fullBytes = Buffer.byteLength(JSON.stringify(task(hostView, 'task-a').document))

  // Upload: the client sends a patch and receives a patch echo, not the document twice.
  clientView = structuredClone(clientView)
  task(clientView, 'task-a').document = long([5, 'Máy khách sửa đoạn 5.'])
  wire.sent = wire.received = 0
  clientView = await sync(client, clientView)
  assert.ok(wire.sent + wire.received < fullBytes / 4, `${wire.sent + wire.received} bytes for a one-paragraph edit of ${fullBytes}`)
  hostView = await sync(host, structuredClone(hostView))
  assert.deepEqual(task(hostView, 'task-a').document, long([5, 'Máy khách sửa đoạn 5.']))

  // Download: a host edit reaches the client as a patch.
  hostView = structuredClone(hostView)
  task(hostView, 'task-a').document = long([5, 'Máy khách sửa đoạn 5.'], [200, 'Máy chủ sửa đoạn 200.'])
  hostView = await sync(host, hostView)
  wire.sent = wire.received = 0
  clientView = await sync(client, structuredClone(clientView))
  assert.ok(wire.received < fullBytes / 4, `${wire.received} bytes downloaded`)
  assert.deepEqual(task(clientView, 'task-a').document, long([5, 'Máy khách sửa đoạn 5.'], [200, 'Máy chủ sửa đoạn 200.']))

  // The host moves two revisions ahead, so the client's patch base is gone: it resends the
  // whole record and the edits to different paragraphs still merge.
  for (const [at, text] of [[100, 'Máy chủ lần 1.'], [101, 'Máy chủ lần 2.']]) {
    hostView = structuredClone(hostView)
    task(hostView, 'task-a').document.content[at] = doc(text).content[0]
    hostView = await sync(host, hostView)
  }
  clientView = structuredClone(clientView)
  task(clientView, 'task-a').document.content[250] = doc('Máy khách đoạn 250.').content[0]
  clientView = await sync(client, clientView)
  assert.equal(client.status().conflicts.length, 0)
  const merged = JSON.stringify(task(clientView, 'task-a').document)
  for (const text of ['Máy chủ lần 1.', 'Máy chủ lần 2.', 'Máy khách đoạn 250.', 'Máy chủ sửa đoạn 200.']) assert.ok(merged.includes(text), text)
})

test('the host sends patches only to peers that announce delta sync', async t => {
  const { directory, host, a, client, b, sync } = await setup(t)
  await sync(client, b)
  task(a, 'task-a').document = { type: 'doc', content: Array.from({ length: 50 }, (_, index) => doc(`Đoạn ${index}`).content[0]) }
  await sync(host, a)
  const state = JSON.parse(await readFile(join(directory, 'client', 'lan-sync-v1.json'), 'utf8'))
  const ask = deltaVersion => request(state.connection.host, state.connection.port, '/exchange', { requestId: randomUUID(), at: Date.now(), ops: [], sinceRev: state.revision, deltaVersion }, state.connection.key, state.deviceId)
  const old = await ask(undefined)
  const legacyEntry = old.records['task:task-a']
  assert.ok(legacyEntry.value && !legacyEntry.patch, 'a peer without delta support gets the whole record')
  const fresh = await ask(1)
  assert.equal(fresh.deltaVersion, 1)
  assert.ok(fresh.records['task:task-a'].patch, 'a peer one revision behind gets a patch')
  assert.equal(fresh.records['task:task-a'].from, state.records['task:task-a'].rev)
  // A patch against a base the host no longer has changes nothing and asks for the whole record.
  const reply = await request(state.connection.host, state.connection.port, '/exchange', { requestId: randomUUID(), at: Date.now(), sinceRev: state.revision, deltaVersion: 1, ops: [{ key: 'task:task-a', baseRev: 999, patch: { set: { title: 'x' }, unset: [] }, digest: 'f'.repeat(64) }] }, state.connection.key, state.deviceId)
  assert.deepEqual(reply.needFull, ['task:task-a'])
  assert.doesNotMatch(JSON.stringify((await host.exchange(structuredClone(a))).workspace || a), /"title":"x"/)
})

test('three peers keep each concurrent task edit as one stable conflict and an editable copy', async t => {
  const { host, client, a, b, sync, create } = await setup(t)
  const third = await create('third')
  let c = workspace('c', 'Gamma')
  const invite = await host.invitation('127.0.0.1')
  await third.configure('client', c, invite.code)
  c = await sync(third, c)
  let hostSnapshot = await sync(host, a)
  let clientSnapshot = await sync(client, b)
  c = await sync(third, c)
  assert.deepEqual(
    [task(hostSnapshot, 'task-a'), task(clientSnapshot, 'task-a'), task(c, 'task-a')].map(item => item.document),
    [doc('Alpha'), doc('Alpha'), doc('Alpha')],
    'all peers must start from the same task revision',
  )

  task(hostSnapshot, 'task-a').document = doc('Host edit')
  task(clientSnapshot, 'task-a').document = doc('First client edit')
  task(c, 'task-a').document = doc('Third peer edit')
  await sync(host, hostSnapshot)
  const first = await client.exchange(clientSnapshot)
  const second = await third.exchange(c)
  assert.equal(first.status.conflicts.length, 1)
  assert.equal(second.status.conflicts.length, 2)

  await client.exchange(clientSnapshot)
  await third.exchange(c)
  const conflicts = client.status().conflicts
  assert.equal(conflicts.length, 2, 'retrying each stale task snapshot must not duplicate either conflict')
  for (const conflict of conflicts) await client.resolve(conflict.id, 'both', conflict.currentRev)

  const fromClient = await sync(client, clientSnapshot)
  const fromThird = await sync(third, c)
  const allTasks = [...fromClient.projects, ...fromThird.projects].flatMap(project => project.tasks)
  const taskDocuments = new Set(allTasks.map(item => JSON.stringify(item.document)))
  assert.ok(taskDocuments.has(JSON.stringify(doc('Host edit'))))
  assert.ok(taskDocuments.has(JSON.stringify(doc('First client edit'))))
  assert.ok(taskDocuments.has(JSON.stringify(doc('Third peer edit'))))
  assert.equal(host.status().conflicts.length, 0)
  assert.equal(client.status().conflicts.length, 0)
  assert.equal(third.status().conflicts.length, 0)
})

test('three-way task merge combines independent note edits but rejects edits to the same note', async () => {
  const { taskBase, reconcileTask, rebaseSyncWorkspace } = await import('../../../src/services/sync/LanSyncData.js')
  const baseTask = structuredClone(task(workspace('a', 'Base'), 'task-a'))
  baseTask.notes = [
    { id: 'note-a', text: 'A', done: false, todo: true, anchor: null },
    { id: 'note-b', text: 'B', done: false, todo: true, anchor: null },
  ]
  const local = structuredClone(baseTask)
  local.notes[0].text = 'A changed locally'
  const remote = structuredClone(baseTask)
  remote.document = doc('Remote manuscript edit')
  remote.notes[1].done = true

  const merged = reconcileTask(taskBase(baseTask), local, remote)
  assert.deepEqual(merged.document, doc('Remote manuscript edit'))
  assert.deepEqual(merged.notes, [
    { id: 'note-a', text: 'A changed locally', done: false, todo: true, anchor: null },
    { id: 'note-b', text: 'B', done: true, todo: true, anchor: null },
  ])

  const overlapping = structuredClone(remote)
  overlapping.notes[0].text = 'A changed remotely too'
  assert.equal(reconcileTask(taskBase(baseTask), local, overlapping), null)

  const deleted = structuredClone(baseTask)
  deleted.notes.splice(0, 1)
  assert.equal(reconcileTask(taskBase(baseTask), local, deleted), null, 'delete-versus-edit must remain a conflict')

  const independentDelete = structuredClone(baseTask)
  independentDelete.notes.splice(1, 1)
  const independentEdit = structuredClone(baseTask)
  independentEdit.notes[0].done = true
  assert.deepEqual(reconcileTask(taskBase(baseTask), independentEdit, independentDelete).notes, [
    { id: 'note-a', text: 'A', done: true, todo: true, anchor: null },
  ], 'delete of another note merges with an independent edit')

  const submitted = workspace('a', 'Submitted snapshot')
  const unchangedLive = structuredClone(submitted)
  const received = structuredClone(submitted)
  task(received, 'task-a').document = doc('Newer remote snapshot')
  const rebased = rebaseSyncWorkspace(submitted, unchangedLive, received)
  assert.equal(rebased.recovered, 0)
  assert.match(JSON.stringify(task(rebased.workspace, 'task-a').document), /Newer remote snapshot/)
})

test('offline edits reconnect after host restart on its saved port', async t => {
  const { host, client, a, b, sync, create } = await setup(t)
  const port = host.status().port
  await host.stop()
  task(b, 'task-b').document = doc('Edited offline')
  await assert.rejects(client.exchange(b))
  const restarted = await create('host')
  assert.equal(restarted.status().port, port)
  const merged = await sync(client, b)
  assert.match(JSON.stringify(task(merged, 'task-b').document), /Edited offline/)
  const hostView = await sync(restarted, a)
  assert.match(JSON.stringify(task(hostView, 'task-b').document), /Edited offline/)
})

test('host status distinguishes a listening server from recent peer contact, including old clients', async t => {
  const { directory, host, b, client, create, sync } = await setup(t)
  await host.stop()
  let clock = Date.now()
  const restarted = await create('host', { now: () => clock })
  assert.equal(restarted.status().connected, true, 'server is listening')
  assert.equal(restarted.status().peers[0].online, false, 'listening is not proof a peer is online')
  assert.equal(restarted.status().lastPeerSyncAt, null)
  const next = await sync(client, b)
  assert.equal(restarted.status().peers[0].online, true)
  assert.ok(restarted.status().peers[0].receivedRevision > 0)
  const contact = restarted.status().lastPeerSyncAt
  clock += 21000
  await sync(restarted, next)
  assert.equal(restarted.status().peers[0].online, false, 'local polling does not refresh peer activity')
  assert.equal(restarted.status().lastPeerSyncAt, contact)
  const profile = JSON.parse(await readFile(join(directory, 'client', 'lan-sync-v1.json'), 'utf8'))
  const result = await request(profile.connection.host, profile.connection.port, '/exchange', { requestId: randomUUID(), at: Date.now(), ops: [], sinceRev: profile.revision }, profile.connection.key, profile.deviceId)
  assert.equal(result.revision, profile.revision, 'unchanged v1 request used by Windows still works')
  assert.deepEqual(result.pdfOffers, [], 'old clients never receive PDF payloads')
  assert.equal(restarted.status().peers[0].online, true)
  await restarted.revoke(profile.deviceId)
  assert.deepEqual(restarted.status().peers, [])
  assert.equal(restarted.status().lastPeerSyncAt, null)
})

test('LAN messages do not report successful delivery while conflicts or disconnected peers remain', async () => {
  const { lanSyncLabel, lanSyncResultMessage } = await import('../../../src/services/sync/LanSyncStatus.js')
  assert.match(lanSyncLabel({ mode: 'host', peers: [{ online: false }] }), /chờ máy/)
  assert.match(lanSyncResultMessage({ mode: 'host', peers: [{ online: false }] }), /Chưa có máy khác/)
  assert.match(lanSyncLabel({ mode: 'client', connected: true, conflicts: [{}] }), /1 xung đột/)
  assert.match(lanSyncResultMessage({ mode: 'client', connected: true, conflicts: [{}] }), /chưa đồng bộ/)
  assert.match(lanSyncLabel({ mode: 'client', connected: true, error: 'Offline' }), /mất kết nối/)
  assert.equal(lanSyncResultMessage({ mode: 'client', connected: true, conflicts: [] }), 'Đã đồng bộ và lưu trên máy.')
  assert.equal(lanSyncResultMessage({ mode: 'client', connected: true, pdfError: 'PDF pending' }), 'PDF pending')
})

test('tombstones propagate deletion without resurrecting unchanged offline copies', async t => {
  const { host, client, a, b, sync } = await setup(t)
  a.projects = a.projects.filter(project => project.id !== 'project-b')
  await sync(host, a)
  const received = await sync(client, b)
  assert.equal(task(received, 'task-b'), undefined)
  const again = await sync(client, received)
  assert.equal(task(again, 'task-b'), undefined)
})

test('delete-versus-edit keeps recoverable content and stale conflict choices are rejected', async t => {
  const { host, client, a, b, sync } = await setup(t)
  task(a, 'task-a').document = doc('Keep this revision')
  b.projects = b.projects.filter(project => project.id !== 'project-a')
  await sync(host, a)
  let received = await sync(client, b)
  const conflict = client.status().conflicts.find(item => item.key === 'task:task-a')
  assert.ok(conflict.deleted)
  task(a, 'task-a').document = doc('Newer revision')
  await sync(host, a)
  await assert.rejects(client.resolve(conflict.id, 'incoming', conflict.currentRev), /vừa thay đổi/)
  received = await sync(client, received)
  const refreshed = client.status().conflicts.find(item => item.key === 'task:task-a')
  await client.resolve(refreshed.id, 'current', refreshed.currentRev)
  const final = await sync(client, received)
  assert.match(JSON.stringify(task(final, 'task-a').document), /Newer revision/)
})

test('one-use pairing, revocation, invalid records and replay requests cannot mutate the host', async t => {
  const { directory, host, client, b } = await setup(t)
  const other = createLanSync({ directory: join(directory, 'other') }); await other.init(); t.after(() => other.stop())
  const invite = await host.invitation('127.0.0.1')
  await other.configure('client', workspace('c', 'C'), invite.code)
  const fourth = createLanSync({ directory: join(directory, 'fourth') }); await fourth.init(); t.after(() => fourth.stop())
  await assert.rejects(fourth.configure('client', workspace('d', 'D'), invite.code))
  const state = JSON.parse(await readFile(join(directory, 'client', 'lan-sync-v1.json'), 'utf8'))
  const payload = { requestId: randomUUID(), at: Date.now(), ops: [{ key: '__proto__', value: {}, baseRev: 0 }] }
  await assert.rejects(request(state.connection.host, state.connection.port, '/exchange', payload, state.connection.key, state.deviceId), /không hợp lệ/)
  await assert.rejects(request(state.connection.host, state.connection.port, '/exchange', payload, state.connection.key, state.deviceId), /hết hạn/)
  await host.revoke(client.status().deviceId)
  await assert.rejects(client.exchange(b), /ngắt quyền/)
})

test('renderer rebase preserves typing during network I/O and makes conflict copies', async () => {
  const { rebaseSyncWorkspace } = await import('../../../src/services/sync/LanSyncData.js')
  const base = workspace('a', 'Original'), live = structuredClone(base), remote = structuredClone(base)
  task(live, 'task-a').document = doc('Typed while syncing')
  task(remote, 'task-a').document = doc('Remote revision')
  const result = rebaseSyncWorkspace(base, live, remote)
  const texts = result.workspace.projects.flatMap(project => project.tasks).map(item => JSON.stringify(item.document))
  assert.equal(result.recovered, 1)
  assert.ok(texts.some(text => text.includes('Typed while syncing')))
  assert.ok(texts.some(text => text.includes('Remote revision')))
})

test('a remote template update invalidates local LaTeX trust in its unchanged documents', async () => {
  const { workspaceRecords, recordsWorkspace } = await import('../../../src/services/sync/LanSyncData.js')
  const local = workspace('a', 'Content')
  task(local, 'task-a').activeDocumentTemplateId = 'layout-demo'
  local.documentTemplates = [{ id: 'layout-demo', name: 'Template', source: '{{content}}', untrusted: false }]
  const remote = workspaceRecords(local)
  remote['documentTemplates:layout-demo'].source = '\\input{external}{{content}}'
  const result = recordsWorkspace(remote, local)
  assert.equal(task(result, 'task-a').sourceTrusted, false)
  assert.equal(result.documentTemplates[0].untrusted, true)
})

test('idle polls send no documents and do not rewrite the persistent sync profile', async t => {
  const { directory, host, client, a, b, sync } = await setup(t)
  const local = await sync(client, b)
  const hostFile = join(directory, 'host', 'lan-sync-v1.json')
  const clientFile = join(directory, 'client', 'lan-sync-v1.json')
  const beforeHost = await readFile(hostFile, 'utf8'), beforeClient = await readFile(clientFile, 'utf8')
  const persisted = JSON.parse(beforeClient)
  const result = await request(persisted.connection.host, persisted.connection.port, '/exchange', { requestId: randomUUID(), at: Date.now(), ops: [], sinceRev: persisted.revision }, persisted.connection.key, persisted.deviceId)
  assert.equal(result.partial, true)
  assert.deepEqual(result.records, {})
  await sync(client, local)
  await sync(host, a)
  assert.equal(await readFile(hostFile, 'utf8'), beforeHost)
  assert.equal(await readFile(clientFile, 'utf8'), beforeClient)
})

test('an idle poll returns no workspace until something new arrives, including an unconfirmed round', async t => {
  const { directory, host, client, a, b, sync } = await setup(t)
  assert.equal((await host.exchange(a)).workspace, null)
  assert.equal((await client.exchange(b)).workspace, null)
  // The renderer may defer applying a round (a dialog is open); it must keep receiving it.
  task(a, 'task-a').document = doc('Host edit while client waits')
  await sync(host, a)
  const deferred = await client.exchange(b)
  assert.match(JSON.stringify(task(deferred.workspace, 'task-a').document), /Host edit while client waits/)
  const again = await client.exchange(b)
  assert.ok(again.workspace, 'an unconfirmed round is offered again')
  await client.acknowledge(again.receipt)
  assert.equal((await client.exchange(again.workspace)).workspace, null)
  // A local edit is still sent and validated after idle polls.
  const edited = structuredClone(again.workspace)
  task(edited, 'task-b').document = doc('Client edit after idle polls')
  await sync(client, edited)
  assert.match(JSON.stringify(task(await sync(host, a), 'task-b').document), /Client edit after idle polls/)
  const invalid = structuredClone(edited)
  task(invalid, 'task-b').document = { type: 'not-a-document' }
  await assert.rejects(client.exchange(invalid))
  // The profile keeps only revisions as the confirmed base, not a third copy of every document.
  const profile = JSON.parse(await readFile(join(directory, 'client', 'lan-sync-v1.json'), 'utf8'))
  assert.ok(Object.values(profile.bases).length > 0)
  for (const entry of Object.values(profile.bases)) assert.deepEqual(Object.keys(entry), ['rev'])
})

test('a rejected change rolls back records, conflicts and the saved profile', async t => {
  const { directory, host, client, a } = await setup(t)
  const hostFile = join(directory, 'host', 'lan-sync-v1.json')
  const before = await readFile(hostFile, 'utf8'), status = host.status()
  const state = JSON.parse(await readFile(join(directory, 'client', 'lan-sync-v1.json'), 'utf8'))
  const valid = { ...task(a, 'task-a'), projectId: 'project-a', document: doc('Would be accepted') }
  delete valid.sourceTrusted
  // The second op passes the shape check, so the first is already in the candidate when validation fails.
  const ops = [{ key: 'task:task-a', value: valid, baseRev: 1 }, { key: 'task:task-z', value: { ...valid, id: 'task-z', document: { type: 'broken' } }, baseRev: 0 }]
  await assert.rejects(request(state.connection.host, state.connection.port, '/exchange', { requestId: randomUUID(), at: Date.now(), ops, sinceRev: 0 }, state.connection.key, state.deviceId))
  assert.equal(await readFile(hostFile, 'utf8'), before)
  assert.deepEqual(host.status().conflicts, status.conflicts)
  assert.match(JSON.stringify(task((await host.exchange(structuredClone(a))).workspace || a, 'task-a').document), /Alpha/)
  assert.doesNotMatch(JSON.stringify((await client.exchange(structuredClone(a))).workspace || {}), /Would be accepted/)
})

test('stop aborts a request to an unreachable host instead of waiting for its timeout', async t => {
  const { host, client, b } = await setup(t)
  const port = host.status().port
  await host.stop()
  // Accepts connections but never answers, like a host that went to sleep mid-request.
  const sockets = new Set()
  const blackHole = net.createServer(socket => { sockets.add(socket); socket.on('error', () => {}) })
  await new Promise(resolve => blackHole.listen(port, '127.0.0.1', resolve))
  t.after(() => { for (const socket of sockets) socket.destroy(); return new Promise(resolve => blackHole.close(resolve)) })
  const pending = client.exchange(b)
  pending.catch(() => {})
  await new Promise(resolve => setTimeout(resolve, 200))
  const startedAt = Date.now()
  await client.stop()
  assert.ok(Date.now() - startedAt < 3000, 'stop must not wait for the 30 s request timeout')
  await assert.rejects(pending)
})

test('replay protection covers requests stamped ahead of the host clock', async t => {
  const { directory } = await setup(t)
  const persisted = JSON.parse(await readFile(join(directory, 'client', 'lan-sync-v1.json'), 'utf8'))
  const send = payload => request(persisted.connection.host, persisted.connection.port, '/exchange', payload, persisted.connection.key, persisted.deviceId)
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const ahead = { requestId: randomUUID(), at: Date.now() + 4.5 * 60000, ops: [], sinceRev: persisted.revision }
  await send(ahead)
  t.mock.timers.tick(6 * 60000)
  // Any later request prunes the replay cache.
  await send({ requestId: randomUUID(), at: Date.now(), ops: [], sinceRev: persisted.revision })
  await assert.rejects(send(ahead), /hết hạn|ngắt quyền/)
})

test('clock skew reports how to repair the time mismatch', async t => {
  const { directory } = await setup(t)
  const persisted = JSON.parse(await readFile(join(directory, 'client', 'lan-sync-v1.json'), 'utf8'))
  const payload = { requestId: randomUUID(), at: Date.now() + 6 * 60_000, ops: [], sinceRev: persisted.revision }
  await assert.rejects(
    request(persisted.connection.host, persisted.connection.port, '/exchange', payload, persisted.connection.key, persisted.deviceId),
    /Đồng hồ giữa hai máy lệch quá 5 phút.*đồng bộ thời gian tự động/,
  )
})

test('pairing rejects oversized bodies before reading them and readBody enforces a shared budget', async t => {
  const { host } = await setup(t)
  await host.invitation('127.0.0.1')
  const responseStatus = (headers, send) => new Promise((resolve, reject) => {
    const req = http.request({ hostname: '127.0.0.1', port: host.status().port, path: '/pair', method: 'POST', agent: false, headers: { ...headers, 'X-Vietlatex-Device': randomUUID() } }, response => { response.resume(); resolve(response.statusCode) })
    req.on('error', reject)
    send(req)
  })
  // Send headers without uploading the oversized body: the server must reject
  // immediately. Writing it concurrently can race a closed socket on macOS.
  assert.equal(await responseStatus({ 'Content-Length': 1024 * 1024 }, req => req.flushHeaders()), 413)
  // A chunked request cannot be rejected from its headers; overflowing while
  // reading must keep the socket alive long enough to deliver the 413 response.
  assert.equal(await responseStatus({}, req => { req.write(Buffer.alloc(64 * 1024)); req.end(Buffer.alloc(1)) }), 413)

  const budget = { used: 0, max: 10 }
  const chunks = async function* (sizes) { for (const size of sizes) yield Buffer.alloc(size, 97) }
  await assert.rejects(readBody(chunks([6, 6]), 100, budget), { status: 503 })
  assert.equal(budget.used, 0, 'a failed read releases its reservation')
  await assert.rejects(readBody(chunks([6, 6]), 8), { status: 413 })
  assert.equal(await readBody(chunks([4, 4]), 100, budget), 'aaaaaaaa')
  assert.equal(budget.used, 0)
})

test('a host whose saved port is taken reports disconnected and can be re-enabled on a new port', async t => {
  const { host, a, create } = await setup(t)
  const port = host.status().port
  await host.stop()
  const blocker = net.createServer()
  await new Promise(resolve => blocker.listen(port, '0.0.0.0', resolve))
  t.after(() => new Promise(resolve => blocker.close(resolve)))
  const restarted = await create('host')
  assert.equal(restarted.status().connected, false)
  await assert.rejects(restarted.invitation('127.0.0.1'), /Bật máy chủ/)
  await restarted.configure('host', a)
  assert.equal(restarted.status().connected, true)
  assert.notEqual(restarted.status().port, port)
})

test('startup removes only stale sync-profile temp files', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'vietlatex-lan-temp-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const stale = join(directory, `lan-sync-v1.json.${randomUUID()}.tmp`), recent = join(directory, `lan-sync-v1.json.${randomUUID()}.tmp`)
  await Promise.all([writeFile(stale, 'partial'), writeFile(recent, 'in progress')])
  const old = new Date(Date.now() - 48 * 60 * 60 * 1000)
  await utimes(stale, old, old)
  const service = createLanSync({ directory, name: 'temp' })
  t.after(() => service.stop())
  await service.init()
  await assert.rejects(access(stale), { code: 'ENOENT' })
  await access(recent)
})

test('compiled PDFs transfer both directions, survive restart and never grant source trust', async t => {
  const { host, client, a, b, sync, create } = await setup(t)
  const input = { id: 'task-a', source: '\\documentclass{article} Alpha', images: [], assets: [] }
  const bytes = Buffer.from('%PDF-1.7\ncompiled Alpha\n%%EOF')
  await host.publishPdf(a, input, bytes)
  const remote = await sync(client, b)
  const downloaded = await client.getPdf(remote, input)
  assert.deepEqual(downloaded.bytes, bytes)
  assert.equal(downloaded.shared, true)
  assert.equal(task(remote, 'task-a').sourceTrusted, false)
  assert.equal(await client.getPdf(remote, { ...input, source: 'different source' }), null)
  assert.equal(await client.getPdf(remote, { ...input, assets: [{ filename: 'data.csv', data: 'changed' }] }), null)
  const edited = structuredClone(remote); task(edited, 'task-a').document = doc('New manuscript')
  assert.equal(await client.getPdf(edited, input), null)
  await client.stop()
  const restarted = await create('client')
  assert.deepEqual((await restarted.getPdf(remote, input)).bytes, bytes)
  const bInput = { ...input, id: 'task-b', source: 'Beta source' }, bBytes = Buffer.from('%PDF-1.7\ncompiled Beta\n%%EOF')
  await restarted.publishPdf(remote, bInput, bBytes)
  const beforeUpload = host.status().pdfRevision
  await sync(restarted, remote)
  // No document changed, so only this counter tells the host's window to look again.
  assert.equal(host.status().pdfRevision, beforeUpload + 1)
  const hostView = await sync(host, a)
  assert.deepEqual((await host.getPdf(hostView, bInput)).bytes, bBytes)
  assert.equal((await host.getPdf(hostView, bInput)).shared, true)
  await assert.rejects(host.publishPdf(a, input, Buffer.from('not a PDF')), /PDF/)
})

test('stale PDF is not offered after a remote manuscript edit; damaged cache preserves LAN documents', async t => {
  const { directory, host, client, a, b, sync, create } = await setup(t)
  const input = { id: 'task-a', source: 'original', images: [], assets: [] }
  await host.publishPdf(a, input, Buffer.from('%PDF-1.7\noriginal\n%%EOF'))
  task(a, 'task-a').document = doc('changed')
  const current = await sync(host, a), remote = await sync(client, b)
  assert.equal(await client.getPdf(remote, input), null)
  await host.stop()
  const file = join(directory, 'host', 'lan-sync-v1.json')
  const saved = JSON.parse(await readFile(file, 'utf8')); saved.pdfs['task-a'].data = 'corrupt'
  await writeFile(file, JSON.stringify(saved))
  const restarted = await create('host')
  assert.equal(restarted.status().mode, 'host')
  assert.match(restarted.status().pdfError, /hỏng/)
  assert.equal(await restarted.getPdf(current, input), null)
  assert.match(JSON.stringify((await sync(restarted, current)).projects), /changed/)
})

test('a damaged client profile falls back to its backup and keeps syncing; a damaged host profile is never rolled back', async t => {
  const { directory, host, client, a, b, sync, create } = await setup(t)
  task(b, 'task-b').document = doc('Máy khách sửa lần 1')
  let clientView = await sync(client, b)
  task(clientView, 'task-b').document = doc('Máy khách sửa lần 2')
  clientView = await sync(client, structuredClone(clientView))
  await client.stop()
  const folder = join(directory, 'client'), profile = join(folder, 'lan-sync-v1.json')
  await access(`${profile}.bak`)
  await writeFile(profile, '{"version":1,"mode":"cli')
  const restarted = await create('client')
  assert.equal(restarted.status().mode, 'client')
  assert.match(restarted.status().error, /dự phòng/)
  assert.ok((await readdir(folder)).some(name => /^lan-sync-v1\.corrupt-\d+\.json$/.test(name)), 'the damaged file is kept')
  // The backup is one write behind: resending the confirmed workspace changes nothing on the host.
  clientView = await sync(restarted, clientView)
  assert.equal(restarted.status().conflicts.length, 0)
  assert.equal(restarted.status().error, '')
  task(clientView, 'task-b').document = doc('Máy khách sửa lần 3')
  await sync(restarted, structuredClone(clientView))
  assert.match(JSON.stringify(await sync(host, a)), /Máy khách sửa lần 3/)

  await host.stop()
  const hostProfile = join(directory, 'host', 'lan-sync-v1.json')
  await writeFile(hostProfile, 'hỏng')
  await assert.rejects(create('host'), /Bản dự phòng .* máy chủ/)
  assert.equal(await readFile(hostProfile, 'utf8'), 'hỏng')
  // A crash between the two renames leaves only the backup, the last committed state: it loads.
  await rm(hostProfile)
  const revived = await create('host')
  assert.equal(revived.status().mode, 'host')
  assert.equal(revived.status().error, '')
})

test('PDF upload verifies digest before mutation and idle PDF downloads do not rewrite the profile', async t => {
  const { directory, host, a } = await setup(t)
  const input = { id: 'task-a', source: 'source', images: [], assets: [] }
  const bytes = Buffer.from('%PDF-1.7\nverified\n%%EOF')
  const published = await host.publishPdf(a, input, bytes)
  const clientProfile = JSON.parse(await readFile(join(directory, 'client', 'lan-sync-v1.json'), 'utf8'))
  const send = body => request(clientProfile.connection.host, clientProfile.connection.port, '/pdf', { requestId: randomUUID(), at: Date.now(), ...body }, clientProfile.connection.key, clientProfile.deviceId)
  await assert.rejects(send({ upload: { ...published, data: Buffer.from('%PDF-1.7\ntampered').toString('base64') } }), /SHA-256/)
  assert.deepEqual((await host.getPdf(a, input)).bytes, bytes)
  const file = join(directory, 'host', 'lan-sync-v1.json'), before = await readFile(file, 'utf8')
  assert.equal((await send({ id: input.id, sha256: published.sha256 })).pdf.data, bytes.toString('base64'))
  assert.equal(await readFile(file, 'utf8'), before, 'viewing an already shared PDF never writes the profile')
})

const freePort = () => new Promise(resolve => { const server = net.createServer().listen(0, '127.0.0.1', () => { const { port } = server.address(); server.close(() => resolve(port)) }) })
const freeUdpPort = () => new Promise(resolve => { const socket = dgram.createSocket('udp4'); socket.bind(0, '127.0.0.1', () => { const { port } = socket.address(); socket.close(() => resolve(port)) }) })
async function moveClientTo(directory, port, options) {
  const file = join(directory, 'client', 'lan-sync-v1.json')
  const saved = JSON.parse(await readFile(file, 'utf8')); saved.connection.port = port
  await writeFile(file, JSON.stringify(saved))
  const client = createLanSync({ directory: join(directory, 'client'), name: 'client', ...options })
  await client.init()
  return { client, file }
}

test('client follows its paired host to a new address without pairing again', async t => {
  const discovery = { port: await freeUdpPort(), targets: () => ['127.0.0.1'] }
  const { directory, host, client, b, sync } = await setup(t, { discovery })
  await client.stop()
  const { client: moved, file } = await moveClientTo(directory, await freePort(), { discovery })
  t.after(() => moved.stop())
  const received = await sync(moved, b)
  assert.ok(task(received, 'task-a'))
  assert.equal(moved.status().error, '')
  assert.equal(JSON.parse(await readFile(file, 'utf8')).connection.port, host.status().port, 'new address is saved for the next start')
})

test('discovery only accepts answers proven with the pairing key', async t => {
  const discovery = { port: await freeUdpPort(), targets: () => ['127.0.0.1'] }
  const { directory, client } = await setup(t, { discovery })
  const profile = JSON.parse(await readFile(join(directory, 'client', 'lan-sync-v1.json'), 'utf8'))
  const options = { deviceId: client.status().deviceId, port: discovery.port, targets: ['127.0.0.1'], timeout: 500 }
  assert.equal((await discover({ ...options, key: profile.connection.key })).port, profile.connection.port)
  assert.equal(await discover({ ...options, key: secret() }), null)
  assert.equal(await discover({ ...options, key: profile.connection.key, deviceId: randomUUID() }), null, 'unknown devices get no answer')
})

test('sleep interrupts a stalled request instead of holding the sync queue', async t => {
  const stalled = http.createServer(() => {})
  await new Promise(resolve => stalled.listen(0, '127.0.0.1', resolve))
  t.after(() => { stalled.closeAllConnections(); stalled.close() })
  const { directory, client, b } = await setup(t, { discovery: false })
  await client.stop()
  const { client: sleeping } = await moveClientTo(directory, stalled.address().port, { discovery: false })
  t.after(() => sleeping.stop())
  const started = Date.now(), pending = sleeping.exchange(b)
  setTimeout(() => sleeping.interrupt(), 200)
  await assert.rejects(pending, /tạm ngủ/)
  assert.ok(Date.now() - started < 5000)
  assert.equal(sleeping.status().mode, 'client', 'pairing survives the interruption')
})

test('keep-awake preference is stored per machine', async t => {
  const { directory, host, create } = await setup(t, { discovery: false })
  assert.equal(host.status().keepAwake, false)
  assert.equal((await host.setKeepAwake(true)).keepAwake, true)
  await host.stop()
  assert.equal((await create('host', { discovery: false })).status().keepAwake, true)
  assert.equal(JSON.parse(await readFile(join(directory, 'host', 'lan-sync-v1.json'), 'utf8')).keepAwake, true)
})

test('physical adapters are offered before WSL, Hyper-V and VPN addresses', () => {
  const v4 = address => [{ family: 'IPv4', internal: false, address }]
  const found = lanAddresses({
    'vEthernet (WSL (Hyper-V firewall))': v4('172.28.112.1'),
    'Loopback Pseudo-Interface 1': [{ family: 'IPv4', internal: true, address: '127.0.0.1' }],
    'Wi-Fi': [...v4('192.168.1.20'), { family: 'IPv6', internal: false, address: 'fe80::1' }],
    'VirtualBox Host-Only Network': v4('192.168.56.1'),
    Ethernet: v4('10.0.0.5'),
    Public: v4('8.8.8.8'),
  })
  assert.deepEqual(found.map(item => [item.address, item.virtual]), [['192.168.1.20', false], ['10.0.0.5', false], ['172.28.112.1', true], ['192.168.56.1', true]])
  assert.equal(found[0].name, 'Wi-Fi')
})
