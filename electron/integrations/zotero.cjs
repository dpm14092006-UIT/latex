const PAGE = 15
const SCAN_PAGE = 100
const MAX_SCAN_ITEMS = 10_000
const MAX_RESPONSE = 2 * 1024 * 1024
const FACET_LIMIT = 1000
const CACHE_TTL = 2 * 60 * 1000
const fields = ['title','type','author','editor','issued','DOI','ISBN','URL','publisher','issue','volume','page','container-title']
let facetsCache = null
const identifierCache = new Map()

async function readJson(response) {
  const chunks = []
  let bytes = 0
  for await (const chunk of response.body) {
    bytes += chunk.length
    if (bytes > MAX_RESPONSE) throw new Error('Kết quả Zotero quá lớn. Hãy thu hẹp từ khóa.')
    chunks.push(chunk)
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')) }
  catch { throw new Error('Zotero không trả về JSON hợp lệ.') }
}

async function requestJson(url, request) {
  const signal = AbortSignal.timeout(8000)
  const response = await request(url, { signal, redirect: 'error', credentials: 'omit', headers: { 'Zotero-API-Version': '3' } })
  if (!response.ok) {
    await response.body?.cancel()
    if (response.status === 403) throw new Error('Trong Zotero, mở Settings → Advanced và cho phép ứng dụng trên máy kết nối với Zotero.')
    throw new Error('Zotero trả về lỗi HTTP ' + response.status + '. Hãy kiểm tra phiên bản Zotero trên máy.')
  }
  return { data: await readJson(response), headers: response.headers }
}

function rowsFrom(data) {
  const rows = Array.isArray(data) ? data : data?.items
  if (!Array.isArray(rows)) throw new Error('Không đọc được kết quả Zotero.')
  return rows
}

function cslItems(data) {
  return rowsFrom(data).filter(item => typeof item?.title === 'string' && item.title.trim())
    .map(item => Object.fromEntries(fields.filter(key => Object.hasOwn(item, key)).map(key => [key, item[key]])))
}

function zoteroUrl(path) { return new URL('http://127.0.0.1:23119/api/users/0/' + path) }

function cleanCollection(row) {
  const data = row?.data || row
  if (typeof data?.key !== 'string' || !/^[A-Z0-9]{8}$/u.test(data.key) || typeof data?.name !== 'string') return null
  return { key: data.key, name: data.name.slice(0, 200), parentCollection: typeof data.parentCollection === 'string' ? data.parentCollection : '' }
}

function cleanTag(row) {
  const data = row?.data || row
  const tag = typeof data?.tag === 'string' ? data.tag : ''
  return tag.trim() && tag.length <= 200 ? tag : null
}

async function loadFacets(request) {
  if (facetsCache && facetsCache.expiresAt > Date.now()) return facetsCache.value
  const collectionUrl = zoteroUrl('collections')
  collectionUrl.searchParams.set('format', 'json')
  collectionUrl.searchParams.set('limit', String(FACET_LIMIT))
  const tagUrl = zoteroUrl('tags')
  tagUrl.searchParams.set('format', 'json')
  tagUrl.searchParams.set('limit', String(FACET_LIMIT))
  const [collectionsResponse, tagsResponse] = await Promise.all([requestJson(collectionUrl, request), requestJson(tagUrl, request)])
  const collections = rowsFrom(collectionsResponse.data).map(cleanCollection).filter(Boolean)
  const tags = [...new Set(rowsFrom(tagsResponse.data).map(cleanTag).filter(Boolean))].sort((a,b) => a.localeCompare(b,'vi'))
  const value = { collections, tags }
  facetsCache = { value, expiresAt: Date.now() + CACHE_TTL }
  return value
}

function itemUrl(collectionKey, start, limit) {
  const path = collectionKey ? `collections/${collectionKey}/items/top` : 'items/top'
  const url = zoteroUrl(path)
  url.searchParams.set('format', 'csljson')
  url.searchParams.set('limit', String(limit))
  url.searchParams.set('start', String(start))
  url.searchParams.set('itemType', '-attachment || note || annotation')
  return url
}

function normalizeDoi(value) {
  return String(value || '').trim().replace(/^https?:\/\/(?:dx\.)?doi\.org\//iu,'').replace(/^doi\s*:\s*/iu,'').replace(/[\s.,;]+$/u,'').toLocaleLowerCase('en')
}

function normalizeIsbn(value) { return String(value || '').replace(/^isbn\s*:\s*/iu,'').replace(/[^0-9x]/giu,'').toLocaleUpperCase('en') }

function matchesIdentifier(item, field, query) {
  if (field === 'doi') return normalizeDoi(item.DOI).includes(normalizeDoi(query))
  const wanted = normalizeIsbn(query)
  const values = Array.isArray(item.ISBN) ? item.ISBN : [item.ISBN]
  return values.some(value => normalizeIsbn(value).includes(wanted))
}

async function searchIdentifier({ query, collectionKey, tag, field }, request) {
  const key = [field, collectionKey, tag.toLocaleLowerCase('vi'), query.toLocaleLowerCase('vi')].join('\u0000')
  const cached = identifierCache.get(key)
  if (cached && cached.expiresAt > Date.now()) return cached.items
  const items = []
  let start = 0
  let total = Infinity
  while (start < total) {
    const url = itemUrl(collectionKey, start, SCAN_PAGE)
    if (tag) url.searchParams.set('tag', tag)
    const { data, headers } = await requestJson(url, request)
    // Zotero pages by raw rows; cslItems() leaves out the ones without a title.
    const rows = rowsFrom(data).length
    const totalHeader = headers.get('Total-Results')
    if (totalHeader !== null && Number.isFinite(Number(totalHeader))) total = Number(totalHeader)
    if (start + rows > MAX_SCAN_ITEMS || (start + rows >= MAX_SCAN_ITEMS && start + rows < total)) {
      throw new Error('Thư viện Zotero quá lớn để dò DOI/ISBN một lần. Hãy chọn một bộ sưu tập hoặc nhãn hẹp hơn.')
    }
    items.push(...cslItems(data).filter(item => matchesIdentifier(item, field, query)))
    if (rows < SCAN_PAGE) break
    start += rows
  }
  if (identifierCache.size >= 20) identifierCache.delete(identifierCache.keys().next().value)
  identifierCache.set(key, { items, expiresAt: Date.now() + CACHE_TTL })
  return items
}

// Use a fixed loopback origin and no redirects. Never forward document data,
// credentials, a search URL or arbitrary request headers from the renderer.
async function searchZotero({ query = '', start = 0, collectionKey = '', tag = '', searchField = 'titleCreator' } = {}, request = fetch) {
  if (typeof query !== 'string' || query.length > 200 || !Number.isSafeInteger(start) || start < 0 || start > 1_000_000 ||
      typeof collectionKey !== 'string' || (collectionKey && !/^[A-Z0-9]{8}$/u.test(collectionKey)) ||
      typeof tag !== 'string' || tag.length > 200 || !['titleCreator','doi','isbn'].includes(searchField)) {
    throw new Error('Thông tin tìm kiếm Zotero không hợp lệ.')
  }
  const trimmed = query.trim()
  if (searchField !== 'titleCreator' && !trimmed) throw new Error('Nhập DOI hoặc ISBN cần tìm.')
  if (searchField === 'doi' && !normalizeDoi(trimmed)) throw new Error('Nhập DOI hợp lệ cần tìm.')
  if (searchField === 'isbn' && !normalizeIsbn(trimmed)) throw new Error('Nhập ISBN hợp lệ cần tìm.')
  try {
    const facets = await loadFacets(request)
    if (searchField === 'doi' || searchField === 'isbn') {
      const matches = await searchIdentifier({ query: trimmed, collectionKey, tag, field: searchField }, request)
      return { items: matches.slice(start, start + PAGE), previous: start ? Math.max(0,start-PAGE) : null,
        next: start + PAGE < matches.length ? start + PAGE : null, ...facets }
    }
    const url = itemUrl(collectionKey, start, PAGE + 1)
    url.searchParams.set('qmode', 'titleCreatorYear')
    if (trimmed) url.searchParams.set('q', trimmed)
    if (tag) url.searchParams.set('tag', tag)
    const { data, headers } = await requestJson(url, request)
    const rows = rowsFrom(data)
    const total = Number(headers.get('Total-Results'))
    const more = rows.length > PAGE || (Number.isFinite(total) && start + rows.length < total)
    return { items: cslItems(rows.slice(0, PAGE)), previous: start ? Math.max(0, start - PAGE) : null,
      next: more ? start + PAGE : null, ...facets }
  } catch (error) {
    if (error?.name === 'TimeoutError' || error?.name === 'AbortError') throw new Error('Zotero không phản hồi kịp. Vui lòng thử lại.', { cause: error })
    if (error instanceof TypeError) throw new Error('Không kết nối được Zotero. Mở Zotero trên máy và bật Local API trong Settings → Advanced.', { cause: error })
    throw error
  }
}

module.exports = { searchZotero }
