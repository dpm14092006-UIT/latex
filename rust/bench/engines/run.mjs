// Compares embedded databases on the app's own storage work. Synthetic data.
//   node rust/bench/engines/run.mjs [--build] [--rounds=3] > result.json
// Engines take turns in every round, so a busy moment does not hit only one.
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs'
import { cpus, freemem, tmpdir, totalmem } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url)), bin = join(here, 'target', 'bin'), suffix = process.platform === 'win32' ? '.exe' : ''
const option = (name, fallback) => Number(process.argv.find(item => item.startsWith(`--${name}=`))?.split('=')[1] ?? fallback)
const engines = ['sqlite', 'redb', 'fjall', 'lmdb', 'turso'], rounds = option('rounds', 3)
if (process.argv.includes('--build')) {
  mkdirSync(bin, { recursive: true })
  // One at a time with one job: five builds together use up a 16 GB computer.
  for (const engine of engines) {
    execFileSync('cargo', ['build', '-q', '-j', '1', '--release', '--locked', '--features', engine], { cwd: here, stdio: ['ignore', 'inherit', 'inherit'] })
    copyFileSync(join(here, 'target', 'release', `engine-bench${suffix}`), join(bin, engine + suffix))
  }
}
const size = path => readdirSync(path, { recursive: true, withFileTypes: true }).filter(item => item.isFile()).reduce((sum, item) => sum + statSync(join(item.parentPath, item.name)).size, 0)
const median = values => values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)]
const combine = runs => Array.isArray(runs[0]) ? runs[0].map((_, index) => median(runs.map(run => run[index]))) : median(runs)

const cases = engines.filter(engine => existsSync(join(bin, engine + suffix))).flatMap(engine => [1, 10].flatMap(scale => (engine === 'lmdb' ? [null] : engine === 'sqlite' ? [null, 1024, 256] : [null, 1024]).map(cache => ({ engine, scale, cache, runs: [] }))))
for (let round = 0; round < rounds; round += 1) for (const item of cases) {
  const folder = mkdtempSync(join(tmpdir(), 'vietlatex-engine-'))
  const env = { ...process.env, ...item.cache ? { ENGINE_CACHE_KIB: String(item.cache) } : {} }
  const call = action => execFileSync(join(bin, item.engine + suffix), [action, folder, String(item.scale)], { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  try {
    call('fill')
    const run = JSON.parse(call('session'))
    item.runs.push({ ...run, diskKiB: Math.round(size(folder) / 1024) })
  } catch (error) { item.error = String(error.stderr || error.message).trim().split('\n').slice(0, 3).join(' ') } finally { rmSync(folder, { recursive: true, force: true, maxRetries: 5 }) }
}
console.log(JSON.stringify({
  computer: { cpu: cpus()[0].model, platform: process.platform, memoryGB: +(totalmem() / 2 ** 30).toFixed(1), freeAtEndGB: +(freemem() / 2 ** 30).toFixed(1) }, rounds,
  programKiB: Object.fromEntries(engines.filter(engine => existsSync(join(bin, engine + suffix))).map(engine => [engine, Math.round(statSync(join(bin, engine + suffix)).size / 1024)])),
  results: cases.map(({ engine, scale, cache, runs, error }) => ({ engine, scale, cacheKiB: cache, ...error ? { error } : {}, ...runs.length ? Object.fromEntries(Object.keys(runs[0]).map(key => [key, combine(runs.map(run => run[key]))])) : {} })),
}, null, 1))
