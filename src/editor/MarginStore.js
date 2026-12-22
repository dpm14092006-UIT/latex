// Findings shown beside paragraphs. Kept outside React state so a rescan only
// re-renders the margin and the suggestion count, not the whole workspace.
export function createMarginStore() {
  let state = { spelling: [], openSpelling: null }
  const listeners = new Set()
  return {
    get: () => state,
    set(patch) { state = { ...state, ...patch }; for (const listener of listeners) listener() },
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener) },
  }
}
