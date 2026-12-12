// Zotero CSL JSON exports can contain numbered ids unrelated to citation keys.
const types = new Map(Object.entries({
  'article-journal':'article', 'article-magazine':'article', 'paper-conference':'inproceedings',
  chapter:'incollection', book:'book', report:'techreport',
}))
const clean = value => ['string','number'].includes(typeof value) ? String(value).replace(/[{}\\]/gu,'').trim() : ''
const people = list => Array.isArray(list) ? list.map(person => {
  if (!person) return ''
  if (clean(person.literal)) return '{' + clean(person.literal) + '}'
  return [clean(person.family), clean(person.given)].filter(Boolean).join(', ')
}).filter(Boolean).join(' and ') : ''

export function cslRecords(input) {
  if (!/^\s*(?:\{|\[\s*(?:\{|\]))/u.test(input)) return null
  let json
  try { json = JSON.parse(input) } catch { throw new Error('Dữ liệu CSL JSON không hợp lệ.') }
  const items = Array.isArray(json) ? json : [json]
  if (!items.length) throw new Error('Danh sách CSL JSON trống.')
  return items.map(item => {
    const type = types.get(item?.type) || 'misc'
    const fields = {
      title: clean(item?.title), author: people(item?.author), editor: people(item?.editor),
      year: clean(item?.issued?.['date-parts']?.[0]?.[0]), doi: clean(item?.DOI),
      publisher: clean(item?.publisher), volume: clean(item?.volume), number: clean(item?.issue),
      pages: clean(item?.page), url: clean(item?.URL), isbn: clean(item?.ISBN),
      [type === 'article' ? 'journal' : 'booktitle']: clean(item?.['container-title']),
    }
    return {type, fields}
  })
}
