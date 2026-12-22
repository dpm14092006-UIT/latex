import { useState } from 'react'

const CACHE_KEY = 'latex-zotero-cache-v1'
const MAX_CACHE_CHARS = 3_000_000
const OPTIONAL_FIELDS = [
  ['DOI','DOI'], ['ISBN','ISBN'], ['URL','URL'], ['container-title','Tạp chí / sách'],
  ['publisher','Nhà xuất bản'], ['volume','Tập'], ['issue','Số'], ['page','Trang'], ['editor','Biên tập viên'],
]
const EMPTY_CACHE = { entries: [] }

function readCache() {
  try {
    const cache = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null')
    if (!cache || !Array.isArray(cache.entries)) return EMPTY_CACHE
    return {entries:cache.entries.filter(entry => entry && typeof entry.query === 'string' && Number.isSafeInteger(entry.start) &&
      entry.result && Array.isArray(entry.result.items) && ['titleCreator','doi','isbn'].includes(entry.searchField))}
  } catch { return EMPTY_CACHE }
}

function cacheKey({ query, start, collectionKey, tag, searchField }) {
  return JSON.stringify([query.trim(),start,collectionKey,tag,searchField])
}

function collectionLabel(collection, byKey, seen = new Set()) {
  if (!collection.parentCollection || seen.has(collection.key)) return collection.name
  const parent = byKey.get(collection.parentCollection)
  if (!parent) return collection.name
  seen.add(collection.key)
  return collectionLabel(parent,byKey,seen) + ' / ' + collection.name
}

export default function ZoteroPicker({ busy, onImport }) {
  const [cache,setCache] = useState(readCache)
  const initial = cache.entries[0]
  const [query,setQuery] = useState(() => initial?.query || '')
  const [collectionKey,setCollectionKey] = useState(() => initial?.collectionKey || '')
  const [tag,setTag] = useState(() => initial?.tag || '')
  const [searchField,setSearchField] = useState(() => initial?.searchField || 'titleCreator')
  const [result,setResult] = useState(() => initial ? {...initial.result,cached:true,cachedAt:initial.savedAt} : null)
  const [facets,setFacets] = useState(() => ({collections:initial?.result?.collections || [],tags:initial?.result?.tags || []}))
  const [selected,setSelected] = useState([])
  const [metadata,setMetadata] = useState(() => OPTIONAL_FIELDS.map(([key]) => key))
  const [loading,setLoading] = useState(false)
  const [error,setError] = useState('')
  const [status,setStatus] = useState(() => initial ? 'Đang hiển thị bộ nhớ đệm Zotero đã lưu trên máy.' : '')
  const requestFor = (start = 0) => ({query:query.trim(),start,collectionKey,tag,searchField})
  const hasCachedPage = start => cache.entries.some(entry => cacheKey(entry) === cacheKey(requestFor(start)))

  const search = async (start = 0) => {
    if (loading || busy) return
    const request = requestFor(start)
    setLoading(true)
    setError('')
    setStatus('')
    try {
      const data = await window.desktopAPI.searchZotero(request)
      setSelected([])
      setResult(data)
      setFacets(data)
      const entry = {...request,result:data,savedAt:Date.now()}
      const entries = [entry,...cache.entries.filter(item => cacheKey(item) !== cacheKey(entry))]
      let nextCache = {entries:entries.slice(0,20)}
      while (JSON.stringify(nextCache).length > MAX_CACHE_CHARS && nextCache.entries.length > 1) {
        nextCache = {entries:nextCache.entries.slice(0,-1)}
      }
      setCache(nextCache)
      try { localStorage.setItem(CACHE_KEY,JSON.stringify(nextCache)) } catch { /* Cache is optional when storage is full or disabled. */ }
    } catch (failure) {
      const saved = cache.entries.find(entry => cacheKey(entry) === cacheKey(request))
      if (saved) {
        setSelected([])
        setResult({...saved.result,cached:true,cachedAt:saved.savedAt})
        setFacets(saved.result)
        setStatus('Zotero chưa kết nối. Đang dùng kết quả đã lưu trên máy.')
      } else {
        setResult(null)
        setError(failure.message)
      }
    } finally { setLoading(false) }
  }

  const importSelected = () => {
    const required = ['type','title','author','issued']
    const included = [...required,...metadata]
    const items = selected.map(index => result.items[index]).filter(Boolean).map(item =>
      Object.fromEntries(included.filter(key => Object.hasOwn(item,key)).map(key => [key,item[key]])))
    if (items.length) onImport(JSON.stringify(items))
  }

  const collections = facets.collections
  const tags = facets.tags
  const byCollectionKey = new Map(collections.map(item => [item.key,item]))

  return <details>
    <summary>Nhập từ Zotero trên máy</summary>
    <p className="studio-dialog-note">Mở Zotero và bật Local API trong Settings → Advanced. Để trống để xem danh sách; chọn trường để tìm tác giả, DOI hoặc ISBN. Kết quả gần đây được lưu cục bộ để xem lại khi Zotero đóng.</p>
    <select className="field" aria-label="Trường tìm Zotero" value={searchField} disabled={loading || busy}
      onChange={event => { setSearchField(event.target.value); setResult(null); setSelected([]); setStatus('') }}>
      <option value="titleCreator">Tiêu đề hoặc tác giả</option>
      <option value="doi">DOI</option>
      <option value="isbn">ISBN</option>
    </select>
    <select className="field" aria-label="Bộ sưu tập Zotero" value={collectionKey} disabled={loading || busy}
      onChange={event => { setCollectionKey(event.target.value); setResult(null); setSelected([]); setStatus('') }}>
      <option value="">Toàn thư viện</option>
      {collections.map(item => <option key={item.key} value={item.key}>{collectionLabel(item,byCollectionKey)}</option>)}
    </select>
    <select className="field" aria-label="Nhãn Zotero" value={tag} disabled={loading || busy}
      onChange={event => { setTag(event.target.value); setResult(null); setSelected([]); setStatus('') }}>
      <option value="">Mọi nhãn</option>
      {tags.map(value => <option key={value} value={value}>{value}</option>)}
    </select>
    <input className="field" aria-label="Từ khóa Zotero" value={query} maxLength={200}
      placeholder={searchField === 'doi' ? 'Nhập DOI' : searchField === 'isbn' ? 'Nhập ISBN' : 'Tên bài hoặc tác giả…'}
      disabled={loading || busy} onChange={event => { setQuery(event.target.value); setResult(null); setSelected([]); setStatus('') }}
      onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); void search() } }} />
    <button type="button" className="btn" disabled={loading || busy || ((searchField === 'doi' || searchField === 'isbn') && !query.trim())}
      onClick={() => search()}>{loading ? 'Đang tìm…' : 'Tìm trong Zotero'}</button>
    {error && <p role="alert">{error}</p>}
    {status && <p role="status">{status}{result?.cachedAt && ' · Bản lưu ' + new Date(result.cachedAt).toLocaleString()}</p>}
    {result && <>
      {!result.items.length && <p role="status">Không có tài liệu phù hợp trên trang này.</p>}
      <div style={{ maxHeight: 200, overflow: 'auto' }}>{result.items.map((item,index) => {
        const author = item.author?.[0]
        const meta = [author?.family || author?.literal, item.issued?.['date-parts']?.[0]?.[0], item.DOI || item.ISBN]
          .filter(value => typeof value === 'string' || typeof value === 'number').join(' · ')
        return <label key={index} className="studio-checkbox" style={{ overflowWrap: 'anywhere' }}>
          <input type="checkbox" checked={selected.includes(index)} disabled={loading || busy}
            onChange={() => setSelected(previous => previous.includes(index) ? previous.filter(value => value !== index) : [...previous,index])} />
          <span>{item.title}<small className="cite-item-meta">{meta}</small></span>
        </label>
      })}</div>
      <details>
        <summary>Metadata bổ sung khi nhập</summary>
        <p>Tiêu đề, loại tài liệu, tác giả và năm luôn được nhập. Bỏ chọn trường không cần thêm vào BibTeX.</p>
        <div>{OPTIONAL_FIELDS.map(([key,label]) => <label key={key} className="studio-checkbox">
          <input type="checkbox" aria-label={'Nhập ' + label} checked={metadata.includes(key)} disabled={loading || busy}
            onChange={() => setMetadata(previous => previous.includes(key) ? previous.filter(value => value !== key) : [...previous,key])} />
          <span>{label}</span>
        </label>)}</div>
      </details>
      <div className="studio-manager-actions">
        <button type="button" className="btn" disabled={result.previous === null || busy || loading || !!selected.length || (result.cached && !hasCachedPage(result.previous))} onClick={() => search(result.previous)}>Trang trước</button>
        <button type="button" className="btn" disabled={result.next === null || busy || loading || !!selected.length || (result.cached && !hasCachedPage(result.next))} onClick={() => search(result.next)}>Trang sau</button>
        <button type="button" className="btn" disabled={busy || loading || !selected.length} onClick={importSelected}>Nhập từ Zotero ({selected.length})</button>
      </div>
    </>}
  </details>
}
