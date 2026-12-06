const { delimiter, dirname, join } = require('node:path').win32

// MiKTeX and TinyTeX install per user and are not always on the PATH of
// processes started from the Start menu right after installation. As on macOS,
// an explicit XELATEX_PATH puts its directory first so companions resolve.
function backendEnvironment({ env = process.env } = {}) {
  const first = env.XELATEX_PATH ? [dirname(env.XELATEX_PATH)] : []
  const extra = []
  if (env.LOCALAPPDATA) extra.push(join(env.LOCALAPPDATA, 'Programs', 'MiKTeX', 'miktex', 'bin', 'x64'))
  if (env.ProgramFiles) extra.push(join(env.ProgramFiles, 'MiKTeX', 'miktex', 'bin', 'x64'))
  if (env.APPDATA) extra.push(join(env.APPDATA, 'TinyTeX', 'bin', 'windows'))
  const key = Object.keys(env).find(name => name.toUpperCase() === 'PATH') || 'Path'
  const paths = [...first, ...(env[key] || '').split(delimiter).filter(Boolean), ...extra]
  const seen = new Set()
  return { ...env, [key]: paths.filter(path => {
    const canonical = path.replaceAll('/', '\\').replace(/\\+$/, '').toLowerCase()
    if (seen.has(canonical)) return false
    seen.add(canonical)
    return true
  }).join(delimiter) }
}

module.exports = { backendEnvironment }
