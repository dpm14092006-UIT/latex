import { useSyncExternalStore } from 'react'

export function useSuggestionCount(margin, openNotes) {
  return useSyncExternalStore(margin.subscribe, margin.get).spelling.length + openNotes
}
