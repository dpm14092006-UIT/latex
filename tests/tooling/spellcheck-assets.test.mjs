import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { prepareSpellcheckAssets } from '../../scripts/prepare-spellcheck-assets.mjs'

test('preparing the dictionaries again rewrites only files that differ', () => {
  const root = mkdtempSync(join(tmpdir(), 'vietlatex-spelling-assets-'))
  try {
    for (const name of ['dictionary-en', 'dictionary-en-gb', 'dictionary-vi', 'nspell']) {
      const directory = join(root, 'node_modules', name)
      mkdirSync(directory, { recursive: true })
      for (const [file, content] of [['package.json', '{"version":"1.0.0"}'], ['index.aff', `${name} aff`], ['index.dic', `${name} dic`], ['license', name]]) writeFileSync(join(directory, file), content)
    }
    prepareSpellcheckAssets(root)
    const target = join(root, 'public/spellcheck'), names = readdirSync(target), old = new Date('2020-01-01T00:00:00Z')
    assert.equal(names.length, 11)
    writeFileSync(join(target, 'vi-VN.dic'), 'cut off')
    for (const name of names) utimesSync(join(target, name), old, old)
    prepareSpellcheckAssets(root)
    assert.equal(readFileSync(join(target, 'vi-VN.dic'), 'utf8'), 'dictionary-vi dic')
    assert.deepEqual(names.filter(name => statSync(join(target, name)).mtimeMs !== old.getTime()), ['vi-VN.dic'])
  } finally { rmSync(root, { recursive: true, force: true }) }
})
