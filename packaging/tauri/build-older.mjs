// Builds the Tauri app as an older version, which the tests of the updater then
// let update itself. On macOS that is a debug build: only it takes a script.
import { execFileSync } from 'node:child_process'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { applyVersion } from '../../scripts/bump-version.mjs'
import { OLDER } from './older.mjs'

const root = fileURLToPath(new URL('../..', import.meta.url)), file = join(root, 'package.json')
const before = await readFile(file, 'utf8')
try {
  await writeFile(file, applyVersion(before, null, OLDER).pkgText)
  if (process.platform === 'win32') execFileSync(process.execPath, [join(root, 'packaging/tauri/build-tauri.mjs')], { cwd: root, stdio: 'inherit' })
  else execFileSync('cargo', ['build', '--locked', '-p', 'vietlatex-app'], { cwd: join(root, 'rust'), stdio: 'inherit' })
} finally { await writeFile(file, before) }
