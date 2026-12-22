// Keeps the directory layout working: UI may use services, never the reverse,
// and Tailwind still reads every component after files move.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { posix } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const root = new URL('../../', import.meta.url)
const importsOf = path => [...readFileSync(new URL(path, root), 'utf8')
  .matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*|\bnew URL\(\s*)['"](\.[^'"]+)['"]/gu)]
  .map(match => posix.join(posix.dirname(path), match[1]))

test('services and workers never import components, hooks or editor code', () => {
  const violations = []
  let checked = 0
  for (const layer of ['src/services/', 'src/workers/']) {
    for (const name of readdirSync(fileURLToPath(new URL(layer, root)), { recursive: true })) {
      if (!name.endsWith('.js')) continue
      const path = layer + name.replaceAll('\\', '/')
      checked += 1
      for (const target of importsOf(path)) if (/^src\/(?:components|hooks|editor)\//u.test(target)) violations.push(`${path} -> ${target}`)
    }
  }
  assert.ok(checked > 50, 'the service tree must be found')
  assert.deepEqual(violations, [])
})

test('Tailwind scans all of src', () => {
  const path = 'src/styles/styles.css'
  const sources = [...readFileSync(new URL(path, root), 'utf8').matchAll(/^@source "([^"]+)";/gmu)]
    .map(match => posix.join(posix.dirname(path), match[1]))
  assert.ok(sources.includes('src/'), `@source covers only ${sources.join(', ')}`)
})
