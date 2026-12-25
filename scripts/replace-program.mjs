import { readdir, rename, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'

const REPLACED = '.replaced-'

// Windows refuses to replace a program that is running (npm run dev), but lets it
// be renamed. The old copy keeps serving and is deleted by a later build.
export async function replaceProgram(from, to) {
  try { await rename(from, to) } catch (error) {
    if (process.platform !== 'win32' || !['EPERM', 'EACCES', 'EBUSY'].includes(error.code)) throw error
    await rename(to, join(dirname(to), `${REPLACED}${Date.now()}.exe`))
    await rename(from, to)
  }
}

export async function removeReplaced(directory) {
  for (const name of await readdir(directory)) if (name.startsWith(REPLACED)) await rm(join(directory, name), { force: true }).catch(() => {})
}
