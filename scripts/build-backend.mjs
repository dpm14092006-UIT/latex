// Builds the two programs the app runs (rust/backend and rust/crates/store) into
// build/backend, with the licences of the crates inside them.
import { spawn } from 'node:child_process'
import { chmod, copyFile, mkdir, rm, writeFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { removeReplaced, replaceProgram } from './replace-program.mjs'
import { rustLicences } from './rust-licences.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const universal = process.argv.includes('--universal')
if (universal && process.platform !== 'darwin') throw new Error('Build universal cần macOS và lipo.')
const programs = ['vietlatex-backend', 'vietlatex-store']
const suffix = process.platform === 'win32' ? '.exe' : ''
const output = join(root, 'build', 'backend'), target = join(root, 'rust', 'target')
const cargo = process.env.CARGO_BINARY || 'cargo'
const run = (command, args) => new Promise((done, reject) => {
  const child = spawn(command, args, { cwd: join(root, 'rust'), env: { ...process.env, CARGO_TARGET_DIR: target }, stdio: ['ignore', 'inherit', 'inherit'], windowsHide: true })
  child.once('error', error => reject(error.code === 'ENOENT' ? new Error(`Không tìm thấy ${command}. Cài Rust từ https://rustup.rs, hoặc đặt CARGO_HOME, RUSTUP_HOME và PATH tới nơi đã cài.`) : error))
  child.once('close', (code, signal) => code === 0 ? done() : reject(new Error(`${command} thất bại (${code ?? signal}).`)))
})
const build = arch => run(cargo, ['build', '--release', '--locked', ...programs.flatMap(name => ['-p', name, '--bin', name]), ...(arch ? ['--target', arch] : [])])

await mkdir(output, { recursive: true })
await removeReplaced(output)
const targets = universal ? ['x86_64-apple-darwin', 'aarch64-apple-darwin'] : [undefined]
if (universal) await run(process.env.RUSTUP_BINARY || 'rustup', ['target', 'add', ...targets])
for (const arch of targets) await build(arch)
for (const name of programs) {
  const temporary = join(output, `.${name}.tmp`)
  try {
    if (universal) await run('/usr/bin/lipo', ['-create', ...targets.map(arch => join(target, arch, 'release', name)), '-output', temporary])
    else await copyFile(join(target, 'release', name + suffix), temporary)
    if (process.platform !== 'win32') await chmod(temporary, 0o755)
    if (process.platform === 'darwin') await run('/usr/bin/codesign', ['--force', '--sign', '-', temporary])
    await replaceProgram(temporary, join(output, name + suffix))
  } finally { await rm(temporary, { force: true }) }
}
await writeFile(join(output, 'third-party-rust.md'), await rustLicences(programs))
console.log(`Backend ready: ${relative(root, output)}`)
