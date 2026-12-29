// The Tauri and the Electron app use one data folder in turns, on Windows.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron as electron } from 'playwright'
import { tellCi } from '../support/ci-error.mjs'
import { launchTauri } from '../support/tauri-app.mjs'

const profile = await mkdtemp(join(tmpdir(), 'vietlatex-both-'))
const openElectron = async () => {
  const env = { ...process.env, VIETLATEX_USER_DATA: profile, VIETLATEX_DISABLE_UPDATE_CHECK: 'true', VIETLATEX_TEST_PACKAGED_RENDERER: 'true', VIETLATEX_TEST_HIDE_WINDOW: 'true' }
  delete env.ELECTRON_RUN_AS_NODE
  const app = await electron.launch({ args: ['.'], env })
  return { page: await app.firstWindow(), close: () => app.close(), kill: () => app.process().kill() }
}
const openTauri = async () => {
  const { page, child, exited, output } = await launchTauri(profile)
  return {
    page, kill: () => child.kill(),
    // Reaches only a window that is shown.
    close: async () => { execFileSync('taskkill', ['/PID', String(child.pid)]); assert.equal(await exited, 0, output()) },
  }
}
const visit = async (open, before, add) => {
  const app = await open()
  try {
    const editor = app.page.locator('.tiptap')
    await editor.waitFor()
    if (before) await editor.filter({ hasText: before }).waitFor()
    await editor.press('Control+End')
    await app.page.keyboard.type(add)
    const choice = await app.page.evaluate(() => {
      const kept = localStorage.getItem('latex-smoke')
      localStorage.setItem('latex-smoke', 'Lựa chọn cũ')
      return kept
    })
    await app.page.evaluate(() => window.desktopAPI.backupWorkspace())
    const backups = await app.page.evaluate(() => window.desktopAPI.listBackups())
    await app.close()
    return { choice, backups: backups.map(({ id }) => id) }
  } catch (error) {
    app.kill()
    throw error
  }
}
try {
  const first = await visit(openElectron, '', 'Từ Electron ế.')
  const second = await visit(openTauri, 'Từ Electron ế.', ' Từ Tauri ộ.')
  const third = await visit(openElectron, 'Từ Electron ế. Từ Tauri ộ.', ' Về lại.')
  await visit(openTauri, 'Từ Electron ế. Từ Tauri ộ. Về lại.', '')
  assert.equal(first.choice, null)
  assert.equal(second.choice, 'Lựa chọn cũ', 'choices in the storage of Electron are taken over')
  assert.ok(third.backups.length >= 2 && first.backups.every(id => third.backups.includes(id)), 'both see the same history')
  console.log('Tauri and Electron share one data folder: documents, history and choices pass both ways.')
} catch (error) {
  tellCi(error)
  throw error
} finally {
  await rm(profile, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 })
}
