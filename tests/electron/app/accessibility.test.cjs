const test = require('node:test')
const assert = require('node:assert/strict')
const { mkdtempSync, rmSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { detectScreenReader, readAccessibilityEnabled, writeAccessibilityEnabled } = require('../../../electron/app/accessibility.cjs')

test('accessibility is off by default and the choice survives a restart', t => {
  const directory = mkdtempSync(join(tmpdir(), 'vietlatex-a11y-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  assert.equal(readAccessibilityEnabled(directory), false)
  writeAccessibilityEnabled(directory, true)
  assert.equal(readAccessibilityEnabled(directory), true)
  writeAccessibilityEnabled(directory, false)
  assert.equal(readAccessibilityEnabled(directory), false)
})

test('a damaged settings file never blocks startup', t => {
  const directory = mkdtempSync(join(tmpdir(), 'vietlatex-a11y-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  t.mock.method(console, 'error', () => {})
  writeFileSync(join(directory, 'accessibility.json'), '{broken')
  assert.equal(readAccessibilityEnabled(directory), false)
})

test('Windows screen readers are recognised; writing assistants are not', async () => {
  const detect = names => detectScreenReader({ platform: 'win32', run: async () => names.map(name => `"${name}","10","Console","1","9 K"`).join('\r\n') })
  assert.equal(await detect(['Grammarly.Desktop.exe', 'Superhuman.WebUI.exe', 'explorer.exe']), false)
  for (const name of ['Narrator.exe', 'nvda.exe', 'jfw.exe']) assert.equal(await detect(['explorer.exe', name]), true)
})

test('VoiceOver is recognised and failures count as no screen reader', async t => {
  const errors = t.mock.method(console, 'error', () => {})
  assert.equal(await detectScreenReader({ platform: 'darwin', run: async () => '123\n' }), true)
  assert.equal(await detectScreenReader({ platform: 'darwin', run: async () => { throw Object.assign(new Error('none'), { code: 1 }) } }), false)
  assert.equal(errors.mock.callCount(), 0)
  assert.equal(await detectScreenReader({ platform: 'win32', run: async () => { throw new Error('blocked') } }), false)
  assert.equal(errors.mock.callCount(), 1)
})
