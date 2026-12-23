import { test } from 'node:test'
import { register } from 'node:module'

// This test file runs in its own process. Reject dependencies accidentally
// pulled in through shared renderer code, even if installed in a dev checkout.
test('the service shipped to the main process loads without a packaged node_modules tree', async () => {
  register('data:text/javascript,' + encodeURIComponent(`
    export async function resolve(id, context, nextResolve) {
      const result = await nextResolve(id, context)
      if (result.url.includes('/node_modules/')) throw Error('Unbundled desktop dependency: ' + id)
      return result
    }
  `))
  await import('../../src/services/spellcheck/SpellcheckSettings.js')
})
