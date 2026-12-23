// Runs before the first paint, so a window in the light theme never opens black.
// Same rule as useTheme.js; a file of its own because the desktop CSP bars inline scripts.
try {
  if (localStorage.getItem('latex-theme-default-migrated') === '1' && localStorage.getItem('latex-theme') === 'light') document.documentElement.dataset.theme = 'light'
} catch { /* the dark default stays */ }
