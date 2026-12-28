// Builds the two programs the app runs (rust/backend and rust/crates/store) into
// build/backend, with the licences of the crates inside them.
import { spawn } from 'node:child_process'
import { chmod, copyFile, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { removeReplaced, replaceProgram } from './replace-program.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const universal = process.argv.includes('--universal')
if (universal && process.platform !== 'darwin') throw new Error('Build universal cần macOS và lipo.')
const programs = ['vietlatex-backend', 'vietlatex-store']
const suffix = process.platform === 'win32' ? '.exe' : ''
const output = join(root, 'build', 'backend'), target = join(root, 'rust', 'target')
const cargo = process.env.CARGO_BINARY || 'cargo'
const run = (command, args, capture = false) => new Promise((done, reject) => {
  const child = spawn(command, args, { cwd: join(root, 'rust'), env: { ...process.env, CARGO_TARGET_DIR: target }, stdio: ['ignore', capture ? 'pipe' : 'inherit', 'inherit'], windowsHide: true })
  const chunks = []
  child.stdout?.on('data', chunk => chunks.push(chunk))
  child.once('error', error => reject(error.code === 'ENOENT' ? new Error(`Không tìm thấy ${command}. Cài Rust từ https://rustup.rs, hoặc đặt CARGO_HOME, RUSTUP_HOME và PATH tới nơi đã cài.`) : error))
  child.once('close', (code, signal) => code === 0 ? done(Buffer.concat(chunks).toString('utf8')) : reject(new Error(`${command} thất bại (${code ?? signal}).`)))
})
const build = arch => run(cargo, ['build', '--release', '--locked', ...programs.flatMap(name => ['-p', name, '--bin', name]), ...(arch ? ['--target', arch] : [])])

async function licences() {
  const { packages, resolve } = JSON.parse(await run(cargo, ['metadata', '--format-version=1', '--locked'], true))
  const nodes = new Map(resolve.nodes.map(node => [node.id, node]))
  const used = new Set(), queue = packages.filter(entry => programs.includes(entry.name)).map(entry => entry.id)
  while (queue.length) {
    const id = queue.pop()
    if (used.has(id)) continue
    used.add(id)
    for (const { pkg, dep_kinds: kinds } of nodes.get(id).deps) if (kinds.some(({ kind }) => kind === null)) queue.push(pkg)
  }
  const sections = []
  for (const entry of packages.filter(entry => entry.source && used.has(entry.id)).sort((a, b) => a.name.localeCompare(b.name))) {
    const folder = dirname(entry.manifest_path)
    const files = (await readdir(folder)).filter(name => /^(licen[cs]e|copying|notice|copyright)/i.test(name)).sort()
    const texts = await Promise.all(files.map(name => readFile(join(folder, name), 'utf8').catch(() => '')))
    sections.push(`## ${entry.name} ${entry.version}\n\n${entry.license ?? ''}\n\n${texts.map(text => text.trim()).filter(Boolean).join('\n\n')}`)
  }
  return `# Rust libraries\n\n${sections.join('\n\n')}\n`
}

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
await writeFile(join(output, 'third-party-rust.md'), await licences())
console.log(`Backend ready: ${relative(root, output)}`)
