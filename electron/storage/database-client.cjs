const { spawn } = require('node:child_process')

const EXIT_TIMEOUT_MS = 5000

const stopped = cause => Object.assign(new Error('Tiến trình lưu dữ liệu đã dừng.', { cause }), { kind: 'stopped' })

// Talks to the store program (rust/crates/store) over its standard input and
// output. src/service.rs there describes the format. The program is started for
// the first request and again after it stopped; answers come in order.
function createDatabaseClient({ executable, folder, spawnProcess = spawn }) {
  let session = null

  function start() {
    const child = spawnProcess(executable, [], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
    const current = { child, waiting: [], chunks: [], length: 0, body: [], header: false, open: null, ended: false, exited: null }
    current.exited = new Promise(resolve => {
      const stop = cause => {
        if (session === current) session = null
        current.ended = true
        for (const { reject } of current.waiting.splice(0)) reject(stopped(cause))
        resolve()
      }
      child.once('error', stop)
      // 'close' comes after the last output, 'exit' may come before it.
      child.once('close', code => stop(code ? new Error(`Mã thoát ${code}`) : undefined))
    })
    child.stdin.on('error', () => {}) // The exit above reports it.
    child.stderr.on('data', text => console.error('Kho dữ liệu:', String(text).trim()))
    child.stdout.on('data', chunk => {
      current.chunks.push(chunk)
      current.length += chunk.length
      while (readFrame(current));
    })
    return current
  }

  function send(current, header, body) {
    return new Promise((resolve, reject) => {
      if (current.ended) { reject(stopped()); return }
      current.waiting.push({ resolve, reject })
      const text = Buffer.from(JSON.stringify(header))
      const lengths = Buffer.alloc(8)
      lengths.writeUInt32LE(text.length, 0)
      lengths.writeUInt32LE(body.length, 4)
      current.child.stdin.write(Buffer.concat([lengths, text]))
      if (body.length) current.child.stdin.write(body)
    })
  }

  // The answer to opening tells what was found; it is given once per process.
  // `check` opens again and reads every page, after a read that found damage.
  function open(check = false) {
    session ??= start()
    const current = session
    if (check) current.open = null
    current.open ??= send(current, { action: 'open', folder, check }, Buffer.alloc(0)).catch(error => {
      current.open = null // The next request tries again.
      throw error
    })
    return current.open.then(({ value }) => value)
  }

  async function request(header, body = Buffer.alloc(0)) {
    session ??= start()
    const current = session
    await open()
    return send(current, header, body)
  }

  async function close({ exportForOlder = true } = {}) {
    const current = session
    if (!current) return
    // EOF still checkpoints the database, but must not overwrite a newer fallback file.
    try { if (current.open && exportForOlder) await request({ action: 'close' }) } finally {
      current.child.stdin.end()
      const timer = setTimeout(() => current.child.kill(), EXIT_TIMEOUT_MS)
      await current.exited
      clearTimeout(timer)
    }
  }

  return { open, request, close }
}

// Takes `size` bytes from the front, or nothing if they have not all arrived.
function take(current, size) {
  if (current.length < size) return null
  if (current.chunks.length > 1 && current.chunks[0].length < size) current.chunks = [Buffer.concat(current.chunks)]
  const [first] = current.chunks
  if (first.length === size) current.chunks.shift()
  else current.chunks[0] = first.subarray(size)
  current.length -= size
  return first.subarray(0, size)
}

function readFrame(current) {
  if (current.size === undefined) {
    const length = take(current, 4)
    if (!length) return false
    current.size = length.readUInt32LE(0)
    if (current.size === 0) { // The body ended; the header follows.
      current.header = true
      current.size = undefined
      return true
    }
  }
  const bytes = take(current, current.size)
  if (!bytes) return false
  current.size = undefined
  if (!current.header) { current.body.push(bytes); return true }
  const answer = JSON.parse(bytes.toString('utf8'))
  const body = Buffer.concat(current.body)
  current.header = false
  current.body = []
  const { resolve, reject } = current.waiting.shift()
  if (answer.error) reject(Object.assign(new Error(answer.error.message), { kind: answer.error.kind }))
  else resolve({ value: answer.ok, body })
  return true
}

module.exports = { createDatabaseClient }
