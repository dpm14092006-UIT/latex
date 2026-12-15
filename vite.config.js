import { defineConfig } from 'vite'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { cpSync, mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { prepareSpellcheckAssets } from './scripts/prepare-spellcheck-assets.mjs'
import { rendererEntryBudget } from './scripts/renderer-entry-budget.mjs'

const mathliveAssets = {
  name: 'mathlive-local-assets',
  buildStart() {
    mkdirSync(resolve('public/mathlive'), { recursive: true })
    cpSync(resolve('node_modules/mathlive/fonts'), resolve('public/mathlive/fonts'), { recursive: true })
  },
}

const isDesktopBuild = process.env.BUILD_DESKTOP_APP === 'true'
// Chromium supports WOFF2. Remove only KaTeX fallback URLs that follow a
// WOFF2 source, before Vite emits one copy of each font in all three formats.
const katexFonts = {
  name: 'katex-woff2',
  apply: 'build',
  enforce: 'pre',
  transform(css, id) {
    if (!id.endsWith('/katex/dist/katex.min.css')) return
    return css.replace(/(format\("woff2"\)),url\(fonts\/KaTeX_[\w-]+\.woff\) format\("woff"\),url\(fonts\/KaTeX_[\w-]+\.ttf\) format\("truetype"\)/g, '$1')
  },
}
const desktopContentSecurityPolicy = {
  name: 'desktop-content-security-policy',
  transformIndexHtml(html) {
    if (!isDesktopBuild) return html
    const policy = "default-src 'self'; base-uri 'self'; object-src 'none'; form-action 'none'; frame-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data: blob:; connect-src 'self' blob:; worker-src 'self' blob:"
    return html.replace('<head>', `<head>\n    <meta http-equiv="Content-Security-Policy" content="${policy}" />`)
  },
}

export default defineConfig({
  base: './',
  plugins: [{ name: 'spellcheck-local-assets', buildStart() { prepareSpellcheckAssets() } }, mathliveAssets, katexFonts, tailwindcss(), react(), desktopContentSecurityPolicy, rendererEntryBudget],
  server: {
    watch: {
      ignored: [
        '**/release-desktop/**',
        '**/user-data/**',
        '**/artifacts/**',
        '**/build/**',
        '**/sandbox/**',
      ],
    },
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:4317',
        headers: process.env.VIETLATEX_API_TOKEN ? { 'X-Vietlatex-Token': process.env.VIETLATEX_API_TOKEN } : {},
      },
    },
  },
  preview: {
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
