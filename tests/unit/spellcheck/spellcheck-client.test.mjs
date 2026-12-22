import assert from 'node:assert/strict'
import test from 'node:test'

class FakeWorker {
  static last = null
  constructor() { this.posted = []; FakeWorker.last = this }
  postMessage(message) { this.posted.push(message) }
  reply(data) { this.onmessage({ data }) }
  terminate() {}
}
globalThis.Worker = FakeWorker
globalThis.window = { location: { href: 'http://localhost/' } }
const { SpellcheckClient } = await import('../../../src/services/spellcheck/SpellcheckClient.js')

test('a rescan does not abort the suggestions of an open popup', async () => {
  const client = new SpellcheckClient()
  const suggestion = client.request('suggest', { word: 'teh' })
  const firstScan = client.request('scan', { segments: [] })
  const secondScan = client.request('scan', { segments: [] })
  await assert.rejects(firstScan, { name: 'AbortError' })
  const worker = FakeWorker.last
  assert.deepEqual(worker.posted.filter(message => message.type === 'cancel').map(message => message.lane), ['scan', 'scan'])
  const [suggestId, , scanId] = worker.posted.filter(message => message.type !== 'cancel').map(message => message.id)
  worker.reply({ id: suggestId, suggestions: ['the'] })
  worker.reply({ id: scanId, errors: [], truncated: false })
  assert.deepEqual((await suggestion).suggestions, ['the'])
  assert.deepEqual((await secondScan).errors, [])
  client.destroy()
})

test('a new suggestion replaces the previous one without stopping a scan', async () => {
  const client = new SpellcheckClient()
  const scan = client.request('scan', { segments: [] })
  const first = client.request('suggest', { word: 'teh' })
  const second = client.request('suggest', { word: 'colr' })
  await assert.rejects(first, { name: 'AbortError' })
  const worker = FakeWorker.last
  const [scanId, , suggestId] = worker.posted.filter(message => message.type !== 'cancel').map(message => message.id)
  worker.reply({ id: suggestId, suggestions: ['color'] })
  worker.reply({ id: scanId, errors: [], truncated: false })
  assert.deepEqual((await second).suggestions, ['color'])
  assert.deepEqual((await scan).errors, [])
  client.destroy()
})
