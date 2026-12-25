// Builds the program that keeps the workspace (rust/crates/store) next to the
// Go backend. Without Rust the app still runs and saves as JSON files, so only
// an installer build (--required) fails.
import { spawn } from 'node:child_process'
import { chmod, copyFile, mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { replaceProgram } from './replace-program.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const required = process.argv.includes('--required'), universal = process.argv.includes('--universal')
if (universal && process.platform !== 'darwin') throw new Error('Build universal cần macOS và lipo.')
const name = process.platform === 'win32' ? 'vietlatex-store.exe' : 'vietlatex-store'
const output = join(root, 'build', 'backend', name), temporary = `${output}.tmp`
const target = join(root, 'rust', 'target')
const run = (command, args) => new Promise((done, reject) => {
  const child = spawn(command, args, { cwd: join(root, 'rust'), env: { ...process.env, CARGO_TARGET_DIR: target }, stdio: 'inherit', windowsHide: true })
  child.once('error', reject)
  child.once('exit', (code, signal) => code === 0 ? done() : reject(new Error(`${command} thất bại (${code ?? signal}).`)))
})
const cargo = process.env.CARGO_BINARY || 'cargo'
const build = arch => run(cargo, ['build', '--release', '--locked', '-p', 'vietlatex-store', '--bin', 'vietlatex-store', ...(arch ? ['--target', arch] : [])])

try {
  await mkdir(join(root, 'build', 'backend'), { recursive: true })
  if (universal) {
    const targets = ['x86_64-apple-darwin', 'aarch64-apple-darwin']
    await run(process.env.RUSTUP_BINARY || 'rustup', ['target', 'add', ...targets])
    for (const arch of targets) await build(arch)
    await run('/usr/bin/lipo', ['-create', ...targets.map(arch => join(target, arch, 'release', name)), '-output', temporary])
  } else {
    await build()
    await copyFile(join(target, 'release', name), temporary)
  }
  if (process.platform !== 'win32') await chmod(temporary, 0o755)
  if (process.platform === 'darwin') await run('/usr/bin/codesign', ['--force', '--sign', '-', temporary])
  await replaceProgram(temporary, output)
  console.log('Store ready: build/backend')
} catch (error) {
  await rm(temporary, { force: true })
  if (required) throw error
  console.warn(`Không build được kho dữ liệu, app sẽ lưu bằng tệp JSON: ${error.message}`)
}
