// `npm audit` for CI: any advisory fails, except build-only ones listed here
// with the reason they cannot reach users and cannot be upgraded yet.
import { spawnSync } from 'node:child_process'

const accepted = new Map([
  // electron-builder 26: forcing minimatch 11 breaks dir-compare, which needs the 3.x API.
  ['GHSA-g3hv-75wg-m249', 'minimatch through electron-builder, packaging only'],
  ['GHSA-c859-jr93-m5j4', 'minimatch through electron-builder, packaging only'],
  // electron-builder 26.18 pins plist 3; the fix is in plist 5, an ES module it
  // has not moved to. It parses the macOS property lists of our own build.
  ['GHSA-rwwr-mcmf-whxp', 'plist through electron-builder, packaging only'],
])
const npm = process.env.npm_execpath
if (!npm) throw new Error('Chạy bằng npm run audit:ci.')
const { stdout, stderr } = spawnSync(process.execPath, [npm, 'audit', '--json'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
const report = JSON.parse(stdout)
if (!report.vulnerabilities) throw new Error(`npm audit không trả kết quả: ${report.message || stderr}`)
const advisories = new Map()
for (const item of Object.values(report.vulnerabilities)) for (const via of item.via) {
  if (typeof via === 'object') advisories.set(via.url.split('/').pop(), via)
}
let failed = false
for (const [id, { name, severity, title }] of advisories) {
  const reason = accepted.get(id)
  console.log(`${reason ? 'BỎ QUA' : 'LỖI'} ${id} ${severity} ${name}: ${title}${reason ? ` (${reason})` : ''}`)
  failed ||= !reason
}
for (const id of accepted.keys()) if (!advisories.has(id)) console.log(`${id} không còn xuất hiện; hãy xóa khỏi danh sách bỏ qua.`)
if (failed) process.exitCode = 1
