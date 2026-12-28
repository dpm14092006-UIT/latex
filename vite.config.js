import { defineConfig } from 'vite'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { prepareSpellcheckAssets } from './scripts/prepare-spellcheck-assets.mjs'
import { rendererEntryBudget } from './scripts/renderer-entry-budget.mjs'

const isDesktopBuild = process.env.BUILD_DESKTOP_APP === 'true'
// Chromium supports WOFF2. Drop the older formats that follow a WOFF2 source in
// the KaTeX and Fontsource stylesheets, so Vite emits one copy of each font.
const woff2Only = {
  name: 'woff2-only-fonts',
  apply: 'build',
  enforce: 'pre',
  transform(css, id) {
    if (!/node_modules\/(?:katex|@fontsource(?:-variable)?)\/.*\.css$/.test(id)) return
    return css.replace(/(format\((["'])woff2\2\)),\s*url\([^)]+\.woff\) format\((["'])woff\3\)(?:,\s*url\([^)]+\.ttf\) format\((["'])truetype\4\))?/g, '$1')
  },
}
const desktopContentSecurityPolicy = {
  name: 'desktop-content-security-policy',
  transformIndexHtml(html) {
    if (!isDesktopBuild) return html
    const policy = "default-src 'self'; base-uri 'self'; object-src 'none'; form-action 'none'; frame-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data: blob:; connect-src 'self' blob: ipc: http://ipc.localhost; worker-src 'self' blob:"
    return html.replace('<head>', `<head>\n    <meta http-equiv="Content-Security-Policy" content="${policy}" />`)
  },
}

export default defineConfig({
  base: './',
  // UI tests that run side by side each prepare their own copy of the dependencies.
  cacheDir: process.env.VIETLATEX_VITE_CACHE || 'node_modules/.vite',
  plugins: [{ name: 'spellcheck-local-assets', buildStart() { prepareSpellcheckAssets() } }, woff2Only, tailwindcss(), react(), desktopContentSecurityPolicy, rendererEntryBudget],
  server: {
    watch: {
      ignored: [
        '**/release-desktop/**',
        '**/user-data/**',
        '**/artifacts/**',
        '**/build/**',
        '**/rust/**',
      ],
    },
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:4317',
        headers: process.env.VIETLATEX_API_TOKEN ? { 'X-Vietlatex-Token': process.env.VIETLATEX_API_TOKEN } : {},
      },
    },
  },
  build: {
    license: { fileName: 'third-party-licenses.md' },
    // MathLive is loaded only when the formula dialog opens; its 219 KB gzip bundle is intentionally kept lazy.
    chunkSizeWarningLimit: 850,
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: 'react', test: /node_modules[\\/](?:react|react-dom|scheduler)[\\/]/, priority: 30 },
            { name: 'katex', test: /node_modules[\\/]katex[\\/]/, priority: 25 },
            { name: 'tiptap', test: /node_modules[\\/]@tiptap[\\/]/, priority: 20 },
            { name: 'prosemirror', test: /node_modules[\\/]prosemirror-[^\\/]+[\\/]/, priority: 15 },
            { name: 'mathlive', test: /node_modules[\\/]mathlive[\\/]/, priority: 10, maxSize: 450_000 },
          ],
        },
      },
    },
  },
})
