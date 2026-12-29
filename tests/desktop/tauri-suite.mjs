// The desktop tests of the Electron app, run against the Tauri app on Windows:
//   node tests/desktop/tauri-suite.mjs [name …]
import { spawnSync } from 'node:child_process'
import { tellCi } from '../support/ci-error.mjs'

// CI has no TeX on Windows.
const plain = ['ai', 'keyboard-shortcuts', 'spellcheck']
const withTex = ['pdf-restore', 'heading-numbering', 'dark-text-pdf', 'preview-layout', 'stored-pictures', 'chapter-compilation', 'smoke']
const names = process.argv.length > 2 ? process.argv.slice(2) : process.env.CI === 'true' ? plain : [...plain, ...withTex]
const failed = []
for (const name of names) {
  const started = performance.now()
  const file = name === 'smoke' ? 'tests/desktop/desktop-smoke.mjs' : `tests/desktop/${name}-desktop.mjs`
  const { status, stdout, stderr } = spawnSync(process.execPath, ['--import', './tests/support/tauri-shell.mjs', file], {
    encoding: 'utf8', timeout: 180_000, env: { ...process.env, VIETLATEX_TEST_PACKAGED_RENDERER: 'true', VIETLATEX_DISABLE_UPDATE_CHECK: 'true' },
  })
  console.log(`${status === 0 ? 'PASS' : 'FAIL'} ${name} (${Math.round((performance.now() - started) / 1000)} s)`)
  if (status !== 0) { failed.push(name); console.error((stdout + stderr).slice(-3000)) }
}
if (failed.length) {
  tellCi(new Error(`Not passed on the Tauri app: ${failed.join(', ')}`))
  process.exitCode = 1
}
