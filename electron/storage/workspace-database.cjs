const { hasTransientWorkspaceReadFailure } = require('./recovery-journal.cjs')

const NAMED_FILE = /"(?:picture|file):[0-9a-f]{64}"/

// The workspace in the database, with the JSON files as the way out: if the
// store program cannot run, the app loads and saves as older versions do, and
// the database takes those changes over the next time it opens.
function createWorkspaceDatabase({ client, files, journal }) {
  let active = false
  let told = null
  let writes = Promise.resolve()

  async function loadFiles() {
    let workspace
    try { workspace = await files.load() } catch (error) {
      if (hasTransientWorkspaceReadFailure(error)) throw error
      const recovered = await journal.recover(null)
      if (!recovered) throw error
      return { ...recovered, recoveryMessage: `${recovered.recoveryMessage} Bản dữ liệu chính không đọc được và được giữ nguyên để kiểm tra.` }
    }
    return journal.recover(workspace)
  }

  async function read() {
    const found = await client.open()
    return { found, ...await client.request({ action: 'load' }) }
  }

  async function load() {
    try {
      const { found, value, body } = await read().catch(error => {
        // A program that just died says nothing about the database.
        if (error.kind === 'stopped') return read()
        throw error
      })
      active = true
      if (value.empty) return null
      const workspace = { ...JSON.parse(body.toString('utf8')), storedFiles: value.files }
      // Said once, not again when the window is reloaded.
      const recoveryMessage = found === told ? '' : messageFor(found)
      told = found
      return recoveryMessage ? { ...workspace, recoveryMessage } : workspace
    } catch (error) {
      active = false
      // Neither says the files are fine to use instead.
      if (error.kind === 'locked') throw new Error(`Không đọc được dữ liệu vì tệp đang bị khóa; đã dừng ghi để bảo vệ dữ liệu. Đóng phần mềm đang giữ tệp rồi mở lại app. ${error.message}`, { cause: error })
      if (error.kind === 'newer') throw error
      console.error('Không dùng được kho dữ liệu, chuyển sang tệp JSON:', error)
      return loadFiles()
    }
  }

  async function saveNow(text, whole) {
    if (active) {
      try {
        const { value } = await client.request({ action: 'save', whole }, Buffer.from(text, 'utf8'))
        void files.backupIfDue()
        return { saved: true, stored: value.stored }
      } catch (error) {
        if (!whole) {
          if (error.kind !== 'incomplete') console.error('Lưu phần thay đổi không được, sẽ gửi cả không gian làm việc:', error)
          return { saved: false, retry: true }
        }
        console.error('Không lưu được vào kho dữ liệu, chuyển sang tệp JSON:', error)
      }
    } else if (!whole) return { saved: false, retry: true }
    if (NAMED_FILE.test(text)) {
      // Older versions cannot read the names of pictures, so the main file stays
      // as it is. The database takes the journal over when it opens again.
      const { recorded } = await journal.record(JSON.parse(text), { force: true })
      return { saved: recorded }
    }
    await journal.save(JSON.parse(text), value => files.save(value))
    return { saved: true }
  }

  // `text` is the workspace as JSON. Unless `whole`, unchanged documents are
  // only named by their id, and known pictures by their hash.
  function save(text, whole) {
    const pending = writes.then(() => saveNow(text, whole))
    writes = pending.catch(() => {})
    return pending
  }

  /** The bytes of one picture or attached file by its hash, or null. */
  async function readFile(hash) {
    if (!active || !/^[0-9a-f]{64}$/.test(hash)) return null
    try {
      const { value, body } = await client.request({ action: 'read', hash })
      return { mediaType: value.mediaType, bytes: body }
    } catch (error) {
      console.error('Không đọc được tệp trong kho dữ liệu:', error)
      return null
    }
  }

  /** Keeps a file and answers what is known of it, or null when it cannot. */
  async function storeFile(bytes) {
    if (!active) return null
    try { return (await client.request({ action: 'put' }, bytes)).value.file } catch (error) {
      console.error('Không cất được tệp vào kho dữ liệu:', error)
      return null
    }
  }

  /** Files for the compiler, which needs them in base64. */
  function withBytes(files) {
    if (!Array.isArray(files)) return files
    return Promise.all(files.map(async file => {
      const hash = typeof file?.data === 'string' && file.data.length < 80 ? /^file:([0-9a-f]{64})$/.exec(file.data)?.[1] : null
      if (!hash) return file
      const stored = await readFile(hash)
      if (!stored) throw new Error(`Không đọc được tệp ${file.filename} đã lưu trên máy. Hãy thêm lại ảnh hoặc tệp này.`)
      return { ...file, data: stored.bytes.toString('base64') }
    }))
  }

  /** Writes the current state to `path`. False when the files are in use instead. */
  async function exportTo(path) {
    if (!active) return false
    const { value } = await client.request({ action: 'export', path })
    if (!value.written) throw Object.assign(new Error('Chưa có gì để sao lưu.'), { code: 'ENOENT' })
    return true
  }

  async function close() {
    let current
    do { current = writes; await current } while (current !== writes)
    await files.whenIdle()
    await journal.whenIdle()
    await client.close()
  }

  return { load, save, readFile, storeFile, withBytes, exportTo, close }
}

function messageFor({ event, source, aside }) {
  if (event === 'rebuilt') return `Tệp dữ liệu bị hỏng và được giữ riêng với tên ${aside}. Đã khôi phục từ bản gần nhất còn đọc được.`
  if (event === 'updated') return 'Đã lấy các chỉnh sửa mới hơn từ tệp workspace-v1.json hoặc nhật ký. Bản trước đó nằm trong lịch sử phiên bản.'
  if (event === 'moved' && source.from === 'backup') return 'Đã khôi phục từ bản sao lưu gần nhất vì tệp chính không đọc được. Tệp cũ được giữ nguyên.'
  if (event === 'moved' && source.from === 'journal') return 'Đã khôi phục các chỉnh sửa từ nhật ký sau lần lưu gần nhất.'
  return ''
}

module.exports = { createWorkspaceDatabase }
