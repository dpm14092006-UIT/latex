const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const { searchZotero } = require('../../../electron/integrations/zotero.cjs')

const collections = [{key:'COLLECT1',data:{key:'COLLECT1',name:'Luận văn',parentCollection:''}}]
const tags = [{tag:'Đã đọc'},{tag:'Phương pháp'}]

function facetResponse(url) {
  if (url.pathname.endsWith('/collections')) return Response.json(collections)
  if (url.pathname.endsWith('/tags')) return Response.json(tags)
}

test('Zotero searches title and author, restricts loopback, and returns collections and tags', async () => {
  const query = 'Turing & q=x#test'
  const result = await searchZotero({ query, start: 15 }, async (url, options) => {
    assert.equal(url.origin, 'http://127.0.0.1:23119')
    assert.equal(options.redirect, 'error')
    assert.equal(options.credentials, 'omit')
    if (url.pathname.endsWith('/collections') || url.pathname.endsWith('/tags')) {
      assert.equal(url.searchParams.get('format'),'json')
      return facetResponse(url)
    }
    assert.equal(url.pathname, '/api/users/0/items/top')
    assert.equal(url.searchParams.get('q'), query)
    assert.equal(url.searchParams.get('qmode'),'titleCreatorYear')
    assert.equal(url.searchParams.get('start'), '15')
    assert.equal(url.searchParams.get('format'), 'csljson')
    assert.equal(url.searchParams.get('limit'), '16')
    assert.deepEqual(options.headers,{ 'Zotero-API-Version': '3' })
    return Response.json({ items: Array.from({ length: 16 }, (_, i) => ({ title: 'Đề tài ' + i, note: 'private', DOI: '10.1234/x' })) })
  })
  assert.equal(result.items.length, 15)
  assert.deepEqual(result.items[0], { title: 'Đề tài 0', DOI: '10.1234/x' })
  assert.equal(result.previous, 0)
  assert.equal(result.next, 30)
  assert.deepEqual(result.collections,[{key:'COLLECT1',name:'Luận văn',parentCollection:''}])
  assert.deepEqual(result.tags,['Đã đọc','Phương pháp'])
})

test('Zotero filters results by collection and tag with allowlisted search fields', async () => {
  const result = await searchZotero({query:'Ada Lovelace',collectionKey:'ABCD1234',tag:'Đọc sau'},async url => {
    if (url.pathname.endsWith('/collections') || url.pathname.endsWith('/tags')) return facetResponse(url)
    assert.equal(url.pathname,'/api/users/0/collections/ABCD1234/items/top')
    assert.equal(url.searchParams.get('tag'),'Đọc sau')
    assert.equal(url.searchParams.get('q'),'Ada Lovelace')
    assert.equal(url.searchParams.get('qmode'),'titleCreatorYear')
    return Response.json([{title:'Analytical Engine',author:[{family:'Lovelace'}]}])
  })
  assert.equal(result.items[0].author[0].family,'Lovelace')
  await assert.rejects(searchZotero({collectionKey:'../items'}),/không hợp lệ/)
  await assert.rejects(searchZotero({searchField:'arbitrary'}),/không hợp lệ/)
})

test('DOI and ISBN searches match metadata locally across paginated items', async () => {
  const requests = []
  const doiResult = await searchZotero({query:'https://doi.org/10.5555/ABC.1',searchField:'doi'},async url => {
    requests.push(url)
    if (url.pathname.endsWith('/collections') || url.pathname.endsWith('/tags')) return facetResponse(url)
    assert.equal(url.searchParams.has('q'),false)
    assert.equal(url.searchParams.get('limit'),'100')
    assert.equal(url.searchParams.get('itemType'),'-attachment || note || annotation')
    const start = Number(url.searchParams.get('start'))
    if (!start) return Response.json(Array.from({length:100},(_,index)=>({title:'Unrelated ' + index,DOI:'10.1234/x'})),{headers:{'Total-Results':'101'}})
    assert.equal(start,100)
    return Response.json([{title:'Exact DOI',DOI:'10.5555/abc.1',ISBN:'978-1-2345-6789-0'}],{headers:{'Total-Results':'101'}})
  })
  assert.equal(doiResult.items.length,1)
  assert.equal(doiResult.items[0].title,'Exact DOI')
  assert.equal(requests.filter(url=>url.pathname.endsWith('/items/top')).length,2)
  const isbnResult = await searchZotero({query:'ISBN 978-1-2345-6789-0',searchField:'isbn'},async url => {
    if (url.pathname.endsWith('/collections') || url.pathname.endsWith('/tags')) return facetResponse(url)
    return Response.json([{title:'ISBN match',ISBN:'9781234567890'}],{headers:{'Total-Results':'1'}})
  })
  assert.equal(isbnResult.items[0].title,'ISBN match')
  assert.equal(requests.filter(url=>url.pathname.endsWith('/items/top')).length,2)
  await assert.rejects(searchZotero({searchField:'doi'}),/Nhập DOI/)
  await assert.rejects(searchZotero({query:'doi:',searchField:'doi'}),/DOI hợp lệ/)
})

test('items without a title do not end or shift Zotero paging', async () => {
  const library = Array.from({length:250},(_,index)=>({title:index === 40 ? '' : 'Item ' + index,DOI:'10.7777/item.' + index}))
  const request = async url => {
    if (url.pathname.endsWith('/collections') || url.pathname.endsWith('/tags')) return facetResponse(url)
    const start = Number(url.searchParams.get('start')), limit = Number(url.searchParams.get('limit'))
    return Response.json(library.slice(start,start + limit),{headers:{'Total-Results':'250'}})
  }
  assert.deepEqual((await searchZotero({query:'10.7777/item.180',searchField:'doi'},request)).items.map(item=>item.title),['Item 180'])
  const page = await searchZotero({start:30},request)
  assert.deepEqual([page.items.length,page.items[0].title,page.items.at(-1).title,page.next],[14,'Item 30','Item 44',45])
  assert.equal((await searchZotero({start:235},request)).next,null)
})

test('Zotero errors are actionable and oversized responses are refused', async () => {
  await assert.rejects(searchZotero({ start: -1 }), /không hợp lệ/)
  await assert.rejects(searchZotero({}, async () => new Response('', { status: 403 })), /Advanced/)
  await assert.rejects(searchZotero({}, async () => Response.json({ unexpected: true })), /kết quả Zotero/)
  await assert.rejects(searchZotero({}, async () => new Response('a'.repeat(2 * 1024 * 1024 + 1))), /quá lớn/)
  const empty = await searchZotero({}, async url => {
    if (url.pathname.endsWith('/collections') || url.pathname.endsWith('/tags')) return facetResponse(url)
    return Response.json([])
  })
  assert.equal(empty.items.length,0)
})

test('preload forwards only Zotero collection, tag, and search-field filters', async () => {
  let api
  const calls = []
  const source = fs.readFileSync(path.join(__dirname,'../../../electron/preload.cjs'),'utf8')
  vm.runInNewContext(source,{
    require: name => name === 'electron' ? {
      contextBridge:{exposeInMainWorld:(_name,value)=>{api=value}},
      ipcRenderer:{on(){},removeListener(){},invoke:(...args)=>{calls.push(args);return Promise.resolve() },send(){}},
    } : require(name),
    process:{platform:'test',argv:[],env:{}},
    Object, String, Boolean, queueMicrotask,
  },{filename:'preload.cjs'})
  await api.searchZotero({query:'10.1234/x',start:0,collectionKey:'ABCD1234',tag:'Đọc sau',searchField:'doi',extra:'discard'})
  assert.deepEqual(JSON.parse(JSON.stringify(calls)),[['references:zotero',{query:'10.1234/x',start:0,collectionKey:'ABCD1234',tag:'Đọc sau',searchField:'doi'}]])
})
