import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createHash } from 'node:crypto'

// Files that are already right stay untouched: another Vite server may be
// writing or serving them at this moment.
function place(path, content) {
  const bytes = Buffer.from(content)
  if (!existsSync(path) || !readFileSync(path).equals(bytes)) writeFileSync(path, bytes)
}

export function prepareSpellcheckAssets(root = process.cwd()) {
  const target = resolve(root, 'public/spellcheck')
  mkdirSync(target, { recursive: true })
  const manifest = { dictionaries: [] }
  for (const [locale, name] of [['en-US', 'dictionary-en'], ['en-GB', 'dictionary-en-gb'], ['vi-VN', 'dictionary-vi']]) {
    const source = resolve(root, 'node_modules', name)
    const { version } = JSON.parse(readFileSync(resolve(source, 'package.json'), 'utf8'))
    const files = {}
    for (const extension of ['aff', 'dic']) {
      const bytes = readFileSync(resolve(source, `index.${extension}`))
      place(resolve(target, `${locale}.${extension}`), bytes)
      files[extension] = createHash('sha256').update(bytes).digest('hex')
    }
    place(resolve(target, `${locale}.LICENSE.txt`), readFileSync(resolve(source, 'license')))
    manifest.dictionaries.push({ locale, package: name, version, sha256: files })
  }
  place(resolve(target, 'nspell.LICENSE.txt'), readFileSync(resolve(root, 'node_modules/nspell/license')))
  place(resolve(target, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n')
}
