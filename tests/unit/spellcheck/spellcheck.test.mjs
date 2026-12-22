import assert from 'node:assert/strict'
import test from 'node:test'
import en from 'dictionary-en'
import gb from 'dictionary-en-gb'
import { SpellcheckEngine } from '../../../src/services/spellcheck/SpellcheckEngine.js'
import { spellcheckTokens } from '../../../src/services/spellcheck/SpellcheckTokenizer.js'
import { combineSpellcheckWords, parsePersonalWords, sanitizeSpellcheckSettings, sanitizePersonalWords } from '../../../src/services/spellcheck/SpellcheckSettings.js'
import { sanitizeSettings } from '../../../src/services/document/DocumentSettings.js'
import { sanitizeProjectSpellcheckWords } from '../../../src/services/workspace/WorkspaceSanitizer.js'
import { createTask, createProject, sanitizeWorkspace } from '../../../src/services/workspace/WorkspaceData.js'
import { workspaceRecords, recordsWorkspace } from '../../../src/services/sync/LanSyncData.js'

const us = new SpellcheckEngine(en.aff.toString(), en.dic.toString())
const uk = new SpellcheckEngine(gb.aff.toString(), gb.dic.toString())
test('English dictionaries find common typos, retain case and offer actual corrections', () => {
  for (const [wrong, right] of [['recieve', 'receive'], ['teh', 'the'], ['seperate', 'separate'], ['occured', 'occurred'], ['definately', 'definitely']]) {
    assert.equal(us.correct(wrong), false, wrong)
    assert.ok(us.suggest(wrong).includes(right), `${wrong}: ${us.suggest(wrong)}`)
  }
  for (const word of ['receive', 'The', 'THE', "don't", 'don’t', "researcher's", 'well-known']) assert.equal(us.correct(word), true, word)
  assert.equal(us.correct('Recieve'), false)
  assert.equal(us.correct('color'), true); assert.equal(us.correct('colour'), false)
  assert.equal(uk.correct('colour'), true); assert.equal(uk.correct('color'), false)
})
test('personal literal words preserve casing and do not silently learn a dictionary flag', () => {
  const custom = new SpellcheckEngine(en.aff.toString(), en.dic.toString(), ['VietLaTeX', 'quasifrobnicator'])
  assert.equal(custom.correct('VietLaTeX'), true)
  assert.equal(custom.correct('vietlatex'), false)
  assert.equal(custom.correct('Quasifrobnicator'), true)
  assert.equal(custom.correct('QUASIFROBNICATOR'), true, 'all-caps headings accept personal words')
  assert.equal(custom.correct('VIETLATEX'), true)
  assert.equal(custom.correct('quasiFrobnicator'), false)
  assert.equal(custom.correct('well-QUASIFROBNICATOR'), true)
  assert.equal(us.correct('quasifrobnicator'), false)
  assert.throws(() => sanitizePersonalWords(['word/S']))
  assert.throws(() => sanitizePersonalWords(['word\nother']))
  assert.throws(() => sanitizePersonalWords(Array(10001).fill('word')))
})
test('token offsets survive emoji and smart apostrophes; URLs and identifiers remain opaque', () => {
  const value = "😀 recieve don’t user's well-known https://badword.invalid/recieve badword@recieve.invalid 10.1000/recieve alpha_2 123abc tiếng `recieve` C:\\recieve\\file"
  const tokens = spellcheckTokens(value)
  assert.deepEqual(tokens.map(token => token.original), ['recieve', 'don’t', "user's", 'well-known'])
  for (const token of tokens) assert.equal(value.slice(token.from, token.to), token.original)
})
test('settings and personal imports validate old/new documents', () => {
  assert.deepEqual(sanitizeSpellcheckSettings(), { enabled: false, locale: 'en-US' })
  assert.deepEqual(sanitizeSpellcheckSettings({ enabled: 'yes', locale: 'invalid' }), { enabled: false, locale: 'en-US' })
  assert.deepEqual(parsePersonalWords('VietLaTeX\r\nVietLaTeX\nquasifrobnicator'), ['VietLaTeX', 'quasifrobnicator'])
  assert.deepEqual(parsePersonalWords('{"words":["VietLaTeX"]}'), ['VietLaTeX'])
  assert.deepEqual(combineSpellcheckWords(['OpenViet'], ['Đạo']), ['OpenViet', 'Đạo'])
  assert.throws(() => combineSpellcheckWords(['bad value']))
  assert.deepEqual(sanitizeProjectSpellcheckWords(['ViệtHoá', 'ViệtHoá']), ['ViệtHoá'])
  assert.throws(() => sanitizeProjectSpellcheckWords(['unsafe word']))
  const task = createTask('Test'); task.settings = sanitizeSettings({ spellcheck: { enabled: true, locale: 'en-GB' } })
  const project = createProject('Test', task)
  project.spellcheckWords = ['ViệtHoá', 'ĐạoHàm']
  project.tasks.push(createTask('Chương 2'))
  const workspace = sanitizeWorkspace({ version: 1, projects: [project] })
  assert.deepEqual(workspace.projects[0].tasks[0].settings.spellcheck, { enabled: true, locale: 'en-GB' })
  assert.deepEqual(new Set(workspace.projects[0].spellcheckWords), new Set(['ĐạoHàm', 'ViệtHoá']))
  assert.deepEqual(workspace.projects[0].tasks[1].settings.spellcheck, { enabled: false, locale: 'en-US' })
  const roundtrip = recordsWorkspace(workspaceRecords(workspace), workspace)
  assert.deepEqual(roundtrip.projects[0].tasks[0].settings.spellcheck, task.settings.spellcheck)
  assert.deepEqual(roundtrip.projects[0].spellcheckWords, workspace.projects[0].spellcheckWords)
  assert.equal(roundtrip.projects[0].tasks.length, 2)
})

test('Vietnamese dictionary preserves NFC offsets, personal words and protected text', async () => {
  const {default:vi} = await import('dictionary-vi')
  const engine = new SpellcheckEngine(String(vi.aff),String(vi.dic),['OpenViet'],'vi-VN')
  const text = 'Nghiên cứu tiếng Việt OpenViet https://abc.test trưòng'.normalize('NFD')
  const errors = engine.scan({text})
  assert.equal(errors.length,1)
  assert.equal(text.slice(errors[0].from,errors[0].to).normalize('NFC'),'trưòng')
  assert.ok(engine.suggest('trưòng').includes('trường'))
  assert.equal(sanitizeSpellcheckSettings({locale:'vi-VN'}).locale,'vi-VN')
})

test('Vietnamese worker uses local dictionary assets and reloads terms when switching projects', async t => {
  const { default: vi } = await import('dictionary-vi')
  const assetBase = 'https://studio.invalid/spellcheck/'
  const assets = new Map([[assetBase + 'vi-VN.aff', vi.aff], [assetBase + 'vi-VN.dic', vi.dic]])
  const requests = []
  t.mock.method(globalThis, 'fetch', async url => {
    assert.ok(assets.has(url.href), `unexpected dictionary URL: ${url.href}`)
    requests.push(url.href)
    return new Response(assets.get(url.href))
  })
  const previousSelf = Object.getOwnPropertyDescriptor(globalThis, 'self')
  const results = []
  const worker = { postMessage: result => results.push(result) }
  Object.defineProperty(globalThis, 'self', { configurable: true, value: worker })
  t.after(() => {
    if (previousSelf) Object.defineProperty(globalThis, 'self', previousSelf)
    else delete globalThis.self
  })
  await import('../../../src/workers/spellcheck.worker.js')

  const typo = 'trưòng'.normalize('NFD')
  const source = String.raw`😀 Nghiên cứu Qzxpersonal Qzxproject ${typo} $trưòng$ \cite{trưòng} \path{trưòng}`
  const personal = ['Qzxpersonal']
  const request = async (id, projectWords) => {
    await worker.onmessage({ data: {
      id, type: 'scan', source, assetBase, locale: 'vi-VN', words: combineSpellcheckWords(personal, projectWords),
    } })
    const result = results.pop()
    assert.equal(result?.id, id)
    assert.equal(result.error, undefined)
    assert.equal(result.truncated, false)
    for (const error of result.errors) {
      assert.equal(source.slice(error.position, error.position + error.original.length), error.original)
    }
    return result.errors.map(error => error.original)
  }

  assert.deepEqual(await request(1, ['Qzxproject']), [typo])
  assert.deepEqual(await request(2, ['Qzxproject']), [typo])
  const assetUrls = [...assets.keys()]
  assert.deepEqual(requests, assetUrls)
  assert.deepEqual(await request(3, []), ['Qzxproject', typo])
  assert.deepEqual(requests, [...assetUrls, ...assetUrls])
})
