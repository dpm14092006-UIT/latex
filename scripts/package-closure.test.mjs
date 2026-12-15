// The Electron main process imports a few renderer services at run time. They
// ship as plain files without node_modules, so every module they reach must be
// covered by build.files and must not need an npm package.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, posix } from 'node:path'
import test from 'node:test'
import { isBuiltin } from 'node:module'
import { fileURLToPath } from 'node:url'

const root = new URL('../', import.meta.url)
const read = path => readFileSync(new URL(path, root), 'utf8')
const { build } = JSON.parse(read('package.json'))
const shipped = path => build.files.some(pattern => pattern === path
  || pattern.endsWith('/**/*') && path.startsWith(pattern.slice(0, -4))
  || pattern.endsWith('/*.js') && path.endsWith('.js') && posix.dirname(path) === dirname(pattern))

test('services loaded by the desktop process are packaged with their whole import graph', () => {
  const services = new Set(readdirSync(fileURLToPath(new URL('src/services/', root))).filter(name => name.endsWith('.js')).map(name => name.slice(0, -3)))
  const entries = new Set()
  for (const name of readdirSync(fileURLToPath(new URL('electron/', root)))) {
    if (!name.endsWith('.cjs') || name.endsWith('.test.cjs')) continue
    const code = read(`electron/${name}`)
    for (const match of code.matchAll(/src\/services\/(\w+)\.js/gu)) entries.add(match[1])
    for (const list of code.matchAll(/\[([^\]]*)\]\.map\(module => import\(/gu)) for (const match of list[1].matchAll(/'(\w+)'/gu)) entries.add(match[1])
  }
  assert.ok(entries.has('WorkspaceData') && entries.has('ProjectSyncData'), 'the runtime imports must be recognized')
  const seen = new Set()
  const visit = (path, from) => {
    if (seen.has(path)) return
    seen.add(path)
    assert.ok(shipped(path), `${path} (imported by ${from}) is missing from build.files`)
    for (const match of read(path).matchAll(/(?:^import\s+|^(?:import|export)\s[^'"]*?\sfrom\s+|\bimport\()['"]([^'"]+)['"]/gmu)) {
      if (match[1].startsWith('.')) visit(posix.join(posix.dirname(path), match[1]), path)
      else assert.ok(isBuiltin(match[1]), `${path} needs ${match[1]}, which is not in the desktop package`)
    }
  }
  for (const name of entries) if (services.has(name)) visit(`src/services/${name}.js`, 'electron')
})
