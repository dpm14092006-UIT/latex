/* global window, document, location */
// What can go wrong around the Tauri app on Windows: strange requests, faults
// of the disk, forced ends, a log-off, a busy compiler and Vietnamese keyboards.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { setTimeout as wait } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { tellCi } from '../support/ci-error.mjs'
import { launchTauri } from '../support/tauri-app.mjs'

const profile = await mkdtemp(join(tmpdir(), 'vietlatex-cases-'))
const saves = join(profile, 'saves')
await mkdir(saves)
const database = join(profile, 'studio.db')
const helper = fileURLToPath(new URL('../support/window-message.ps1', import.meta.url))
const tell = (...words) => {
  const env = { ...process.env }
  delete env.PSModulePath
  return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', helper, '-ProcessId', String(app.child.pid), ...words], { encoding: 'utf8', env }).trim()
}
const ended = async (seconds = 25) => {
  const code = await Promise.race([app.exited, wait(seconds * 1000, 'still open', { ref: false })])
  assert.equal(code, 0, app.output())
}
const close = async () => { tell('-Message', 'close'); await ended() }
const texts = process => execFileSync('tasklist', ['/fi', `imagename eq ${process}`, '/fo', 'csv', '/nh'], { encoding: 'utf8' })
const hold = () => {
  const lock = new DatabaseSync(database)
  try { lock.exec('BEGIN EXCLUSIVE') } catch (error) { lock.close(); throw error }
  return lock
}
const env = { VIETLATEX_DISABLE_UPDATE_CHECK: 'true', VIETLATEX_TEST_SAVE_FOLDER: saves }
let app, page, editor
async function open(text) {
  app = await launchTauri(profile, { env })
  page = app.page
  editor = page.locator('.tiptap')
  await editor.waitFor()
  if (text) await editor.filter({ hasText: text }).waitFor({ timeout: 15_000 })
}
async function add(text) {
  await editor.press('Control+End')
  await page.keyboard.insertText(text)
}
// With the keys, as people do: just after a long document opens, the editor puts
// its own selection back over the one `fill` makes.
async function replaceAll(text) {
  await editor.press('Control+a')
  await page.keyboard.press('Delete')
  assert.equal((await editor.innerText()).trim(), '', 'the page is empty')
  if (text) await page.keyboard.insertText(text)
}
const isSaved = async text => {
  for (let i = 0; i < 100; i++) {
    const saved = await page.evaluate(async () => new TextDecoder().decode((await window.desktopAPI.loadWorkspace()).json))
    if (saved.includes(text)) return
    await wait(100)
  }
  throw new Error(`Not saved: ${text}`)
}
const cases = {
  async 'every request with strange values is answered'() {
    await open()
    // Not those that open a program, a dialog or end the app.
    const names = ['workspace:load', 'workspace:save', 'files:read', 'files:store', 'workspace:backups', 'workspace:pin-backup', 'workspace:label-backup', 'workspace:history', 'workspace:read-backup', 'latex:compile', 'latex:cancel', 'latex:positions', 'latex:parse', 'word:convert', 'citation:doi', 'zotero:search', 'spelling:load', 'spelling:mutate', 'ai:actions', 'ai:status', 'ai:set-key', 'ai:models', 'ai:set-model', 'ai:generate', 'ai:formula', 'ai:cancel', 'update:status', 'update:install', 'update:skip', 'pdf-engine:cancel', 'pdf-cache:get', 'pdf-cache:put', 'pdf-window:show', 'pdf-window:close', 'file:save-pdf', 'system:environment', 'system:help', 'khong:co', '']
    const answers = await page.evaluate(async names => {
      const encoder = new TextEncoder()
      const inputs = [null, true, -1, 1e300, '', 'ế😀\u0000', '../../x', 'x'.repeat(100_000), [], {}, { id: {}, title: 5, action: 'add', input: null }]
      const bodies = ['', '{', 'null', '[]', '{"version":1,"projects":[{"tasks":[null]}]}', '\u0000\uffff', '['.repeat(20_000)]
      const found = { answered: 0, refused: 0, hung: [] }
      const ask = async (name, input, body) => {
        const header = encoder.encode(JSON.stringify([name, input])), bytes = encoder.encode(body)
        const message = new Uint8Array(4 + header.length + bytes.length)
        new DataView(message.buffer).setUint32(0, header.length, true)
        message.set(header, 4)
        message.set(bytes, 4 + header.length)
        const result = await Promise.race([window.__TAURI_INTERNALS__.invoke('call', message).then(() => 'answered', () => 'refused'), new Promise(done => setTimeout(done, 40_000, 'hung'))])
        if (result === 'hung') found.hung.push([name, String(JSON.stringify(input)).slice(0, 40), body.slice(0, 20)])
        else found[result]++
      }
      for (const name of names) {
        await Promise.all(inputs.map((input, at) => ask(name, input, bodies[at % bodies.length])))
        await Promise.all(bodies.map(body => ask(name, 'a', body)))
      }
      for (const raw of [[], [1], [255, 255, 255, 255], [2, 0, 0, 0, 123, 125], [4, 0, 0, 0, 91, 49, 44]]) await window.__TAURI_INTERNALS__.invoke('call', new Uint8Array(raw)).then(() => found.hung.push(raw), () => found.refused++)
      return found
    }, names)
    assert.deepEqual(answers.hung, [])
    assert.ok(answers.refused > 100 && answers.answered > 100, JSON.stringify(answers))
    assert.doesNotMatch(app.output(), /Lỗi chưa xử lý/, 'no request may cause a fault')
    await add('Sau các yêu cầu lạ.')
    await isSaved('Sau các yêu cầu lạ.')
  },
  async 'the page stays, whatever a document links to'() {
    const before = page.url()
    await page.evaluate(() => { location.href = 'https://example.com/'; })
    await page.evaluate(() => { location.href = 'file:///C:/Windows/win.ini' }).catch(() => {})
    const opened = await page.evaluate(() => window.open('file:///C:/Windows/notepad.exe') === null)
    await wait(500)
    assert.equal(page.url(), before)
    assert.ok(opened)
    const found = await page.evaluate(async () => Promise.all(['/../Cargo.toml', '/%2e%2e/package.json', '/pdf/1.pdf', '/picture/x', '/assets', '/C:/Windows/win.ini'].map(path => fetch(path).then(answer => answer.status, () => 'none'))))
    assert.ok(found.every(status => status !== 200), found.join())
    await editor.filter({ hasText: 'Sau các yêu cầu lạ.' }).waitFor()
  },
  async 'loading the page again keeps everything'() {
    await add(' Trước khi nạp lại.')
    await isSaved('Trước khi nạp lại.')
    await page.reload()
    await editor.filter({ hasText: 'Trước khi nạp lại.' }).waitFor()
    await close()
  },
  async 'a forced end after a save loses nothing, twenty times'() {
    for (let round = 0; round < 20; round++) {
      await open(round ? `Lượt ${round - 1}.` : 'Trước khi nạp lại.')
      await add(` Lượt ${round}.`)
      await isSaved(`Lượt ${round}.`)
      execFileSync('taskkill', ['/PID', String(app.child.pid), '/F', '/T'], { stdio: 'ignore' })
      await app.exited
    }
    await open('Lượt 19.')
  },
  async 'a log-off waits for the save'() {
    await add(' Gõ ngay trước khi đăng xuất.')
    assert.equal(tell('-Message', 'end-session'), '0', 'Windows is asked to wait')
    await ended()
    await open('Gõ ngay trước khi đăng xuất.')
  },
  async 'closing twice at once ends the app once'() {
    await add(' Đóng hai lần.')
    tell('-Message', 'close')
    try { tell('-Message', 'close') } catch { /* already gone */ }
    await ended()
    await open('Đóng hai lần.')
  },
  async 'a database another program holds is neither read nor written'() {
    assert.throws(() => hold(), /locked/, 'nobody else gets it while the app is open')
    await close()
    const lock = hold()
    try {
      app = await launchTauri(profile, { env })
      const said = await app.page.evaluate(() => window.desktopAPI.loadWorkspace().then(() => 'opened', error => error.message))
      assert.match(said, /đang bị khóa/)
      await app.page.locator('body').filter({ hasText: /khóa/ }).waitFor()
      app.child.kill()
      await app.exited
    } finally { lock.close() }
    await open('Đóng hai lần.')
  },
  async 'a long document with letters of every kind comes back the same'() {
    const odd = 'Đường 😀 👩‍👩‍👧 e\u0302\u0301 ế العربية 中文 \u200b \\ " <b> &'
    await page.evaluate(({ odd }) => {
      const paragraph = index => ({ type: 'paragraph', content: [{ type: 'text', text: `${index} ${odd} ${'Nội dung dài. '.repeat(40)}` }] })
      document.querySelector('.tiptap').editor.commands.setContent({ type: 'doc', content: Array.from({ length: 2000 }, (_, index) => paragraph(index)) }, { emitUpdate: true })
    }, { odd })
    await isSaved(`1999 ${JSON.stringify(odd).slice(1, -1)}`)
    await close()
    await open('1999 ')
    const text = await page.evaluate(() => { const { doc } = document.querySelector('.tiptap').editor.state; return [doc.childCount, doc.child(777).textContent] })
    assert.equal(text[0], 2000)
    assert.ok(text[1].startsWith(`777 ${odd}`), text[1].slice(0, 90))
  },
  async 'a PDF is shown by an engine without the newest functions'() {
    const { compiler } = await page.evaluate(() => window.desktopAPI.environment())
    if (!compiler.available) return 'no TeX here'
    await replaceAll('Trang in thử.')
    // Those of macOS 26.0.
    await page.addInitScript(() => {
      delete Map.prototype.getOrInsertComputed
      delete Map.prototype.getOrInsert
      delete WeakMap.prototype.getOrInsertComputed
      delete Math.sumPrecise
    })
    await isSaved('Trang in thử.')
    await page.reload()
    await editor.filter({ hasText: 'Trang in thử.' }).waitFor()
    await page.getByTestId('layout-split').click()
    await page.getByTestId('pdf-update').click()
    await page.waitForFunction(() => document.querySelector('.studio-pdf-page canvas')?.width > 100 && !document.querySelector('.studio-pdf-page-loading'), undefined, { timeout: 60_000 })
    const ink = await page.locator('.studio-pdf-page canvas').first().evaluate(canvas => canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data.filter((value, at) => at % 4 === 0 && value < 100).length)
    assert.ok(ink > 50, `the page has letters: ${ink}`)
    await close()
    await open('Trang in thử.')
  },
  async 'compiles end when cancelled and with the app'() {
    const { compiler } = await page.evaluate(() => window.desktopAPI.environment())
    if (!compiler.available) return 'no TeX here'
    const before = readdirSync(tmpdir()).length
    const cancelled = await page.evaluate(async () => {
      const source = String.raw`\documentclass{article}\begin{document}\loop\iftrue\repeat\end{document}`
      const run = id => window.desktopAPI.compileLatex(source, [], id, [], true)
      const first = run('loop'), second = await run('loop')
      setTimeout(() => window.desktopAPI.cancelCompile('loop'), 1500)
      const answer = await first
      const good = await window.desktopAPI.compileLatex(String.raw`\documentclass{article}\begin{document}a\end{document}`, [], 'good', [], true)
      void run('until the end').catch(() => {})
      return [second.error, answer.error, good.ok]
    })
    assert.deepEqual(cancelled, ['Mã yêu cầu biên dịch không hợp lệ hoặc bị trùng.', 'Đã hủy biên dịch.', true])
    await wait(1500)
    assert.match(texts('xelatex.exe'), /xelatex/i)
    await close()
    await wait(500)
    assert.doesNotMatch(texts('xelatex.exe'), /xelatex/i, 'no compiler outlives the app')
    assert.ok(readdirSync(tmpdir()).length <= before + 2, 'no folder of a compile stays')
    await open('Trang in thử.')
  },
  async 'Vietnamese as UniKey types it'() {
    // It takes the keyboard, so only where nobody works.
    if (process.env.CI !== 'true') return 'only on CI'
    await replaceAll()
    // The mouse of Windows brings its keyboard to the page; a click of the test does not.
    const at = await editor.evaluate(node => { const box = node.querySelector('p').getBoundingClientRect(); return [box.left + 20, box.top + box.height / 2].map(value => String(Math.round(value * window.devicePixelRatio))) })
    // Backspaces and new letters, as for the Telex "Tieesng Vieejt cos daaus, dduwowfng ddi."
    const steps = [[0, 'T'], [0, 'i'], [0, 'e'], [1, 'ê'], [1, 'ế'], [0, 'n'], [0, 'g'], [0, ' '], [0, 'V'], [0, 'i'], [0, 'e'], [1, 'ê'], [0, 't'], [2, 'ệt'], [0, ' '], [0, 'c'], [0, 'o'], [1, 'ó'], [0, ' '], [0, 'd'], [0, 'a'], [1, 'â'], [0, 'u'], [2, 'ấu'], [0, ','], [0, ' '], [0, 'd'], [1, 'đ'], [0, 'u'], [1, 'ư'], [0, 'o'], [1, 'ơ'], [0, 'n'], [0, 'g'], [3, 'ờng'], [0, ' '], [0, 'd'], [1, 'đ'], [0, 'i'], [0, '.']]
    const line = 'Tiếng Việt có dấu, đường đi.'
    for (let round = 0; round < 10; round++) {
      tell('-Type', JSON.stringify(steps), '-X', at[0], '-Y', at[1])
      await page.waitForTimeout(150)
      assert.equal(await editor.innerText(), line, `round ${round}`)
      await page.keyboard.press('Control+a')
      await page.keyboard.press('Delete')
    }
  },
  async 'a damaged database gives way to the last good copy'() {
    await replaceAll('Bản cuối cùng còn nguyên.')
    await isSaved('Bản cuối cùng còn nguyên.')
    await close()
    await writeFile(database, 'không phải kho dữ liệu'.repeat(500))
    for (const ending of ['-wal', '-shm']) await rm(database + ending, { force: true })
    await open('Bản cuối cùng còn nguyên.')
    await close()
    assert.ok(readdirSync(profile).some(name => /studio.*(damaged|corrupt|hỏng)/i.test(name)), `the damaged file is kept: ${readdirSync(profile)}`)
  },
  async 'the log holds no text of documents'() {
    const log = join(profile, 'logs', 'main.log')
    if (existsSync(log)) assert.doesNotMatch(await readFile(log, 'utf8'), /Lượt \d|đăng xuất|Nội dung dài/)
  },
}
const only = process.argv[2]
try {
  if (only) await open()
  for (const [name, run] of Object.entries(cases)) {
    if (only && !name.includes(only)) continue
    const started = performance.now()
    const skipped = await run().catch(error => { throw new Error(`${name}: ${error.message}`, { cause: error }) })
    console.log(`${skipped ? `SKIP (${skipped})` : 'PASS'} ${name} (${((performance.now() - started) / 1000).toFixed(1)} s)`)
  }
} catch (error) {
  console.error(error, app?.output().slice(-3000))
  tellCi(error)
  throw error
} finally {
  if (app?.child.exitCode === null) app.child.kill()
  await wait(500)
  await rm(profile, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 })
}
