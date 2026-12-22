const test = require('node:test')
const assert = require('node:assert/strict')
const { delimiter, join } = require('node:path').win32
const { backendEnvironment } = require('../../../electron/platform/win/environment.cjs')

test('Windows environment keeps PATH and appends MiKTeX once', () => {
  const local = join('C:', 'Users', 'u', 'AppData', 'Local')
  const miktex = join(local, 'Programs', 'MiKTeX', 'miktex', 'bin', 'x64')
  const system = join('C:', 'Windows')
  const env = backendEnvironment({ env: { Path: [system, miktex].join(delimiter), LOCALAPPDATA: local, OTHER: '1' } })
  assert.equal(env.OTHER, '1')
  assert.deepEqual(env.Path.split(delimiter), [system, miktex])
  assert.equal(env.PATH, undefined, 'does not add a second PATH key')
})

test('Windows PATH deduplication respects case and slash variants', () => {
  const value = backendEnvironment({ env: { PATH: 'C:/Windows;C:/Users/u/AppData/Local/Programs/MiKTeX/miktex/bin/x64/', LOCALAPPDATA: 'c:\\users\\u\\appdata\\local' } })
  assert.deepEqual(value.PATH.split(';'), ['C:/Windows', 'C:/Users/u/AppData/Local/Programs/MiKTeX/miktex/bin/x64/'])
})

test('Windows environment puts XELATEX_PATH first and appends TinyTeX', () => {
  const xelatex = join('D:', 'tex', 'bin', 'xelatex.exe')
  const appData = join('C:', 'Users', 'u', 'AppData', 'Roaming')
  const env = backendEnvironment({ env: { Path: join('C:', 'Windows'), XELATEX_PATH: xelatex, APPDATA: appData } })
  assert.deepEqual(env.Path.split(delimiter), [join('D:', 'tex', 'bin'), join('C:', 'Windows'), join(appData, 'TinyTeX', 'bin', 'windows')])
})
