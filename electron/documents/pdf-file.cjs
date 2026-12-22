const { rm, writeFile } = require('node:fs/promises')
const { basename } = require('node:path')
const { randomUUID } = require('node:crypto')
const { renameWithRetry } = require('../storage/workspace-store.cjs')

const LOCKED_CODES = new Set(['EBUSY', 'EPERM', 'EACCES'])

// Writes beside the target and swaps it in, so a failed write (full disk,
// removed drive) never leaves a truncated copy of a PDF that was replaced.
async function writePdfFile(filePath, bytes, { rename = renameWithRetry } = {}) {
  const temporary = `${filePath}.${process.pid}.${randomUUID()}.tmp`
  try {
    await writeFile(temporary, Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength), { flag: 'wx' })
    await rename(temporary, filePath)
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => {})
    // A PDF reader (Acrobat on Windows especially) locks the file it shows.
    if (LOCKED_CODES.has(error?.code)) {
      throw new Error(`Không ghi được ${basename(filePath)}: tệp đang mở trong ứng dụng khác hoặc thư mục không cho phép ghi. Hãy đóng tệp rồi lưu lại, hoặc chọn tên khác.`, { cause: error })
    }
    throw error
  }
  return { saved: true, name: basename(filePath) }
}

module.exports = { writePdfFile }
