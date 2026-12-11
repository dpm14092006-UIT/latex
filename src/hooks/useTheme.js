import { useCallback, useLayoutEffect, useState } from 'react'

// Light or dark appearance, applied to <html data-theme> and remembered locally.
// Before the default was settled every install starts dark once.
export function useTheme(store, workspaceTheme) {
  const [theme, setTheme] = useState(() => {
    if (store.readText('latex-theme-default-migrated', '') !== '1') return 'dark'
    return store.readText('latex-theme', workspaceTheme ?? 'dark') === 'light' ? 'light' : 'dark'
  })
  const toggleTheme = useCallback(() => setTheme(value => value === 'dark' ? 'light' : 'dark'), [])
  useLayoutEffect(() => {
    document.documentElement.dataset.theme = theme
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'dark' ? '#000000' : '#f3f4f9')
    store.writeText('latex-theme', theme)
    store.writeText('latex-theme-default-migrated', '1')
  }, [theme, store])
  return { theme, setTheme, toggleTheme }
}
