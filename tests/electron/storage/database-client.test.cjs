const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const { PassThrough } = require('node:stream')
const { setImmediate: turn } = require('node:timers/promises')
const test = require('node:test')
const { createDatabaseClient } = require('../../../electron/storage/database-client.cjs')
const { createWorkspaceDatabase } = require('../../../electron/storage/workspace-database.cjs')

async function store(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const child = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), kill: t.mock.fn(),
  })
  const client = createDatabaseClient({ spawnProcess: () => child })
  const reply = () => {
    const json = Buffer.from('{"ok":{}}'), lengths = Buffer.alloc(8)
    lengths.writeUInt32LE(json.length, 4)
    child.stdout.write(Buffer.concat([lengths, json]))
  }
  const opened = client.open()
  reply()
  await opened
  return { client, child, reply }
}

test('a store that ignores close and EOF cannot hang shutdown', async t => {
  const { child, client } = await store(t)
  const closed = assert.rejects(client.close(), /quá thời gian/)
  await turn()
  t.mock.timers.tick(60_000)
  await turn()
  assert.equal(child.stdin.writableEnded, true)
  t.mock.timers.tick(5000)
  await closed
  assert.equal(child.kill.mock.callCount(), 1)
})

test('the timeout excludes queued writes and gives a slow legacy export time to finish', async t => {
  const { child, client, reply } = await store(t)
  const write = Promise.withResolvers()
  const database = createWorkspaceDatabase({
    client: { ...client, request: ({ action }) => action === 'save' ? write.promise : { value: { empty: true } } },
    files: { whenIdle() {} }, journal: { whenIdle() {} },
  })
  await database.load()
  const saved = database.save('{}', true)
  const closed = database.close()
  await turn()
  t.mock.timers.tick(90_000)
  assert.equal(child.stdin.writableEnded, false)
  write.resolve({ value: {} })
  assert.equal((await saved).saved, true)
  await turn()
  t.mock.timers.tick(30_000)
  reply()
  await turn()
  assert.equal(child.stdin.writableEnded, true)
  child.emit('close', 0)
  await closed
  t.mock.timers.tick(90_000)
  assert.equal(child.kill.mock.callCount(), 0)
})
