// These tests cover the previous interface, which stays available from
// Cài đặt → Giao diện. tests/ui/sheet-ui.mjs covers the default one.
export async function useClassicUi(page) {
  await page.addInitScript(() => { try { localStorage.setItem('latex-ui', 'classic') } catch { /* no storage on about:blank */ } })
  // A browser page has not loaded anything yet.
  if (page.url() === 'about:blank') return
  // An Electron window has. Reloading before its first load ends would abort
  // it, and the application then reports that it cannot start.
  await page.locator('.tiptap, .sheet-home').first().waitFor({ timeout: 60_000 })
  await page.waitForLoadState('load')
  await page.reload()
}
