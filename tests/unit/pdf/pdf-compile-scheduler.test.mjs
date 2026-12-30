import assert from 'node:assert/strict'
import test from 'node:test'
import { estimateSourcePages, PdfCompileScheduler } from '../../../src/services/pdf/PdfCompileScheduler.js'

const input = (source, extra = {}) => ({ id: 'doc', source, pageCount: 1, images: [], assets: [], blocked: '', ...extra })
const flush = async () => { for (let i = 0; i < 5; i++) await Promise.resolve() }
function fixture() {
  let time = 0, sequence = 0
  const timers = new Map(), jobs = [], states = []
  const scheduler = new PdfCompileScheduler({
    now: () => time,
    setTimer: (fn, ms) => { const id = ++sequence; timers.set(id, { fn, at: time + ms }); return id },
    clearTimer: id => timers.delete(id),
    onState: state => states.push(state),
    compile: (source, images, signal, assets, fresh) => new Promise((resolve, reject) => jobs.push({ source, images, signal, assets, fresh, resolve, reject })),
  })
  const advance = async ms => {
    const target = time + ms
    for (;;) {
      const next = [...timers.entries()].filter(([, t]) => t.at <= target).sort((a, b) => a[1].at - b[1].at)[0]
      if (!next) break
      time = next[1].at; timers.delete(next[0]); next[1].fn(); await flush()
    }
    time = target
    await flush()
  }
  return { scheduler, jobs, states, advance }
}

test('live preview compiles small edits promptly and queues the latest revision during a run', async () => {
  const f = fixture()
  f.scheduler.setMode('live')
  f.scheduler.update(input('first'))
  await f.advance(899)
  assert.equal(f.jobs.length, 0)
  await f.advance(1)
  f.scheduler.update(input('newest'))
  f.jobs[0].resolve(new Blob(['old'])); await flush()
  assert.equal(f.states.at(-1).stale, true)
  await f.advance(1999)
  assert.equal(f.jobs.length, 1)
  await f.advance(1)
  assert.equal(f.jobs[1].source, 'newest')
  f.jobs[1].resolve(new Blob(['latest'])); await flush()
  assert.equal(f.states.at(-1).status, 'ready')
  await f.advance(1000)
  f.scheduler.update(input('one word changed'))
  await f.advance(1000)
  assert.equal(f.jobs[2].source, 'one word changed')
  f.scheduler.dispose()
})

test('first trusted document is compiled after idle and small edits wait 60 seconds', async () => {
  const f = fixture()
  f.scheduler.setMode('2')
  f.scheduler.update(input('first'))
  await f.advance(4999)
  assert.equal(f.jobs.length, 0)
  await f.advance(1)
  f.jobs[0].resolve(new Blob(['initial'])); await flush()
  await f.advance(56300)
  f.scheduler.update(input('small change'))
  await f.advance(4999)
  assert.equal(f.jobs.length, 1)
  await f.advance(1)
  assert.equal(f.jobs.length, 1, 'one-page text edit uses the small-edit fallback')
  await f.advance(55000)
  assert.equal(f.jobs.length, 2)
  assert.equal(f.jobs[1].source, 'small change')
  f.scheduler.dispose()
})

test('two-page threshold uses editor pagination; automatic runs stay 30 seconds apart', async () => {
  const f = fixture()
  f.scheduler.setMode('2')
  f.scheduler.update(input('page one'))
  await f.advance(5000)
  f.jobs[0].resolve(new Blob(['one'])); await flush()
  f.scheduler.update(input('two pages added', { pageCount: 3 }))
  await f.advance(29999)
  assert.equal(f.jobs.length, 1)
  await f.advance(1)
  f.jobs[1].resolve(new Blob(['three'])); await flush()
  f.scheduler.update(input('four more pages', { pageCount: 5 }))
  await f.advance(29999)
  assert.equal(f.jobs.length, 2)
  await f.advance(1)
  assert.equal(f.jobs.length, 3)
  f.scheduler.dispose()
})

test('source-edited documents estimate page thresholds from raw LaTeX length', () => {
  assert.equal(estimateSourcePages(''), 1)
  assert.equal(estimateSourcePages('x'.repeat(3000)), 1)
  assert.equal(estimateSourcePages('x'.repeat(3001)), 2)
  assert.equal(estimateSourcePages('x'.repeat(6001)), 3)
})

test('one-page mode triggers for one newly laid-out editor page', async () => {
  const f = fixture()
  f.scheduler.setMode('manual')
  const first = f.scheduler.request(input('one page'))
  f.jobs[0].resolve(new Blob(['one'])); await first
  f.scheduler.update(input('two pages', { pageCount: 2 }))
  f.scheduler.setMode('1')
  await f.advance(29999)
  assert.equal(f.jobs.length, 1)
  await f.advance(1)
  assert.equal(f.jobs.length, 2)
  f.scheduler.dispose()
})

test('manual mode never schedules automatically but an explicit request runs immediately', async () => {
  const f = fixture()
  f.scheduler.setMode('manual')
  f.scheduler.update(input('one page'))
  await f.advance(120000)
  assert.equal(f.jobs.length, 0)
  const pending = f.scheduler.request(input('latest'))
  assert.equal(f.jobs.length, 1)
  const blob = new Blob(['manual'])
  f.jobs[0].resolve(blob)
  assert.equal(await pending, blob)
  f.scheduler.dispose()
})

test('typing never cancels active compile; only newest pending revision is compiled', async () => {
  const f = fixture()
  const exportPromise = f.scheduler.request(input('first'))
  f.scheduler.update(input('second'))
  f.scheduler.update(input('third'))
  assert.equal(f.jobs.length, 1)
  assert.equal(f.jobs[0].signal.aborted, false)
  f.jobs[0].resolve(new Blob(['old'])); await flush()
  assert.equal(f.jobs.length, 2)
  assert.equal(f.jobs[1].source, 'third')
  const latest = new Blob(['latest'])
  f.jobs[1].resolve(latest)
  assert.equal(await exportPromise, latest)
  assert.equal(f.states.at(-1).status, 'ready')
  f.scheduler.dispose()
})

test('automatic work publishes stale preview and backs off for one-page edits', async () => {
  const f = fixture()
  f.scheduler.setMode('2')
  f.scheduler.update(input('one page'))
  await f.advance(5000)
  f.jobs[0].resolve(new Blob(['previous'])); await flush()
  f.scheduler.update(input('one page with small edit'))
  assert.equal(f.states.at(-1).status, 'dirty')
  assert.equal(f.states.at(-1).stale, true)
  await f.advance(59999)
  assert.equal(f.jobs.length, 1)
  await f.advance(1)
  assert.equal(f.jobs.length, 2)
  f.scheduler.dispose()
})

test('switching document aborts previous export and does not show its late PDF', async () => {
  const f = fixture()
  const old = f.scheduler.request(input('first'))
  const rejected = assert.rejects(old, { name: 'AbortError' })
  f.scheduler.update(input('other', { id: 'other' }))
  assert.equal(f.jobs[0].signal.aborted, true)
  f.jobs[0].resolve(new Blob(['wrong document'])); await flush()
  await rejected
  assert.equal(f.states.at(-1).blob, null)
  f.scheduler.dispose()
})

test('trust gate prevents manual, automatic and in-flight exports', async () => {
  const f = fixture()
  const pending = f.scheduler.request(input('first'))
  const rejected = assert.rejects(pending, /untrusted/)
  f.scheduler.update(input('first', { blocked: 'untrusted' }))
  await rejected
  f.jobs[0].resolve(new Blob(['blocked'])); await flush()
  await assert.rejects(f.scheduler.request(input('first', { blocked: 'untrusted' })), /untrusted/)
  await f.advance(120000)
  assert.equal(f.jobs.length, 1)
  assert.equal(f.states.at(-1).status, 'blocked')
  f.scheduler.dispose()
})

test('errors do not cause automatic retry storms; manual retry can bypass cache', async () => {
  const f = fixture()
  const pending = f.scheduler.request(input('bad'))
  const rejected = assert.rejects(pending, /busy/)
  f.jobs[0].reject(new Error('busy')); await rejected
  await f.advance(120000)
  assert.equal(f.jobs.length, 1)
  const retry = f.scheduler.request(input('bad'), { fresh: true })
  assert.equal(f.jobs[1].fresh, true)
  f.jobs[1].resolve(new Blob(['ok'])); await retry
  f.scheduler.dispose()
})

test('asset changes invalidate PDF; repeated export reuses a matching PDF', async () => {
  const f = fixture()
  const original = input('same', { assets: [{ filename: 'image.png', data: 'old' }] })
  const pending = f.scheduler.request(original)
  const blob = new Blob(['pdf'])
  f.jobs[0].resolve(blob); await pending
  assert.equal(await f.scheduler.request(original), blob)
  assert.equal(f.jobs.length, 1)
  const edited = input('same', { assets: [{ filename: 'image.png', data: 'new' }] })
  f.scheduler.update(edited)
  assert.equal(f.states.at(-1).stale, true)
  const next = f.scheduler.request(edited)
  f.jobs[1].resolve(new Blob(['new'])); await next
  f.scheduler.dispose()
})

test('reverting an edit reuses current PDF and cancels scheduled work', async () => {
  const f = fixture()
  const pending = f.scheduler.request(input('original', { editRevision: 0 }))
  f.jobs[0].resolve(new Blob(['pdf'])); await pending
  f.scheduler.update(input('different', { editRevision: 1 }))
  f.scheduler.update(input('original', { editRevision: 2 }))
  f.scheduler.update(input('original', { editRevision: 2, pageCount: 10 }))
  await f.advance(120000)
  assert.equal(f.jobs.length, 1)
  assert.equal(f.states.at(-1).status, 'ready')
  f.scheduler.dispose()
})

test('a matching cached PDF can be viewed and exported without compiling untrusted source', async () => {
  const f = fixture(), received = input('kept', { blocked: 'untrusted' }), blob = new Blob(['%PDF-1.7'])
  f.scheduler.update(received)
  assert.equal(f.scheduler.receiveCached(received, blob), true)
  assert.equal(f.states.at(-1).status, 'ready')
  assert.equal(f.states.at(-1).cached, true)
  assert.equal(await f.scheduler.request(received), blob)
  await f.advance(120000)
  assert.equal(f.jobs.length, 0)
  await assert.rejects(f.scheduler.request(received, { fresh: true }), /untrusted/)
  const changed = { ...received, source: 'new revision' }
  f.scheduler.update(changed)
  assert.equal(f.scheduler.receiveCached(received, blob), false)
  assert.equal(f.states.at(-1).stale, true)
  await assert.rejects(f.scheduler.request(changed), /untrusted/)
  f.scheduler.dispose()
})

test('idle mode (default) never compiles on open or while typing, only after a 20 second pause', async () => {
  const f = fixture()
  f.scheduler.update(input('opened document'))
  await f.advance(1000)
  f.scheduler.update(input('opened document, settled serialization'))
  await f.advance(120_000)
  assert.equal(f.jobs.length, 0, 'opening a document is not an edit')
  f.scheduler.update(input('typed a word'))
  await f.advance(10_000)
  f.scheduler.update(input('typed another word'))
  await f.advance(19_999)
  assert.equal(f.jobs.length, 0, 'typing keeps postponing the compile')
  await f.advance(1)
  assert.equal(f.jobs.length, 1)
  assert.equal(f.jobs[0].source, 'typed another word')
})

for (const delay of [1000, 3000, 3001]) {
  test(`a single user edit ${delay} ms after opening compiles once after 20 seconds`, async () => {
    const f = fixture()
    f.scheduler.update(input('opened', { editRevision: 4 }))
    await f.advance(delay)
    f.scheduler.update(input('edited', { editRevision: 5 }))
    await f.advance(19_999)
    assert.equal(f.jobs.length, 0)
    await f.advance(1)
    assert.deepEqual(f.jobs.map(job => job.source), ['edited'])
    f.jobs[0].resolve(new Blob(['pdf']))
    await flush()
    await f.advance(30_000)
    assert.equal(f.jobs.length, 1)
    f.scheduler.dispose()
  })
}

test('early typing postpones idle work, switching documents clears it and manual mode stays manual', async () => {
  const f = fixture()
  f.scheduler.update(input('opened', { editRevision: 0 }))
  f.scheduler.update(input('normalized', { editRevision: 0 }))
  await f.advance(500)
  f.scheduler.update(input('edit', { editRevision: 1 }))
  await f.advance(1000)
  f.scheduler.update(input('edit again', { editRevision: 2 }))
  await f.advance(19_999)
  assert.equal(f.jobs.length, 0)
  f.scheduler.update(input('second', { id: 'other', editRevision: 2 }))
  f.scheduler.update(input('normalized second', { id: 'other', editRevision: 2 }))
  await f.advance(30_000)
  assert.equal(f.jobs.length, 0)
  f.scheduler.setMode('manual')
  f.scheduler.update(input('third', { id: 'third', editRevision: 2 }))
  f.scheduler.update(input('edited third', { id: 'third', editRevision: 3 }))
  await f.advance(30_000)
  assert.equal(f.jobs.length, 0)
  f.scheduler.dispose()
})

test('idle mode still compiles immediately when the user asks', async () => {
  const f = fixture()
  f.scheduler.update(input('opened'))
  const pdf = f.scheduler.request(input('opened'))
  await f.advance(0)
  assert.equal(f.jobs.length, 1)
  f.jobs[0].resolve(new Blob(['pdf']))
  assert.ok(await pdf)
})

test('a PDF restored from the last session shows as stale and does not trigger a compile', async () => {
  const f = fixture()
  f.scheduler.update(input('opened'))
  assert.equal(f.scheduler.receiveStale(new Blob(['old pdf'])), true)
  const state = f.states.at(-1)
  assert.equal(state.stale, true)
  assert.ok(state.blob)
  await f.advance(120_000)
  assert.equal(f.jobs.length, 0)
  assert.equal(f.scheduler.receiveStale(new Blob(['second'])), false, 'only before any result')
})

test('a restored PDF that matches the opened revision is current', async () => {
  const f = fixture()
  const opened = input('opened')
  f.scheduler.update(opened)
  assert.equal(f.scheduler.receiveCached(opened, new Blob(['pdf'])), true)
  assert.equal(f.states.at(-1).status, 'ready')
  assert.equal(f.states.at(-1).stale, false)
})

test('concurrent refreshes share an uncached run and preserve fresh across edits', async () => {
  const f = fixture()
  const requests = Array.from({ length: 20 }, () => f.scheduler.request(input('first'), { fresh: true }))
  f.scheduler.update(input('latest'))
  f.jobs[0].resolve(new Blob(['old']))
  await flush()
  assert.equal(f.jobs.length, 2)
  assert.equal(f.jobs[1].source, 'latest')
  assert.equal(f.jobs[1].fresh, true)
  requests.push(f.scheduler.request(input('latest'), { fresh: true }))
  const pdf = new Blob(['latest'])
  f.jobs[1].resolve(pdf)
  await flush()
  assert.equal(f.jobs.length, 2)
  assert.ok((await Promise.all(requests)).every(result => result === pdf))
})

test('a queued explicit refresh survives failure of a cache-eligible run', async () => {
  const f = fixture()
  const exportPdf = f.scheduler.request(input('first'))
  const refresh = f.scheduler.request(input('first'), { fresh: true })
  f.jobs[0].reject(new Error('temporary'))
  await flush()
  assert.equal(f.jobs[1].fresh, true)
  const pdf = new Blob(['ok'])
  f.jobs[1].resolve(pdf)
  assert.deepEqual(await Promise.all([exportPdf, refresh]), [pdf, pdf])
  assert.equal(f.states.at(-1).status, 'ready')
})

test('undo during a compile keeps the correct preview and resolves the pending export', async () => {
  const f = fixture()
  const first = f.scheduler.request(input('original'))
  const pdf = new Blob(['original'])
  f.jobs[0].resolve(pdf)
  await first
  const pending = f.scheduler.request(input('edit'))
  f.scheduler.update(input('original'))
  f.jobs[1].resolve(new Blob(['obsolete']))
  await flush()
  assert.equal(f.jobs.length, 2)
  assert.equal(await pending, pdf)
  assert.equal(f.states.at(-1).blob, pdf)
  assert.equal(f.states.at(-1).stale, false)
})

test('typing publishes each display transition once without postponing unchanged snapshots', async () => {
  const f = fixture()
  f.scheduler.setMode('live')
  for (let i = 0; i < 1000; i++) f.scheduler.update(input(String(i)))
  assert.equal(f.states.length, 1)
  await f.advance(800)
  f.scheduler.update(input('999'))
  await f.advance(100)
  assert.equal(f.jobs[0].source, '999')
  assert.deepEqual(f.states.map(state => state.status), ['dirty', 'compiling'])
  f.scheduler.dispose()
})
