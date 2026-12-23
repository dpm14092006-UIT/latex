// Optional PDF reader that keeps formulas and tables. It is MinerU
// (github.com/opendatalab/MinerU), installed on request into its own folder and
// run as a separate offline process; the app does not ship any of it.
const { spawn } = require('node:child_process')
const { createHash } = require('node:crypto')
const { existsSync } = require('node:fs')
const { mkdir, mkdtemp, readFile, readdir, rename, rm, stat, statfs, writeFile } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { basename, join } = require('node:path')

const ENGINE = 'mineru-4.4.6'
const PYTHON = '3.12'
const MAX_PDF_BYTES = 50 * 1024 * 1024
const MAX_RESULT_BYTES = 200 * 1024 * 1024
const NEEDED_BYTES = 2.5 * 1024 ** 3
const MODEL_BYTES = 859_000_000
// Measured at about 10 seconds a page on a 16-thread CPU.
const SECONDS_PER_PAGE = 10
const LONG_PDF_PAGES = 30
const STEPS = { 'Layout Predict': 'bố cục', 'MFR Predict': 'công thức', 'OCR-det': 'chữ', 'OCR-rec': 'chữ' }

const cancelled = () => Object.assign(new Error('Đã hủy đọc PDF.'), { cancelled: true })

async function folderBytes(directory) {
  const entries = await readdir(directory, { recursive: true, withFileTypes: true }).catch(() => [])
  const sizes = await Promise.all(entries.filter(entry => entry.isFile()).map(entry => stat(join(entry.parentPath, entry.name)).then(info => info.size, () => 0)))
  return sizes.reduce((sum, size) => sum + size, 0)
}

// `ask({ message, detail, buttons })` resolves to the index of the chosen button; the last one cancels.
function createPdfEngine({
  directory, fetch, ask, onProgress = () => {}, temporary = tmpdir(), env = process.env, arch = process.arch, platformName = process.platform,
  platform = process.platform === 'win32' ? require('../platform/win/pdf-engine.cjs') : require('../platform/mac/pdf-engine.cjs'),
  freeBytes = async path => { const disk = await statfs(path); return disk.bavail * disk.bsize },
  idleMs = { install: 30 * 60_000, convert: 15 * 60_000 },
}) {
  const root = join(directory, ENGINE)
  const venv = join(root, 'venv')
  const home = join(root, 'home')
  const work = join(root, 'tmp')
  const uvPath = join(root, basename(platform.uv[arch]?.member || 'uv'))
  const { python, kit } = platform.scripts(venv)
  const readyPath = join(root, 'ready.json')
  let controller = null, running = Promise.resolve()

  const ready = () => existsSync(readyPath) && existsSync(kit)

  // Settings the user has for their own Python, uv or MinerU must not reach this copy.
  function childEnvironment(extra) {
    const clean = Object.fromEntries(Object.entries(env).filter(([name]) => !/^(?:PYTHON|UV_|PIP_|MINERU_|HF_|HUGGINGFACE_|VIRTUAL_ENV|CONDA_)/iu.test(name)))
    return {
      ...clean, PYTHONUTF8: '1', PYTHONNOUSERSITE: '1',
      MINERU_HOME: home, MINERU_TELEMETRY_DISABLED: '1', MINERU_UPDATE_CHECK_ENABLED: 'false',
      MINERU_DEVICE_MODE: 'cpu', MINERU_MODEL_ONNX_DEVICE: 'cpu', MINERU_MODEL_SMALL_BACKEND: 'onnx',
      HF_HOME: join(root, 'hf'), HF_HUB_DISABLE_TELEMETRY: '1', ...extra,
    }
  }

  function run(command, args, { signal, cwd = root, idle, extra = {}, onOutput = () => {} }) {
    return new Promise((resolve, reject) => {
      if (signal.aborted) return reject(cancelled())
      const child = spawn(command, args, { ...platform.spawnOptions, cwd, env: childEnvironment(extra), stdio: ['ignore', 'pipe', 'pipe'] })
      let tail = '', failure = null, timer
      const stop = error => { failure ||= error; platform.killTree(child) }
      const abort = () => stop(cancelled())
      const wait = () => { clearTimeout(timer); timer = setTimeout(() => stop(new Error('Bộ đọc PDF không phản hồi nên đã được dừng.')), idle) }
      const read = chunk => { wait(); const text = chunk.toString('utf8'); tail = (tail + text).slice(-4000); onOutput(text) }
      const finish = error => { clearTimeout(timer); signal.removeEventListener('abort', abort); if (error) reject(error); else resolve() }
      signal.addEventListener('abort', abort, { once: true })
      child.stdout.on('data', read)
      child.stderr.on('data', read)
      child.once('error', error => finish(failure || error))
      child.once('close', code => {
        if (code && !failure) console.error(`${basename(command)} ${args[0]} (${code}):\n${tail}`)
        finish(failure || (code ? new Error(`${basename(command)} kết thúc với mã ${code}.`) : null))
      })
      wait()
    })
  }

  async function installUv(signal) {
    if (existsSync(uvPath)) return
    const source = platform.uv[arch]
    let response, bytes
    try {
      response = await fetch(source.url, { signal: AbortSignal.any([signal, AbortSignal.timeout(idleMs.install)]) })
      if (response.ok) bytes = Buffer.from(await response.arrayBuffer())
    } catch (error) { throw new Error('Không tải được công cụ cài đặt. Kiểm tra mạng rồi thử lại.', { cause: error }) }
    if (!bytes) throw new Error(`Không tải được công cụ cài đặt (HTTP ${response.status}).`)
    if (createHash('sha256').update(bytes).digest('hex') !== source.sha256) throw new Error('Công cụ cài đặt tải về không đúng mã kiểm tra.')
    const folder = await mkdtemp(join(work, 'uv-'))
    await writeFile(join(folder, 'archive'), bytes)
    await run(platform.tar, ['-xf', 'archive', source.member], { signal, cwd: folder, idle: idleMs.install })
    await rename(join(folder, source.member), uvPath)
  }

  // Every step can be repeated, so a cancelled or failed install continues where it stopped.
  async function install(signal) {
    const step = (number, text) => onProgress(`Đang cài bộ đọc PDF, bước ${number}/3: ${text}`)
    await mkdir(work, { recursive: true })
    const extra = {
      TMP: work, TEMP: work, TMPDIR: work, UV_NO_CONFIG: '1', UV_NO_CACHE: '1', UV_HTTP_TIMEOUT: '120',
      UV_PYTHON_INSTALL_DIR: join(root, 'python'), UV_PYTHON_PREFERENCE: 'only-managed', UV_PYTHON_INSTALL_REGISTRY: '0', UV_PYTHON_INSTALL_BIN: '0',
    }
    const options = { signal, idle: idleMs.install, extra }
    const packagesPath = join(root, 'packages.json')
    try {
      if (await freeBytes(root) < NEEDED_BYTES) throw new Error('Ổ đĩa cần còn trống ít nhất 2,5 GB để cài bộ đọc PDF.')
      if (!existsSync(packagesPath) || !existsSync(kit)) {
        step(1, 'tải Python riêng…')
        await installUv(signal)
        await run(uvPath, ['venv', '--clear', '--python', PYTHON, venv], options)
        step(2, 'tải thư viện nhận dạng…')
        // uv cannot read inside the app archive.
        const lock = join(work, 'requirements.txt')
        await writeFile(lock, await readFile(join(__dirname, 'pdf-engine', `${platformName}-${arch}.txt`)))
        await run(uvPath, ['pip', 'install', '--python', python, '--no-deps', '--require-hashes', '--only-binary', ':all:', '--no-binary', 'jieba', '-r', lock], options)
        await writeFile(packagesPath, JSON.stringify({ engine: ENGINE }))
      }
      const report = async () => step(3, `tải mô hình nhận dạng, ${Math.min(99, Math.round(await folderBytes(home) / MODEL_BYTES * 100))}%…`)
      await report()
      const timer = setInterval(report, 3000)
      try { await run(kit, ['models', 'download', '--tier', 'basic', '--small-backend', 'onnx', '--source', 'huggingface'], options) } finally { clearInterval(timer) }
      await writeFile(readyPath, JSON.stringify({ engine: ENGINE }))
    } finally { await rm(work, { recursive: true, force: true }).catch(() => {}) }
  }

  async function convert(bytes, signal) {
    const folder = await mkdtemp(join(temporary, 'vietlatex-pdf-engine-'))
    try {
      const input = join(folder, 'input.pdf'), output = join(folder, 'result.json')
      await writeFile(input, bytes)
      onProgress('Đang đọc PDF: chuẩn bị…')
      await run(kit, ['parse', input, '-o', output, '-f', 'middle_json', '--tier', 'basic'], {
        signal, cwd: folder, idle: idleMs.convert,
        extra: { TMP: folder, TEMP: folder, TMPDIR: folder, MINERU_MODEL_SOURCE: 'local', HF_HUB_OFFLINE: '1' },
        onOutput: text => {
          const [, name, done, total] = [...text.matchAll(/(Layout Predict|MFR Predict|OCR-det|OCR-rec):[^\r\n]*?(\d+)\/(\d+) \[/gu)].at(-1) || []
          if (name) onProgress(`Đang đọc PDF: nhận dạng ${STEPS[name]} ${done}/${total}…`)
        },
      })
      if ((await stat(output)).size > MAX_RESULT_BYTES) throw new Error('Kết quả đọc PDF quá lớn.')
      const result = JSON.parse(await readFile(output, 'utf8'), (key, value) => key === 'image_base64' ? undefined : value)
      if (!Array.isArray(result?.pages)) throw new Error('Kết quả đọc PDF không đúng định dạng.')
      return result.pages.map((page, index) => ({ page_idx: Number.isSafeInteger(page?.page_idx) ? page.page_idx : index, blocks: page?.blocks }))
    } finally { await rm(folder, { recursive: true, force: true, maxRetries: 5 }).catch(() => {}) }
  }

  async function chooseReader(pages) {
    if (!ready()) return ask({
      message: 'Cài bộ đọc PDF để giữ công thức và bảng?',
      detail: 'Ứng dụng sẽ tải khoảng 1 GB (MinerU, phần mềm mã nguồn mở có giấy phép riêng) và dùng khoảng 1,3 GB ổ đĩa. Chỉ cần cài một lần. Sau đó PDF được đọc ngay trên máy này, không gửi đi đâu.\n\nNếu chỉ lấy chữ, công thức và bảng sẽ thành chữ thường.',
      buttons: ['Cài và đọc đầy đủ', 'Chỉ lấy chữ', 'Hủy'],
    })
    if (pages <= LONG_PDF_PAGES) return 0
    return ask({
      message: `PDF có ${pages} trang, đọc đầy đủ mất khoảng ${Math.ceil(pages * SECONDS_PER_PAGE / 60)} phút hoặc hơn.`,
      detail: 'Bạn vẫn soạn thảo được trong lúc chờ và có thể hủy trong menu Tệp → Nhập.',
      buttons: ['Đọc đầy đủ', 'Chỉ lấy chữ', 'Hủy'],
    })
  }

  // status "text" tells the caller to read the text layer itself; `reason` is set when the engine failed.
  async function read(bytes, pages) {
    if (controller) throw new Error('Đang đọc một PDF khác. Hãy chờ xong hoặc hủy trong menu Tệp → Nhập.')
    if (!platform.uv[arch]) return { status: 'text' }
    const data = Buffer.from(bytes || [])
    if (data.length > MAX_PDF_BYTES || !data.subarray(0, 1024).includes('%PDF-')) throw new Error('Tệp PDF vượt 50 MB hoặc không hợp lệ.')
    const current = controller = new AbortController()
    const task = (async () => {
      const choice = await chooseReader(Number.isSafeInteger(pages) && pages > 0 ? pages : 1)
      if (choice !== 0) return { status: choice === 1 ? 'text' : 'cancelled' }
      if (!ready()) await install(current.signal)
      return { status: 'done', pages: await convert(data, current.signal) }
    })().catch(error => {
      if (error.cancelled || current.signal.aborted) return { status: 'cancelled' }
      console.error('Bộ đọc PDF:', error)
      return { status: 'text', reason: error.message }
    }).finally(() => { controller = null })
    running = task
    return task
  }

  return { read, cancel: () => controller?.abort(), whenIdle: () => running }
}

module.exports = { createPdfEngine }
