const test = require('node:test')
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')

const modules = Promise.all([import('../../../src/services/sync/LanSyncData.js'), import('../../../src/services/sync/BlockMerge.js')])
const paragraph = text => ({ type: 'paragraph', content: [{ type: 'text', text }] })
const doc = (...texts) => ({ type: 'doc', content: texts.map(paragraph) })
const texts = task => task.document.content.map(block => block.content[0].text)
const baseTask = () => ({ id: 'task-a', projectId: 'project-a', title: 'Luận văn', document: doc('A', 'B', 'C', 'D', 'E'), sourceDraft: '', sourceEdited: false, sourceDraftBackup: false, settings: { fontSize: 12 }, assets: [] })
// The LAN service digests with SHA-256 of the stable JSON; the default digest is the JSON itself.
const sha = stableJSON => value => createHash('sha256').update(JSON.stringify(stableJSON(value) ?? null)).digest('hex')

test('edits to different blocks of the same manuscript merge', async () => {
  const [{ taskBase, reconcileTask, stableJSON }] = await modules
  for (const digest of [stableJSON, sha(stableJSON)]) {
    const base = baseTask(), local = structuredClone(base), remote = structuredClone(base)
    local.document.content[0] = paragraph('A local')
    local.document.content.splice(2, 0, paragraph('Inserted locally'))
    remote.document.content[4] = paragraph('E remote')
    remote.document.content.splice(3, 1)
    const merged = reconcileTask(taskBase(base, digest), local, remote, digest)
    assert.deepEqual(texts(merged), ['A local', 'B', 'Inserted locally', 'C', 'E remote'])
    assert.equal(merged.title, 'Luận văn')
  }
})

test('adjacent block edits merge by position; overlapping edits and insertions stay conflicts', async () => {
  const [{ taskBase, reconcileTask }] = await modules
  const base = baseTask(), local = structuredClone(base), remote = structuredClone(base)
  local.document.content[1] = paragraph('B local')
  remote.document.content[2] = paragraph('C remote')
  assert.deepEqual(texts(reconcileTask(taskBase(base), local, remote)), ['A', 'B local', 'C remote', 'D', 'E'])

  const same = structuredClone(base)
  same.document.content[1] = paragraph('B remote')
  assert.equal(reconcileTask(taskBase(base), local, same), null, 'the same block edited on both sides')

  const insertLocal = structuredClone(base), insertRemote = structuredClone(base)
  insertLocal.document.content.splice(2, 0, paragraph('Local insert'))
  insertRemote.document.content.splice(2, 0, paragraph('Remote insert'))
  assert.equal(reconcileTask(taskBase(base), insertLocal, insertRemote), null, 'insertions at the same place have no safe order')

  const deleted = structuredClone(base)
  deleted.document.content.splice(1, 1)
  assert.equal(reconcileTask(taskBase(base), local, deleted), null, 'delete-versus-edit of one block')

  const identical = structuredClone(local)
  assert.deepEqual(texts(reconcileTask(taskBase(base), local, identical)), texts(local), 'the same edit on both sides')
})

test('task fields merge independently and conflict only when both sides change the same field', async () => {
  const [{ taskBase, reconcileTask }] = await modules
  const base = baseTask(), local = structuredClone(base), remote = structuredClone(base)
  local.title = 'Tên mới'
  local.document.content[0] = paragraph('A local')
  remote.settings = { fontSize: 13 }
  remote.includeInCompilation = false
  remote.document.content[4] = paragraph('E remote')
  const merged = reconcileTask(taskBase(base), local, remote)
  assert.equal(merged.title, 'Tên mới')
  assert.deepEqual(merged.settings, { fontSize: 13 })
  assert.equal(merged.includeInCompilation, false)
  assert.deepEqual(texts(merged), ['A local', 'B', 'C', 'D', 'E remote'])

  const removed = structuredClone(base)
  delete removed.assets
  remote.title = 'Tên khác'
  assert.equal(reconcileTask(taskBase(base), local, remote), null, 'both renamed the task')
  const withAssets = structuredClone(base)
  withAssets.assets = [{ filename: 'a.txt', data: 'QQ==' }]
  withAssets.document.content[4] = paragraph('E remote')
  assert.equal(reconcileTask(taskBase(base), withAssets, removed), null, 'edit-versus-removal of one field')
  assert.equal(reconcileTask(taskBase(base), local, removed).assets, undefined, 'a removal merges with an edit elsewhere')
})

test('a private LaTeX source keeps both-sided manuscript edits as a conflict', async () => {
  const [{ taskBase, reconcileTask }] = await modules
  const base = baseTask(), local = structuredClone(base), remote = structuredClone(base)
  local.document.content[0] = paragraph('A local')
  remote.sourceDraft = '\\section{Riêng}'
  remote.sourceEdited = true
  assert.equal(reconcileTask(taskBase(base), local, remote), null, 'source edit on one side, manuscript on the other')

  const sourceOnly = structuredClone(remote)
  const titled = structuredClone(base)
  titled.title = 'Tên mới'
  const merged = reconcileTask(taskBase(base), titled, sourceOnly)
  assert.equal(merged.sourceDraft, '\\section{Riêng}')
  assert.equal(merged.sourceEdited, true)
  assert.equal(merged.title, 'Tên mới')

  const sourceBase = { ...structuredClone(base), sourceEdited: true, sourceDraft: 'x' }
  const left = structuredClone(sourceBase), right = structuredClone(sourceBase)
  left.document.content[0] = paragraph('A local')
  right.document.content[4] = paragraph('E remote')
  assert.equal(reconcileTask(taskBase(sourceBase), left, right), null, 'no block merge under a private source')
})

test('a legacy base or invalid digests never merge both-sided edits', async () => {
  const [{ taskBase, reconcileTask }] = await modules
  const base = baseTask(), local = structuredClone(base), remote = structuredClone(base)
  local.document.content[0] = paragraph('A local')
  remote.document.content[4] = paragraph('E remote')
  const { content, notes } = taskBase(base)
  assert.equal(reconcileTask({ content, notes }, local, remote), null)
  assert.equal(reconcileTask({ ...taskBase(base), fields: [['title', 1]] }, local, remote), null)
  assert.equal(reconcileTask({ ...taskBase(base), document: { shell: 'x', blocks: [{}] } }, local, remote), null)
  assert.deepEqual(texts(reconcileTask({ content, notes }, local, base)), texts(local), 'one-sided edits still apply from a legacy base')
})

test('block merge bounds its work on very different long documents', async () => {
  const [{ stableJSON }, { mergeBlocks }] = await modules
  const base = Array.from({ length: 3000 }, (_, index) => paragraph(`p${index}`))
  const local = base.map((block, index) => paragraph(`local ${index}`))
  const remote = base.map((block, index) => paragraph(`remote ${index}`))
  assert.equal(mergeBlocks(base.map(stableJSON), local, remote, stableJSON), null)
  const edited = structuredClone(base)
  edited[1500] = paragraph('middle')
  const tail = [...base, paragraph('tail')]
  assert.equal(mergeBlocks(base.map(stableJSON), edited, tail, stableJSON).length, 3001)
})

test('different sentences of one paragraph merge; the same sentence stays a conflict', async () => {
  const [{ taskBase, reconcileTask, stableJSON }] = await modules
  for (const digest of [stableJSON, sha(stableJSON)]) {
    const base = baseTask()
    base.document.content[1] = { type: 'paragraph', content: [{ type: 'text', text: 'Câu một. Câu ' }, { type: 'text', text: 'hai', marks: [{ type: 'bold' }] }, { type: 'text', text: '! Câu ba?\nDòng bốn' }] }
    const local = structuredClone(base), remote = structuredClone(base)
    local.document.content[1].content[0].text = 'Câu một đã sửa. Câu '
    remote.document.content[1].content[2].text = '! Câu ba đã sửa?\nDòng bốn'
    const merged = reconcileTask(taskBase(base, digest, local), local, remote, digest)
    assert.deepEqual(merged.document.content[1].content, [
      { type: 'text', text: 'Câu một đã sửa. Câu ' },
      { type: 'text', text: 'hai', marks: [{ type: 'bold' }] },
      { type: 'text', text: '! Câu ba đã sửa?\nDòng bốn' },
    ])
    const same = structuredClone(base)
    same.document.content[1].content[0].text = 'Câu một khác. Câu '
    assert.equal(reconcileTask(taskBase(base, digest, local), local, same, digest), null)
    const appended = structuredClone(base)
    appended.document.content[1].content[2].text += '. Câu năm.'
    assert.match(JSON.stringify(reconcileTask(taskBase(base, digest, local), local, appended, digest).document.content[1]), /Câu một đã sửa\. .*Dòng bốn\. Câu năm\./)
  }
})

test('different cells of one table and items of one list merge', async () => {
  const [{ taskBase, reconcileTask }] = await modules
  const cell = text => ({ type: 'tableCell', content: [paragraph(text)] })
  const item = text => ({ type: 'listItem', content: [paragraph(text)] })
  const base = baseTask()
  base.document.content[2] = { type: 'table', attrs: { style: 'grid' }, content: [{ type: 'tableRow', content: [cell('a1'), cell('b1')] }, { type: 'tableRow', content: [cell('a2'), cell('b2')] }] }
  base.document.content[3] = { type: 'bulletList', content: [item('x'), item('y'), item('z')] }
  const local = structuredClone(base), remote = structuredClone(base)
  local.document.content[2].content[0].content[0] = cell('a1 local')
  local.document.content[3].content[0] = item('x local')
  remote.document.content[2].content[0].content[1] = cell('b1 remote')
  remote.document.content[2].content.push({ type: 'tableRow', content: [cell('a3'), cell('b3')] })
  remote.document.content[3].content[2] = item('z remote')
  const merged = reconcileTask(taskBase(base, undefined, local), local, remote)
  const table = JSON.stringify(merged.document.content[2])
  for (const text of ['a1 local', 'b1 remote', 'a2', 'b2', 'a3']) assert.ok(table.includes(`"${text}"`), text)
  assert.deepEqual(merged.document.content[3], { type: 'bulletList', content: [item('x local'), item('y'), item('z remote')] })

  const restyled = structuredClone(base), restyledToo = structuredClone(base)
  restyled.document.content[2].attrs = { style: 'plain' }
  restyledToo.document.content[2].attrs = { style: 'booktabs' }
  restyledToo.document.content[2].content[1].content[1] = cell('b2 remote')
  assert.equal(reconcileTask(taskBase(base, undefined, restyled), restyled, restyledToo), null, 'both changed the table style')
})

test('only blocks the sender changed carry sentence digests, within a bounded budget', async () => {
  const [{ taskBase }, { validDetail, MAX_DETAIL_DIGESTS }] = await modules
  const base = baseTask(), local = structuredClone(base)
  local.document.content[3] = paragraph('D local')
  const wire = taskBase(base, undefined, local)
  assert.deepEqual(wire.document.detail.map(([index]) => index), [3])
  assert.equal(taskBase(base, undefined, base).document.detail, undefined)
  const deep = { shell: 's', children: [] }
  let node = deep
  for (let depth = 0; depth < 40; depth++) { node.children = ['x']; node.nested = [[0, { shell: 's', children: [] }]]; node = node.nested[0][1] }
  assert.equal(validDetail(deep), false, 'depth limit')
  assert.equal(validDetail({ shell: 's', children: Array(MAX_DETAIL_DIGESTS + 1).fill('x') }), false, 'digest budget')
  assert.equal(validDetail({ shell: 's', children: ['x'], nested: [[1, { shell: 's', children: [] }]] }), false, 'nested index out of range')
})

test('assets merge by file name; the same file changed on both sides stays a conflict', async () => {
  const [{ taskBase, reconcileTask }] = await modules
  const base = baseTask()
  base.assets = [{ filename: 'data.csv', data: 'QQ==' }]
  const local = structuredClone(base), remote = structuredClone(base)
  local.assets.push({ filename: 'hinh.png', data: 'Qg==' })
  remote.assets.push({ filename: 'refs.bib', data: 'Qw==' })
  remote.assets[0] = { filename: 'data.csv', data: 'RA==' }
  assert.deepEqual(reconcileTask(taskBase(base), local, remote).assets.map(asset => [asset.filename, asset.data]), [['data.csv', 'RA=='], ['refs.bib', 'Qw=='], ['hinh.png', 'Qg==']])
  const clash = structuredClone(local)
  clash.assets[0] = { filename: 'DATA.csv', data: 'RQ==' }
  assert.equal(reconcileTask(taskBase(base), clash, remote), null, 'file names compare without case')
})

test('project records merge name, task order, dictionary and symbol meanings', async () => {
  const [{ reconcileRecord }] = await modules
  const reconcileProject = (...args) => reconcileRecord('project:project-a', ...args)
  const base = { id: 'project-a', name: 'Luận văn', taskIds: ['t1', 't2', 't3'], spellcheckWords: ['alpha', 'beta'], mathSymbolMeanings: { x: 'vị trí' } }
  const local = { ...structuredClone(base), name: 'Luận văn 2026', taskIds: ['t1', 't2', 't3', 'local'], spellcheckWords: ['alpha', 'gamma'], mathSymbolMeanings: { x: 'vị trí', v: 'vận tốc' } }
  const remote = { ...structuredClone(base), taskIds: ['t2', 't1', 't3', 'remote'], spellcheckWords: ['alpha', 'beta', 'delta'], mathSymbolMeanings: { x: 'vị trí', t: 'thời gian' } }
  assert.deepEqual(reconcileProject(base, local, remote), {
    id: 'project-a', name: 'Luận văn 2026', taskIds: ['t2', 't1', 't3', 'remote', 'local'],
    spellcheckWords: ['alpha', 'delta', 'gamma'], mathSymbolMeanings: { x: 'vị trí', t: 'thời gian', v: 'vận tốc' },
  })
  const removed = { ...structuredClone(base), taskIds: ['t1', 't3'] }
  const inserted = { ...structuredClone(base), taskIds: ['t1', 't2', 'new', 't3'] }
  assert.deepEqual(reconcileProject(base, inserted, removed).taskIds, ['t1', 'new', 't3'])
  assert.equal(reconcileProject(base, { ...base, name: 'A' }, { ...base, name: 'B' }), null, 'both renamed')
  assert.equal(reconcileProject(base, { ...base, mathSymbolMeanings: { x: 'a' } }, { ...base, mathSymbolMeanings: { x: 'b' } }), null, 'same symbol')
  assert.equal(reconcileProject({ ...base, id: 'other' }, local, remote), null, 'base of another project')
  assert.equal(reconcileProject({ ...base, taskIds: [1] }, local, remote), null, 'invalid base')
})

test('renderer rebase keeps a remote project rename while a document was added locally', async () => {
  const [{ rebaseSyncWorkspace }] = await modules
  const workspace = { version: 1, projects: [{ id: 'project-a', name: 'Cũ', activeTaskId: 'task-a', tasks: [baseTask()], spellcheckWords: [], mathSymbolMeanings: {} }], activeProjectId: 'project-a', customTemplates: [], documentTemplates: [] }
  const live = structuredClone(workspace), received = structuredClone(workspace)
  live.projects[0].tasks.push({ ...baseTask(), id: 'task-b', title: 'Mới' })
  received.projects[0].name = 'Tên từ máy khác'
  const { workspace: rebased, recovered } = rebaseSyncWorkspace(workspace, live, received)
  assert.equal(recovered, 0)
  assert.equal(rebased.projects[0].name, 'Tên từ máy khác')
  assert.deepEqual(rebased.projects[0].tasks.map(item => item.id), ['task-a', 'task-b'])
})

test('sameRecord agrees with stableJSON equality on JSON data', async () => {
  const [{ sameRecord, stableJSON }] = await modules
  const cases = [
    [{ a: 1, b: [1, { c: 'x' }] }, { b: [1, { c: 'x' }], a: 1 }],
    [{ a: 1, skip: undefined }, { a: 1 }],
    [{ a: 1 }, { a: 1, b: null }],
    [{ 1: 'a', 10: 'b', 2: 'c' }, { 2: 'c', 10: 'b', 1: 'a' }],
    [[1, 2], [2, 1]], [[], {}], [{}, []], ['1', 1], [null, undefined], [null, {}], [0, false], ['', null],
    [{ a: { b: [] } }, { a: { b: [null] } }], [{ a: 'x' }, { b: 'x' }], [{ a: undefined }, { b: undefined }],
  ]
  for (const [a, b] of cases) assert.equal(sameRecord(a, b), stableJSON(a ?? null) === stableJSON(b ?? null), JSON.stringify([a, b]))
})

test('the sync shape check accepts exactly what sanitizeWorkspace keeps whole', async () => {
  const { workspaceShapeValid } = require('../../../electron/sync/lan-sync.cjs')
  const { sanitizeWorkspace } = await import('../../../src/services/workspace/WorkspaceSanitizer.js')
  const keepsAll = value => {
    const valid = sanitizeWorkspace(value)
    return Boolean(valid) && valid.projects.length === value.projects.length && valid.projects.every((project, index) => project.tasks.length === value.projects[index].tasks.length)
  }
  const project = (id, tasks) => ({ id, name: id, activeTaskId: tasks[0]?.id, tasks })
  const cases = [
    { projects: [project('p', [baseTask()])] },
    { projects: [project('p', [baseTask(), { ...baseTask(), id: 'task-b', document: { type: 'nonsense' } }])] },
    { projects: [] },
    { projects: [project('p', [])] },
    { projects: [project('p', [baseTask()]), project('p', [{ ...baseTask(), id: 'task-b' }])] },
    { projects: [project('p', [baseTask()]), project('q', [baseTask()])] },
    { projects: [project('p', [baseTask(), null])] },
    { projects: [project('p', [{ ...baseTask(), id: '' }])] },
    { projects: [project('p', [{ ...baseTask(), id: 7 }])] },
    { projects: [project('task-a', [baseTask()])] },
    { projects: [{ id: 'p', tasks: 'x' }] },
    { projects: [null] },
    { projects: [{ ...project('p', [baseTask()]), id: '' }] },
  ]
  for (const value of cases) assert.equal(workspaceShapeValid(value), keepsAll(value), JSON.stringify(value).slice(0, 160))
})

test('the workspace size used for the 128 MB limit matches its JSON size', () => {
  const { workspaceBytes } = require('../../../electron/sync/lan-sync.cjs')
  const value = { version: 1, projects: [{ id: 'p', name: 'Dự án', tasks: [baseTask(), { ...baseTask(), id: 'task-b', notes: [{ id: 'n', text: 'Ghi chú' }] }] }], customTemplates: [{ id: 't', document: 'not an object' }] }
  const exact = Buffer.byteLength(JSON.stringify(value))
  // Each measured document is replaced by a one-byte placeholder in the outline.
  assert.ok(Math.abs(workspaceBytes(value) - exact) <= 2, `${workspaceBytes(value)} vs ${exact}`)
  assert.equal(workspaceBytes(value), workspaceBytes(value), 'cached sizes give the same total')
})

test('template records merge by field and conflict on the same field', async () => {
  const [{ reconcileRecord, rebaseSyncWorkspace }] = await modules
  const base = { id: 'layout-a', name: 'Mẫu luận văn', source: '\\documentclass{report}{{content}}' }
  const renamed = { ...base, name: 'Mẫu luận văn 2026' }, edited = { ...base, source: '\\documentclass{book}{{content}}' }
  assert.deepEqual(reconcileRecord('documentTemplates:layout-a', base, renamed, edited), { id: 'layout-a', name: 'Mẫu luận văn 2026', source: '\\documentclass{book}{{content}}' })
  assert.equal(reconcileRecord('documentTemplates:layout-a', base, renamed, { ...base, name: 'Khác' }), null)
  assert.equal(reconcileRecord('task:task-a', base, renamed, edited), null, 'tasks use reconcileTask')
  const workspace = { version: 1, projects: [{ id: 'project-a', name: 'A', activeTaskId: 'task-a', tasks: [baseTask()], spellcheckWords: [], mathSymbolMeanings: {} }], activeProjectId: 'project-a', customTemplates: [], documentTemplates: [base] }
  const live = { ...structuredClone(workspace), documentTemplates: [renamed] }, received = { ...structuredClone(workspace), documentTemplates: [edited] }
  const rebased = rebaseSyncWorkspace(workspace, live, received)
  assert.equal(rebased.recovered, 0, 'no copy is made when the fields merge')
  assert.deepEqual(rebased.workspace.documentTemplates.map(({ name, source }) => [name, source]), [['Mẫu luận văn 2026', '\\documentclass{book}{{content}}']])
})

test('record patches rebuild the target record and reject malformed input', async () => {
  const [{ recordPatch, applyRecordPatch }] = await modules
  const base = baseTask()
  const variants = [
    task => { task.document.content[2] = paragraph('C edited') },
    task => { task.document.content.splice(1, 0, paragraph('inserted')) },
    task => { task.document.content.splice(0, 2) },
    task => { task.document.content.push(paragraph('F'), paragraph('G')) },
    task => { task.title = 'Tên mới'; delete task.assets; task.notes = [{ id: 'n', text: 'x' }] },
    task => { task.document = { ...task.document, attrs: { lang: 'vi' } } },
    task => { delete task.document },
    task => { task.document.content = [] },
  ]
  for (const change of variants) {
    const after = structuredClone(base)
    change(after)
    const patch = recordPatch(base, after)
    assert.deepEqual(applyRecordPatch(structuredClone(base), JSON.parse(JSON.stringify(patch))), after, change.toString())
  }
  const typing = structuredClone(base)
  typing.document.content[3] = paragraph('D typed')
  const patch = recordPatch(base, typing)
  assert.deepEqual(patch.splice, [3, 1, [paragraph('D typed')]])
  assert.deepEqual(Object.keys(patch.set), [], 'unchanged fields are not resent')
  for (const bad of [null, { set: {}, unset: [1] }, { set: { __proto__: null, ['__proto__']: 1 }, unset: [] }, { set: {}, unset: [], splice: [4, 5, []] }, { set: {}, unset: [], splice: [-1, 0, []] }, { set: { document: {} }, unset: [], splice: [0, 0, []] }, { set: {}, unset: [], splice: [0, 0, 'x'] }]) {
    assert.equal(applyRecordPatch(base, bad), null, JSON.stringify(bad))
  }
})
