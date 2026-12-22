import js from '@eslint/js'
import { defineConfig } from 'eslint/config'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'

export default defineConfig([
  { ignores: ['dist/**', 'release/**', 'release-desktop/**', 'references/**', 'node_modules/**', 'artifacts/**', 'public/**', 'tools/**'] },
  {
    files: ['**/*.{js,jsx,cjs,mjs}'],
    plugins: { js },
    extends: ['js/recommended'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
    rules: {
      'no-unused-vars': ['error', { argsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
    },
  },
  {
    files: ['src/**/*.{js,jsx}'],
    languageOptions: { globals: globals.browser },
    plugins: { 'react-hooks': reactHooks },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
    },
  },
  {
    files: ['{electron,packaging,scripts,tests}/**/*.{js,cjs,mjs}', 'vite.config.js'],
    languageOptions: { globals: globals.node },
  },
  {
    files: ['tests/desktop/desktop-smoke.mjs', 'tests/ui/monochrome-ui-smoke.mjs', 'tests/desktop/lan-sync-desktop.mjs', 'tests/desktop/quit-failure-desktop.mjs', 'tests/ui/spellcheck-ui.mjs', 'tests/desktop/spellcheck-desktop.mjs'],
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
  },
  {
    files: ['src/services/workspace/ArchiveService.js', 'src/services/workspace/ProjectAssets.js', 'src/services/exchange/WordDocument.js'],
    rules: { 'no-control-regex': 'off' },
  },
  {
    files: ['{electron,packaging,tests}/**/*.cjs'],
    languageOptions: { sourceType: 'commonjs' },
  },
])
