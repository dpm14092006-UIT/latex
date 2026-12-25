// Keeps every integration and desktop test in CI, and a release behind all of CI.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import test from 'node:test'

const root = new URL('../../', import.meta.url)
const read = path => readFileSync(new URL(path, root), 'utf8')
const quality = read('.github/workflows/quality.yml')
const release = read('.github/workflows/release.yml')
const scripts = JSON.parse(read('package.json')).scripts

// Load tests that need an otherwise idle machine; npm run check:full runs them.
const LOCAL_ONLY = new Set(['tests/integration/load-compile.mjs', 'tests/integration/stress-backend.mjs'])

test('CI runs every integration and desktop test', () => {
  const commands = [...quality.matchAll(/^\s*(?:- )?run: (.+)$/gmu)].map(match => match[1])
    .map(command => scripts[/^npm run ([\w:-]+)/u.exec(command)?.[1]] ?? command).join('\n')
  const files = ['tests/integration/', 'tests/desktop/'].flatMap(folder => readdirSync(new URL(folder, root)).filter(name => name.endsWith('.mjs')).map(name => folder + name))
  assert.ok(files.length > 15, 'the test folders must be found')
  assert.deepEqual(files.filter(file => !LOCAL_ONLY.has(file) && !commands.includes(file)), [])
})

test('a release is published only after every CI job passed on its tag', () => {
  assert.match(release, /^ {2}quality:\n {4}uses: \.\/\.github\/workflows\/quality\.yml\n {4}with:\n {6}ref: \$\{\{ github\.event\.inputs\.tag \|\| github\.ref_name \}\}$/mu)
  const publish = release.slice(release.indexOf('\n  publish:'))
  assert.match(publish, /needs: \[quality, mac, windows\]/u)
  assert.match(publish, /if: .*needs\.quality\.result == 'success' &&/u)
  const checkouts = quality.match(/uses: actions\/checkout@.*(?:\n.*){2}/gu)
  assert.ok(checkouts.every(step => step.includes('ref: ${{ inputs.ref }}')), 'every job must check the tag, not the default branch')
  assert.doesNotMatch(quality, /continue-on-error/u)
})
