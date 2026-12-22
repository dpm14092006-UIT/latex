import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const projectRoot = resolve(fileURLToPath(new URL('..', import.meta.url)))
const sourceExtensions = new Set(['.js', '.jsx', '.mjs', '.cjs', '.ts', '.tsx'])
const budgets = {
  'src/main.jsx': { maxBytes: 95_000, maxLines: 1_450 },
  'src/services/latex/DocumentSerializer.js': { maxBytes: 30_000, maxLines: 540 },
  'src/services/citations/Bibliography.js': { maxBytes: 1_000, maxLines: 30 },
  'src/components/pdf/PdfPreviewPane.jsx': { maxBytes: 10_000, maxLines: 160 },
  'src/components/editor/EditorPane.jsx': { maxBytes: 33_000, maxLines: 420 },
}

function walk(directory, files = []) {
  for (const name of readdirSync(directory)) {
    if (name.startsWith('.')) continue
    const path = join(directory, name)
    const info = statSync(path)
    if (info.isDirectory()) walk(path, files)
    else if (sourceExtensions.has(name.slice(name.lastIndexOf('.')))) files.push(path)
  }
  return files
}

const countLines = content => content.split(/\r?\n/u).length - (content.endsWith('\n') || content.endsWith('\r') ? 1 : 0)

function genericThreshold(path, lines) {
  if (path.startsWith('src/components/') && path.endsWith('.jsx') && lines > 400) return 'React component exceeds 400 lines'
  if (path.startsWith('src/hooks/') && lines > 250) return 'Hook exceeds 250 lines'
  if (path.startsWith('src/services/') && lines > 500) return 'Service module exceeds 500 lines'
  if (path.startsWith('src/editor/') && lines > 500) return 'Editor module exceeds 500 lines'
  return ''
}

export function checkArchitectureBudget(root = projectRoot, write = console.log) {
  const source = join(root, 'src')
  const files = walk(source).map(path => {
    const content = readFileSync(path, 'utf8')
    return {
      path: relative(root, path).replaceAll('\\', '/'),
      bytes: Buffer.byteLength(content),
      lines: countLines(content),
    }
  })
  const byPath = new Map(files.map(file => [file.path, file]))
  const top = [...files].sort((a, b) => b.bytes - a.bytes).slice(0, 12)
  const violations = []
  const criticalResults = Object.entries(budgets).map(([path, budget]) => {
    const file = byPath.get(path)
    if (!file) {
      const missing = { path, missing: true, budget }
      violations.push(missing)
      return missing
    }
    const failed = file.bytes > budget.maxBytes || file.lines > budget.maxLines
    if (failed) violations.push({ ...file, budget })
    return { ...file, budget, failed }
  })
  const warnings = files.filter(file => genericThreshold(file.path, file.lines))

  write('Top source files by size')
  write('File'.padEnd(42) + 'Bytes'.padStart(10) + 'Lines'.padStart(9))
  for (const file of top) write(file.path.padEnd(42) + String(file.bytes).padStart(10) + String(file.lines).padStart(9))
  write('Critical file budgets')
  for (const result of criticalResults) {
    if (result.missing) write('FAIL ' + result.path + ' is missing from the tracked critical-file manifest')
    else write((result.failed ? 'FAIL ' : 'PASS ') + result.path + ' ' + result.bytes + '/' + result.budget.maxBytes + ' bytes, ' + result.lines + '/' + result.budget.maxLines + ' lines')
  }
  if (warnings.length) {
    write('General size warnings (informational)')
    for (const file of warnings.sort((a, b) => b.lines - a.lines)) write('WARN ' + file.path + ' ' + file.lines + ' lines · ' + genericThreshold(file.path, file.lines))
  }
  return { ok: violations.length === 0, files, top, criticalResults, violations, warnings }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = checkArchitectureBudget()
  if (!result.ok) process.exitCode = 1
}
