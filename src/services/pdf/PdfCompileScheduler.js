// Page equivalents are a batching heuristic, never a prediction of PDF pagination.
const PDF_BATCH_POLICY = { idleMs: 5000, intervalMs: 30000, maxDirtyMs: 60000, sourceCharsPerPage: 3000 }
// 'idle' (default): compile only after the writer has stopped typing for a while,
// never while they type and never just because a document was opened.
const PDF_IDLE_MS = 20000
// [id, label, hint] in menu order; the first is the default.
export const PDF_MODE_OPTIONS = [
  ['idle', 'Khi ngừng gõ (mặc định)', 'Không biên dịch khi đang gõ hay khi vừa mở tài liệu; tự cập nhật sau khi bạn ngừng gõ 20 giây. Bấm ⟳ để cập nhật ngay.'],
  ['manual', 'Chỉ khi bấm cập nhật', 'PDF chỉ đổi khi bạn bấm ⟳ hoặc xuất tệp. Nhẹ máy nhất.'],
  ['2', 'Tự động mỗi 2 trang', 'Đợi ngừng gõ 5 giây; biên dịch thường xuyên hơn.'],
  ['1', 'Tự động mỗi trang', 'Đợi ngừng gõ 5 giây; cập nhật khi sang trang mới.'],
  ['live', 'Gần như tức thì (nặng máy)', 'Biên dịch sau khoảng 1 giây ngừng gõ; tốn CPU nhất.'],
]
export const PDF_MODES = PDF_MODE_OPTIONS.map(([id]) => id)
const OPEN_SETTLE_MS = 3000

export function estimateSourcePages(source = '') {
  return Math.max(1, Math.ceil(String(source).length / PDF_BATCH_POLICY.sourceCharsPerPage))
}

const sameFiles = (a = [], b = []) => a === b || (a.length === b.length && a.every((file, i) => file.filename === b[i].filename && file.data === b[i].data))
export const sameCompileInput = (a, b) => Boolean(a && b && a.id === b.id && a.source === b.source && sameFiles(a.images, b.images) && sameFiles(a.assets, b.assets))

// SHA-256 of everything that shapes the PDF; identifies a stored PDF as current.
export async function compileInputKey(input) {
  const files = list => (list || []).map(file => [file.filename, file.data])
  const text = JSON.stringify([input.source, files(input.images), files(input.assets)])
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
}

const cancelled = () => new DOMException('Yêu cầu PDF đã bị hủy.', 'AbortError')

export class PdfCompileScheduler {
  constructor({ compile, onState, now = () => Date.now(), setTimer = (fn, ms) => setTimeout(fn, ms), clearTimer = id => clearTimeout(id) }) {
    Object.assign(this, { compile, onState, now, setTimer, clearTimer })
    this.mode = 'idle'
    this.waiters = []
    this.lastStarted = -Infinity
  }

  update(input) {
    if (this.disposed) return
    const previous = this.input
    const opened = !previous || previous.id !== input.id
    const switched = Boolean(previous) && opened
    const changed = !sameCompileInput(previous, input) || previous?.blocked !== input.blocked
    this.input = input
    // A deferred editor snapshot can arrive again after a live capture. Preserve
    // the existing deadline, including a pending page-threshold timer.
    if (!changed && previous.pageCount === input.pageCount) return
    if (switched || input.blocked) {
      this.active?.controller.abort()
      this.rejectWaiters(input.blocked ? new Error(input.blocked) : cancelled())
    }
    if (switched) { this.result = null; this.lastStarted = -Infinity; this.dirtySince = null }
    if (opened) { this.openedAt = this.now(); this.pristine = true }
    // Direct edits count even while opening normalizes the document. Keep the
    // settling window for other changes (e.g. fonts and template settings).
    else if (changed && (previous.editRevision !== input.editRevision || this.now() - this.openedAt > OPEN_SETTLE_MS)) this.pristine = false
    if (changed) {
      this.lastChanged = this.now()
      this.dirtySince ??= this.now()
      this.failure = null
    }
    if (sameCompileInput(this.result?.input, input)) this.dirtySince = null
    this.publish()
    this.schedule()
  }

  setMode(mode) {
    this.mode = PDF_MODES.includes(mode) ? mode : 'idle'
    this.schedule()
  }

  publish() {
    if (this.disposed || !this.input) return
    const ready = sameCompileInput(this.result?.input, this.input)
    const cachedReady = ready && this.result?.cached
    const error = cachedReady ? '' : this.input.blocked || this.failure?.error
    const state = {
      status: cachedReady ? 'ready' : this.input.blocked ? 'blocked' : this.active ? 'compiling' : error ? 'error' : ready ? 'ready' : 'dirty',
      error: typeof error === 'string' ? error : error?.message || '',
      log: this.failure?.error?.log || '', line: this.failure?.error?.line || null,
      blob: this.result?.blob || null,
      stale: Boolean(this.result && !ready),
      input: this.result?.input || null, cached: Boolean(this.result?.cached),
    }
    // Most edits keep the same 'dirty' or 'compiling' display. Avoid dispatching
    // the same set of React state updates for every keystroke.
    if (this.published && Object.keys(state).every(key => state[key] === this.published[key])) return
    this.published = state
    this.onState(state)
  }

  schedule() {
    this.clearTimer(this.timer)
    if (this.disposed || !this.input || this.input.blocked || this.active) return
    if (this.waiters.length) { void this.run(); return }
    if (this.mode === 'manual' || this.failure || sameCompileInput(this.result?.input, this.input)) return
    if (this.mode === 'idle') {
      if (this.pristine) return
      this.timer = this.setTimer(() => { void this.run() }, Math.max(0, this.lastChanged + PDF_IDLE_MS - this.now()))
      return
    }
    // The editor measures manuscript pages. PDF pagination can differ, but this follows
    // the user's 1/2-page cadence more closely than guessing from LaTeX character count.
    const pagesSinceCompile = this.result
      ? Math.abs((this.input.pageCount || 1) - (this.result.input.pageCount || 1))
      : this.input.source.trim() ? Number(this.mode) : 0
    const large = pagesSinceCompile >= Number(this.mode)
    if (this.mode === 'live') {
      const deadline = Math.max(this.lastChanged + 900, this.lastStarted + 2000)
      this.timer = this.setTimer(() => { void this.run() }, Math.max(0, deadline - this.now()))
      return
    }
    const deadline = Math.max(
      this.lastChanged + PDF_BATCH_POLICY.idleMs,
      this.lastStarted + PDF_BATCH_POLICY.intervalMs,
      large ? 0 : this.dirtySince + PDF_BATCH_POLICY.maxDirtyMs,
    )
    this.timer = this.setTimer(() => { void this.run() }, Math.max(0, deadline - this.now()))
  }

  request(input, { fresh = false } = {}) {
    if (this.disposed) return Promise.reject(cancelled())
    this.update(input)
    if (!fresh && sameCompileInput(this.result?.input, input) && this.result?.cached) return Promise.resolve(this.result.blob)
    if (input.blocked) return Promise.reject(new Error(input.blocked))
    if (!fresh && sameCompileInput(this.result?.input, input)) return Promise.resolve(this.result.blob)
    const pending = new Promise((resolve, reject) => this.waiters.push({ resolve, reject, fresh }))
    this.failure = null
    this.schedule()
    return pending
  }

  get freshRequested() { return this.waiters.some(waiter => waiter.fresh) }

  async run() {
    if (this.active || this.disposed || this.input.blocked) return
    this.clearTimer(this.timer)
    const input = this.input
    const job = { input, controller: new AbortController(), fresh: this.freshRequested }
    this.active = job
    this.failure = null
    this.lastStarted = this.now()
    this.publish()
    try {
      const blob = await this.compile(input.source, input.images, job.controller.signal, input.assets, job.fresh)
      if (job.controller.signal.aborted || this.disposed || input.id !== this.input.id) return
      const current = sameCompileInput(input, this.input)
      // Keep an already correct preview after undo, or while the latest export
      // is queued. An explicit refresh also supersedes a cache-eligible job.
      if (!current && this.result && (this.waiters.length || sameCompileInput(this.result.input, this.input))) return
      if (!job.fresh && this.freshRequested) return
      this.result = { input, blob }
      if (current) {
        this.dirtySince = null
        for (const waiter of this.waiters.splice(0)) waiter.resolve(blob)
      } else {
        // Only the latest revision remains pending; typing does not restart the active job.
        this.dirtySince = this.lastChanged
      }
    } catch (error) {
      if (!job.controller.signal.aborted && !this.disposed && input.id === this.input.id) {
        if (sameCompileInput(input, this.input) && (job.fresh || !this.freshRequested)) {
          this.failure = { error }
          this.rejectWaiters(error)
        }
      }
    } finally {
      this.active = null
      if (this.waiters.length && !this.freshRequested && sameCompileInput(this.result?.input, this.input)) {
        for (const waiter of this.waiters.splice(0)) waiter.resolve(this.result.blob)
      }
      this.publish()
      this.schedule()
    }
  }

  rejectWaiters(error) { for (const waiter of this.waiters.splice(0)) waiter.reject(error) }

  // A kept PDF that matches the current input: shown as up to date, no compile.
  receiveCached(input, blob) {
    if (this.disposed || this.active || !sameCompileInput(this.input, input)) return false
    this.result = { input, blob, cached: true }
    this.failure = null; this.dirtySince = null
    this.clearTimer(this.timer)
    for (const waiter of this.waiters.splice(0)) waiter.resolve(blob)
    this.publish()
    return true
  }

  // Shows a PDF from an earlier revision (the last session) until the next
  // compile. It never counts as current, so the pane reports pending changes.
  receiveStale(blob) {
    if (this.disposed || this.active || this.result || !this.input) return false
    this.result = { input: { ...this.input, source: null }, blob, cached: true }
    this.publish()
    this.schedule()
    return true
  }

  dispose() {
    this.disposed = true
    this.clearTimer(this.timer)
    this.active?.controller.abort()
    this.rejectWaiters(cancelled())
    this.published = null
  }
}
