/** What the desktop app has saved, as the page reads it at start. */
export const savedWorkspace = page => page.evaluate(async () => {
  const { json, ...rest } = await globalThis.desktopAPI.loadWorkspace()
  return json ? { ...JSON.parse(new TextDecoder().decode(json)), ...rest } : rest
})
