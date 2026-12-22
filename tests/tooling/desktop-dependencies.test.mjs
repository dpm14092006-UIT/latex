import { test } from 'node:test'
import { register } from 'node:module'

// This test file runs in its own process. Reject dependencies accidentally
// pulled in through shared renderer code, even if installed in a dev checkout.
test('desktop data modules load without a packaged node_modules tree', async () => {
  register('data:text/javascript,' + encodeURIComponent(`
    export async function resolve(id, context, nextResolve) {
      const result = await nextResolve(id, context)
      if (result.url.includes('/node_modules/')) throw Error('Unbundled desktop dependency: ' + id)
      return result
    }
  `))
  for (const name of ['sync/LanSyncData', 'workspace/WorkspaceData', 'document/DocumentData', 'sync/ProjectSyncData', 'spellcheck/SpellcheckSettings']) {
    await import(`../../src/services/${name}.js`)
  }
})
