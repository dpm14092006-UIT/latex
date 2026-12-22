// Main-process cost of one sync round on a large workspace: an idle poll (the
// renderer sends one every 5 seconds), and a one-paragraph edit in each
// direction, with the bytes each sends and receives over HTTP.
// Usage: node tests/benchmarks/sync-exchange-bench.cjs [--tasks 20] [--paragraphs 1000] [--rounds 5] [--out file.json]
const { mkdtemp, rm, stat, writeFile } = require('node:fs/promises')
const { join } = require('node:path')
const { tmpdir } = require('node:os')
const { performance } = require('node:perf_hooks')
const http = require('node:http')
// Count encrypted HTTP bytes: request bodies from Content-Length, replies from theirs.
const wire = { sent: 0, received: 0 }
const originalRequest = http.request
http.request = (options, callback) => {
  wire.sent += Number(options.headers?.['Content-Length'] || 0)
  return originalRequest(options, response => { wire.received += Number(response.headers['content-length'] || 0); callback?.(response) })
}
const { createLanSync } = require('../../electron/sync/lan-sync.cjs')

const args = Object.fromEntries(process.argv.slice(2).reduce((pairs, value, index, list) => value.startsWith('--') ? [...pairs, [value.slice(2), list[index + 1]]] : pairs, []))
const TASKS = Number(args.tasks || 20), PARAGRAPHS = Number(args.paragraphs || 1000), ROUNDS = Number(args.rounds || 5)
const sentence = (task, index) => `Đoạn ${index} của tài liệu ${task}: phương trình được xét trên miền bị chặn. Kết quả hội tụ đều theo chuẩn năng lượng.`
const documentOf = (task, edit = -1, mark = 'Máy khách sửa') => ({ type: 'doc', content: Array.from({ length: PARAGRAPHS }, (_, index) => ({ type: 'paragraph', content: [{ type: 'text', text: index === edit ? `${sentence(task, index)} ${mark}.` : sentence(task, index) }] })) })
const taskOf = index => ({ id: `task-${index}`, title: `Chương ${index}`, document: documentOf(index), sourceDraft: '', sourceEdited: false, sourceTrusted: true, assets: [], settings: {} })
const workspace = () => ({ version: 1, projects: [{ id: 'project-bench', name: 'Bench', activeTaskId: 'task-0', tasks: Array.from({ length: TASKS }, (_, index) => taskOf(index)) }], activeProjectId: 'project-bench', customTemplates: [], documentTemplates: [] })
const small = () => ({ version: 1, projects: [{ id: 'project-client', name: 'Client', activeTaskId: 'task-client', tasks: [{ ...taskOf(0), id: 'task-client', document: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Client' }] }] } }] }], activeProjectId: 'project-client', customTemplates: [], documentTemplates: [] })
const median = values => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]

async function timed(work) {
  const before = { ...wire }, start = performance.now()
  const result = await work()
  return { ms: performance.now() - start, result, bytes: wire.sent - before.sent + wire.received - before.received }
}

async function main() {
  const directory = await mkdtemp(join(tmpdir(), 'vietlatex-sync-bench-'))
  const services = []
  try {
    const create = async name => { const service = createLanSync({ directory: join(directory, name), name, discovery: false }); await service.init(); services.push(service); return service }
    const host = await create('host'), client = await create('client')
    let hostView = workspace()
    await host.configure('host', hostView)
    await client.configure('client', small(), (await host.invitation('127.0.0.1')).code)
    const sync = async (service, value) => { const result = await service.exchange(value); if (result.workspace) await service.acknowledge(result.receipt); return result.workspace || value }
    let clientView = await sync(client, small())
    hostView = await sync(host, hostView)
    const samples = { hostIdle: [], clientIdle: [], clientEdit: [], hostReceive: [], hostEdit: [], clientReceive: [] }
    const bytes = { clientIdle: [], clientEdit: [], clientReceive: [] }
    for (let round = 0; round < ROUNDS; round++) {
      // Clone outside the timer: IPC hands the main process a fresh copy each time.
      const hostCopy = structuredClone(hostView), clientCopy = structuredClone(clientView)
      samples.hostIdle.push((await timed(() => sync(host, hostCopy))).ms)
      const idle = await timed(() => sync(client, clientCopy))
      samples.clientIdle.push(idle.ms); bytes.clientIdle.push(idle.bytes)
      clientView = structuredClone(clientView)
      clientView.projects.find(project => project.id === 'project-bench').tasks[round % TASKS].document = documentOf(round % TASKS, round)
      const edit = await timed(() => sync(client, clientView))
      samples.clientEdit.push(edit.ms); bytes.clientEdit.push(edit.bytes); clientView = edit.result
      const hostEdit = structuredClone(hostView)
      const receive = await timed(() => sync(host, hostEdit))
      samples.hostReceive.push(receive.ms); hostView = receive.result
      hostView = structuredClone(hostView)
      hostView.projects.find(project => project.id === 'project-bench').tasks[(round + 1) % TASKS].document = documentOf((round + 1) % TASKS, round + 1, 'Máy chủ sửa')
      const hostChange = await timed(() => sync(host, hostView))
      samples.hostEdit.push(hostChange.ms); hostView = hostChange.result
      const clientCopyAfter = structuredClone(clientView)
      const download = await timed(() => sync(client, clientCopyAfter))
      samples.clientReceive.push(download.ms); bytes.clientReceive.push(download.bytes); clientView = download.result
    }
    const result = {
      date: new Date().toISOString(), node: process.version, platform: process.platform,
      tasks: TASKS, paragraphs: PARAGRAPHS, rounds: ROUNDS,
      workspaceBytes: Buffer.byteLength(JSON.stringify(hostView)),
      profileBytes: { host: (await stat(join(directory, 'host', 'lan-sync-v1.json'))).size, client: (await stat(join(directory, 'client', 'lan-sync-v1.json'))).size },
      medianMs: Object.fromEntries(Object.entries(samples).map(([key, values]) => [key, Math.round(median(values) * 10) / 10])),
      medianWireBytes: Object.fromEntries(Object.entries(bytes).map(([key, values]) => [key, median(values)])),
    }
    console.log(JSON.stringify(result, null, 2))
    if (args.out) await writeFile(args.out, `${JSON.stringify(result, null, 2)}\n`)
  } finally {
    for (const service of services) await service.stop()
    await rm(directory, { recursive: true, force: true })
  }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
