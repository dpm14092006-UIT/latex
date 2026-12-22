import { downloadBlob } from '../workspace/ArchiveService.js'
import { MAX_DOCUMENT_IMAGE_BYTES } from '../document/DocumentLimits.js'
import { base64ByteLength, isValidBase64, matchesImageSignature } from '../workspace/ProjectAssets.js'
import { normalizeLinkInput } from '../document/RichTextFormats.js'
import { importWordAst, toWordAst } from './WordDocument.js'

function converter() {
  if (!window.desktopAPI?.convertWord) throw new Error('Nhập và xuất Markdown cần ứng dụng desktop có Pandoc.')
  return window.desktopAPI.convertWord
}

function embeddedImage(src) {
  const match = /^data:image\/(png|jpeg);base64,/.exec(src)
  if (!match) return false
  const data = src.slice(match[0].length)
  return base64ByteLength(data) <= MAX_DOCUMENT_IMAGE_BYTES && isValidBase64(data) && matchesImageSignature(match[1], data)
}

// Pandoc returns a fresh object. Never follow links to resolve an image, even
// for relative paths. Keep the readable description and original path as text.
export async function importMarkdownAst(ast) {
  const warnings = new Set()
  function prepare(node, depth = 0) {
    if (!node || typeof node !== 'object') return
    if (depth > 128) throw new Error('Nội dung Markdown lồng quá nhiều cấp.')
    if (node.t === 'Image' || node.t === 'Link') {
      const [, caption, [target]] = node.c
      const image = node.t === 'Image'
      if (image ? !embeddedImage(target) : !target || normalizeLinkInput(target) !== target) {
        node.t = 'Span'
        node.c = [['', [], []], [...caption, { t: 'Str', c: /^data:/i.test(target) ? ' [dữ liệu không hỗ trợ]' : ' (' + target + ')' }]]
        warnings.add(image ? 'Ảnh ngoài hoặc không hỗ trợ được giữ dưới dạng mô tả, không tải ảnh.' : 'Liên kết không hỗ trợ được giữ dưới dạng văn bản.')
      }
    }
    if (node.t === 'Header' && node.c[0] > 3) warnings.add('Tiêu đề cấp 4–6 được chuyển thành cấp 3.')
    for (const child of Object.values(node)) prepare(child, depth + 1)
  }
  prepare(ast.blocks)
  const result = await importWordAst(ast, { deduplicateTableHeader: false })
  return { document: result.document, warnings: [...warnings, ...result.warnings.map(w => w.replace('Word', 'Markdown'))] }
}

// The Pandoc dialect keeps metadata blocks as visible text, so title, author
// and date travel in a small front matter block handled here. Any block with
// other keys or YAML syntax is left alone and stays readable in the document.
const FRONT_MATTER_KEYS = ['title', 'author', 'date']

export function frontMatter(title, settings = {}) {
  const values = { title, author: settings.author, date: settings.date }
  const lines = FRONT_MATTER_KEYS
    .filter(key => typeof values[key] === 'string' && values[key].trim())
    .map(key => `${key}: ${JSON.stringify(values[key].trim())}`)
  return lines.length ? `---\n${lines.join('\n')}\n---\n\n` : ''
}

export function splitFrontMatter(input) {
  const unchanged = { body: input, metadata: {} }
  const match = /^\uFEFF?---[ \t]*\r?\n([\s\S]{0,20000}?)\r?\n---[ \t]*(?:\r?\n|$)/u.exec(input)
  if (!match) return unchanged
  const metadata = {}
  for (const line of match[1].split(/\r?\n/u)) {
    const [, key, raw] = /^([a-z]+):[ \t]+(.+?)[ \t]*$/u.exec(line) || []
    if (!FRONT_MATTER_KEYS.includes(key) || Object.hasOwn(metadata, key)) return unchanged
    if (raw.startsWith('"')) {
      try { metadata[key] = JSON.parse(raw) } catch { return unchanged }
    } else if (/^[\p{L}\p{N}]/u.test(raw) && !/: | #/u.test(raw)) metadata[key] = raw
    else return unchanged
  }
  return { body: input.slice(match[0].length), metadata }
}

export async function readMarkdown(file) {
  if (!file || file.size > 32 * 1024 * 1024) throw new Error('Tệp Markdown vượt giới hạn 32 MB.')
  let text
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()) }
  catch { throw new Error('Không đọc được Markdown. Hãy lưu tệp ở dạng UTF-8.') }
  if (!text.trim() || text.includes('\0')) throw new Error('Tệp Markdown trống hoặc không hợp lệ.')
  const { body, metadata } = splitFrontMatter(text)
  if (!body.trim()) return { document: { type: 'doc', content: [{ type: 'paragraph' }] }, warnings: [], metadata }
  const { ast } = await converter()('markdown-import', body)
  return { ...await importMarkdownAst(ast), metadata }
}

export function markdownAst(doc, title, settings, template) {
  const ast = toWordAst(doc, title, settings, template)
  delete ast._bibliography
  delete ast._citationStyle
  ast.meta = {}
  return ast
}

export async function writeMarkdown(doc, title, settings, template) {
  const { bytes } = await converter()('markdown-export', markdownAst(doc, title, settings, template))
  if (!bytes?.length) throw new Error('Không có nội dung để xuất Markdown.')
  const name = String(title || 'tai-lieu').replace(/[<>:"/\\|?*\p{Cc}]/gu, '-')
  const body = new TextDecoder().decode(bytes).replace(/\r\n/gu, '\n')
  downloadBlob(new Blob([frontMatter(title, settings) + body], { type: 'text/markdown;charset=utf-8' }), name + '.md')
}
