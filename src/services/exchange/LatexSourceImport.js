import { MAX_LATEX_SOURCE_BYTES } from '../document/DocumentLimits.js'
import { isValidDocument } from '../document/DocumentData.js'
import { isValidBase64, matchesImageSignature } from '../workspace/ProjectAssets.js'
import { imageValue, storedFile } from '../workspace/StoredFiles.js'
import { importWordAst } from './WordImport.js'
import { plain } from './PandocAst.js'
import { abstractDefinition } from '../latex/DocumentLatex.js'
import { highlightDefinition, strikethroughDefinition } from '../latex/LatexNodeSerializer.js'
import { keepUnchangedBlocks, readableLatex, restoreKeptBlocks } from '../latex/LatexReadback.js'

const definitions = { abstract: abstractDefinition, highlight: highlightDefinition, strike: strikethroughDefinition }

function sourceImageKey(value) {
  return String(value || '').replace(/\\/gu, '/').replace(/^\.\//u, '').replace(/\?.*$/u, '').toLowerCase()
}

function latexMetadataText(value) {
  if (!value || typeof value !== 'object') return null
  if (typeof value.c === 'string') return value.c.trim()
  if (!Array.isArray(value.c)) return ''
  if (value.t === 'MetaList') return value.c.map(latexMetadataText).filter(Boolean).join('; ')
  if (value.t === 'MetaBlocks') return value.c.map(block => plain([block])).filter(Boolean).join('\n\n').trim()
  return plain(value.c).trim()
}

function hydrateLatexImages(value, knownImages) {
  if (Array.isArray(value)) {
    value.forEach(item => hydrateLatexImages(item, knownImages))
    return
  }
  if (!value || typeof value !== 'object') return
  if (value.t === 'Image' && Array.isArray(value.c) && Array.isArray(value.c[2])) {
    const target = value.c[2][0]
    if (typeof target === 'string' && target && !/^data:image\//i.test(target) && !storedFile(target)) {
      const normalized = sourceImageKey(target)
      const image = knownImages.get(normalized) || knownImages.get(normalized.split('/').pop())
      value.c[2][0] = image || ''
    }
  }
  Object.values(value).forEach(item => hydrateLatexImages(item, knownImages))
}

/** `blocks` are the draft's own blocks (toLatex().sourceBlocks); the ones still unchanged in `source` come back as they were. */
export async function readLatexSource(source, editorImages = [], assets = [], blocks = []) {
  const { source: marked, kept } = keepUnchangedBlocks(String(source ?? ''), blocks)
  if (kept.length) {
    const result = await parseLatexSource(marked, editorImages, assets)
    const document = restoreKeptBlocks(result.document, kept)
    if (document && isValidDocument(document)) return { ...result, document }
  }
  return parseLatexSource(source, editorImages, assets)
}

async function parseLatexSource(rawSource, editorImages, assets) {
  const source = typeof rawSource === 'string' ? readableLatex(rawSource, definitions) : rawSource
  if (typeof source !== 'string' || !source.trim() || new TextEncoder().encode(source).length > MAX_LATEX_SOURCE_BYTES) {
    throw new Error('Mã LaTeX vượt 800 KB hoặc không hợp lệ.')
  }
  let ast
  if (window.desktopAPI?.parseLatexSource) {
    ({ ast } = await window.desktopAPI.parseLatexSource(source))
  } else {
    const response = await fetch('/api/latex/parse', {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
      body: source,
    })
    if (!response.ok) {
      const result = await response.json().catch(() => ({}))
      throw new Error(result.error || `Không đọc được mã LaTeX (HTTP ${response.status}).`)
    }
    ast = await response.json()
  }
  const knownImages = new Map()
  const imageAliases = []
  for (const file of [...editorImages, ...assets]) {
    const filename = String(file?.filename || '')
    const mime = /\.png$/i.test(filename) ? 'png' : /\.jpe?g$/i.test(filename) ? 'jpeg' : ''
    const data = file?.data
    if (!mime || !isValidBase64(data) || !matchesImageSignature(mime, data)) continue
    const image = imageValue(mime, data)
    const path = sourceImageKey(filename)
    knownImages.set(path, image)
    imageAliases.push({ path, image })
  }
  // Exact project paths take priority over aliases. A nested figures/plot.png
  // must not overwrite a root plot.png merely because their basenames match.
  for (const { path, image } of imageAliases) {
    const basename = path.split('/').pop()
    // \includegraphics{figures/plot} usually omits the extension; the first matching file wins.
    for (const key of [basename, path.replace(/\.(?:png|jpe?g)$/u, ''), basename.replace(/\.(?:png|jpe?g)$/u, '')]) if (!knownImages.has(key)) knownImages.set(key, image)
  }
  hydrateLatexImages(ast, knownImages)
  const result = await importWordAst(ast)
  // Template commands Pandoc skips leave empty paragraphs behind.
  const content = result.document.content.filter(node => node.type !== 'paragraph' || node.content?.length)
  if (content.length) result.document.content = content
  const meta = ast?.meta || {}
  return {
    ...result,
    title: latexMetadataText(meta.title) || '',
    metadata: {
      author: latexMetadataText(meta.author) ?? '',
      date: latexMetadataText(meta.date) ?? '',
      abstract: latexMetadataText(meta.abstract) ?? '',
      abstractEnabled: Object.hasOwn(meta, 'abstract'),
    },
  }
}
