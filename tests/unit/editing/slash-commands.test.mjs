import assert from 'node:assert/strict'
import test from 'node:test'
import { SLASH_COMMANDS, filterSlashCommands, findSlashQuery, isSlashCommandAvailable, slashQueryKeepsMenu } from '../../../src/services/editing/SlashCommands.js'

test('"/" opens at the start of a block or after whitespace', () => {
  assert.deepEqual(findSlashQuery('/'), { offset: 0, query: '' })
  assert.deepEqual(findSlashQuery('Xin chào /bang'), { offset: 9, query: 'bang' })
  assert.deepEqual(findSlashQuery('/tieu de 2'), { offset: 0, query: 'tieu de 2' })
  assert.equal(findSlashQuery('a/b'), null)
  assert.equal(findSlashQuery('http://'), null)
  assert.equal(findSlashQuery('không có'), null)
  assert.equal(findSlashQuery('/ bang'), null)
  assert.equal(findSlashQuery(`/${'x'.repeat(40)}`), null)
})

test('filter ignores case and Vietnamese diacritics', () => {
  const ids = query => filterSlashCommands(query).map(command => command.id)
  assert.deepEqual(ids('bang').slice(0, 2), ['table', 'table-library'])
  assert.equal(ids('BẢNG')[0], 'table')
  assert.equal(ids('tieu de 2')[0], 'heading-2')
  assert.equal(ids('duong ke')[0], 'horizontal-rule')
  assert.equal(ids('math')[0], 'formula')
  assert.equal(ids('').length, SLASH_COMMANDS.length)
  assert.deepEqual(ids('zzzz'), [])
})

test('a space after a query with no match closes the menu', () => {
  assert.equal(slashQueryKeepsMenu('zz', []), true)
  assert.equal(slashQueryKeepsMenu('zz ', []), false)
  assert.equal(slashQueryKeepsMenu('tieu de', filterSlashCommands('tieu de')), true)
})

test('commands hide when the schema or capability is missing', () => {
  const footnote = SLASH_COMMANDS.find(command => command.id === 'footnote')
  const formula = SLASH_COMMANDS.find(command => command.id === 'formula')
  const date = SLASH_COMMANDS.find(command => command.id === 'date')
  assert.equal(isSlashCommandAvailable(footnote, { nodes: {} }), false)
  assert.equal(isSlashCommandAvailable(footnote, { nodes: { footnote: {} } }), true)
  assert.equal(isSlashCommandAvailable(formula, { capabilities: {} }), false)
  assert.equal(isSlashCommandAvailable(formula, { capabilities: { formula: true } }), true)
  assert.equal(isSlashCommandAvailable(date), true)
  const visible = filterSlashCommands('', { isAvailable: command => isSlashCommandAvailable(command, { nodes: {} }) })
  assert.ok(visible.every(command => !command.requires))
})
