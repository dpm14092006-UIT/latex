import { useSyncExternalStore } from 'react'

export const useSpellingCount = margin => useSyncExternalStore(margin.subscribe, margin.get).spelling.length
