// Pictures and attached files the store on this computer keeps. A document then
// holds `picture:<sha256>` in place of a data address and an attached file
// `file:<sha256>` in place of base64. Both forms are valid everywhere: a file
// added while the store cannot be used stays in the document itself.
const REFERENCE = /^(?:picture|file):([0-9a-f]{64})$/u
const DATA_IMAGE = /^data:image\/(png|jpeg);base64,(?=[A-Za-z0-9+/=]+$)/u
const known = new Map()
let revision = 0

export const storedFilesRevision = () => revision

/** Takes what the store tells about files: [hash, bytes, media type, width, height]. */
export function rememberFiles(files = []) {
  for (const [hash, bytes, mediaType, width, height] of files) {
    const old = known.get(hash)
    if (!old || old.bytes !== bytes || old.mediaType !== mediaType || old.width !== width || old.height !== height) {
      known.set(hash, { hash, bytes, mediaType, width, height })
      revision += 1
    }
  }
}

/** What is known of the file a value names; undefined for any other value. */
export function storedFile(value) {
  return typeof value === 'string' && value.length < 80 ? known.get(REFERENCE.exec(value)?.[1]) : undefined
}

/** A picture's kind ('png' or 'jpeg') and its content: base64, or the name of a stored file. */
export function imageSource(src) {
  if (typeof src !== 'string') return null
  const file = storedFile(src)
  if (file) return /^image\/(?:png|jpeg)$/u.test(file.mediaType) ? { mime: file.mediaType.slice(6), data: `file:${file.hash}` } : null
  const match = DATA_IMAGE.exec(src)
  return match && { mime: match[1], data: src.slice(match[0].length) }
}

/** The reverse of imageSource. */
export function imageValue(mime, data) {
  const file = storedFile(data)
  return file ? `picture:${file.hash}` : `data:image/${mime};base64,${data}`
}

/** What an <img> can load. */
export function imageAddress(src) {
  const file = storedFile(src)
  return file ? `${globalThis.window?.desktopAPI?.pictures ?? 'vietlatex://bundle/picture/'}${file.hash}` : src || ''
}

// Replaces the values that hold a file, and shares every part without one.
function replaceFiles(value, change, key = '') {
  if (typeof value === 'string') return key === 'src' || key === 'data' ? change(value, key) : value
  if (!value || typeof value !== 'object') return value
  let copy = null
  for (const name of Object.keys(value)) {
    const next = replaceFiles(value[name], change, Array.isArray(value) ? key : name)
    if (next !== value[name]) (copy ??= Array.isArray(value) ? [...value] : { ...value })[name] = next
  }
  return copy || value
}

/**
 * Keeps documents readable whose files the store has lost: the name stays, so
 * the picture is back as soon as the file is.
 */
function rememberLostFiles(workspace) {
  replaceFiles(workspace, value => {
    const hash = REFERENCE.exec(value)?.[1]
    if (hash && !known.has(hash)) rememberFiles([[hash, 0, 'image/png', null, null]])
    return value
  })
  return workspace
}

/** A workspace, version list or backup from the store, and what it told about the files in it. */
export function openStored(value) {
  if (!value?.storedFiles) return value
  const { storedFiles, json, ...rest } = value
  rememberFiles(storedFiles)
  return rememberLostFiles(json ? { ...JSON.parse(new TextDecoder().decode(json)), ...rest } : rest)
}

async function replaceAll(value, wanted, load) {
  const found = new Map()
  replaceFiles(value, (text, key) => { if (wanted(text, key)) found.set(`${key} ${text}`, { text, key }); return text })
  if (!found.size) return value
  for (const [id, item] of found) found.set(id, await load(item.text, item.key))
  return replaceFiles(value, (text, key) => found.get(`${key} ${text}`) ?? text)
}

const toBytes = base64 => Uint8Array.from(atob(base64), char => char.charCodeAt(0))

/** Moves the files inside documents into the store, where it can be used. */
export async function storeFiles(value, api = globalThis.window?.desktopAPI) {
  if (!api?.storeFile) return value
  return replaceAll(value, (text, key) => key === 'src' ? DATA_IMAGE.test(text) : text && !REFERENCE.test(text), async (text, key) => {
    try {
      const image = key === 'src' ? imageSource(text) : null
      const file = await api.storeFile(toBytes(image ? image.data : text))
      if (!file || (image && file[2] !== `image/${image.mime}`)) return text
      rememberFiles([file])
      return `${image ? 'picture' : 'file'}:${file[0]}`
    } catch { return text } // Not base64, or not now: it stays in the document.
  })
}

/** Puts the files themselves back, for whatever leaves this computer's store. */
export async function withFiles(value, api = globalThis.window?.desktopAPI) {
  return replaceAll(value, text => REFERENCE.test(text), async (text, key) => {
    const file = await api?.readFile?.(REFERENCE.exec(text)[1])
    if (!file) throw new Error('Không đọc được một ảnh hoặc tệp kèm theo đã lưu trên máy; chưa xuất để tránh thiếu nội dung.')
    return key === 'src' ? `data:${file.mediaType};base64,${file.data}` : file.data
  })
}
