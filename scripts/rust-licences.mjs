// The licences of the crates inside the Rust programs, for the installers.
import { execFile } from 'node:child_process'
import { readdir, readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

export async function rustLicences(programs) {
  const { stdout } = await promisify(execFile)(process.env.CARGO_BINARY || 'cargo', ['metadata', '--format-version=1', '--locked'], {
    cwd: fileURLToPath(new URL('../rust', import.meta.url)), maxBuffer: 256 * 1024 * 1024, windowsHide: true,
  })
  const { packages, resolve } = JSON.parse(stdout)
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
