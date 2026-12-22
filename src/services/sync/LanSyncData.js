// Machine preferences, timestamps and local trust decisions never participate in sync.
import { sanitizePersonalWords } from '../spellcheck/SpellcheckSettings.js'
import { sanitizeMathSymbolMeanings } from '../math/MathSymbolCatalog.js'
import { blockDetail, mergeBlocks, mergeNode, validDetail, MAX_DETAIL_DIGESTS, MAX_MERGE_BLOCKS } from './BlockMerge.js'

export function stableJSON(value) {
  if (Array.isArray(value)) return `[${value.map(stableJSON).join(',')}]`
  if (value && typeof value === 'object') return `{${Object.keys(value).filter(key => value[key] !== undefined).sort().map(key => `${JSON.stringify(key)}:${stableJSON(value[key])}`).join(',')}}`
  return JSON.stringify(value)
}
// Equal exactly when stableJSON is equal for JSON data (keys holding undefined
// are ignored, key order is not), without building strings: an idle sync
// compares the whole workspace with its baseline on every poll.
function sameValue(a, b) {
  if (a === b) return true
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false
    for (let index = 0; index < a.length; index++) if (!sameValue(a[index], b[index])) return false
    return true
  }
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(b)) return false
  let count = 0
  for (const key of Object.keys(a)) {
    if (a[key] === undefined) continue
    count++
    if (!sameValue(a[key], b[key])) return false
  }
  for (const key of Object.keys(b)) if (b[key] !== undefined) count--
  return count === 0
}
export const sameRecord = (a, b) => sameValue(a ?? null, b ?? null)

function withoutNotes(task) {
  if (!task) return null
  const { notes: _notes, ...rest } = task
  return rest
}

// Fields that must change together: the manuscript and its private LaTeX source.
const SOURCE_FIELDS = ['sourceDraft', 'sourceEdited', 'sourceDraftBackup']
const MAX_BASE_FIELDS = 256
const MAX_KEYED = 5000
const assetKey = asset => typeof asset?.filename === 'string' ? asset.filename.toLowerCase() : null
const digestPairs = (items, keyOf, digest) => items.map(item => [keyOf(item), digest(item)])

function documentParts(document, digest) {
  if (!document || typeof document !== 'object' || Array.isArray(document) || !Array.isArray(document.content) || document.content.length > MAX_MERGE_BLOCKS) return null
  const { content, ...shell } = document
  return { shell: digest(shell), blocks: content.map(digest) }
}

// A compact three-way base. On the wire only digests are sent, not a second
// copy of the manuscript, images or deleted comments. Blocks that `current`
// no longer contains also get digests of their sentences or nested blocks, so
// two edits inside one paragraph or table can merge. Older peers send only
// `content` and `notes`; then edits on both sides stay a conflict.
export function taskBase(task, digest = stableJSON, current = null) {
  if (!task) return null
  const rest = withoutNotes(task)
  const { document, ...fields } = rest
  const parts = documentParts(document, digest)
  if (parts) {
    const kept = new Set(Array.isArray(current?.document?.content) ? current.document.content.map(digest) : [])
    const budget = { left: MAX_DETAIL_DIGESTS }, detail = []
    parts.blocks.forEach((value, index) => {
      if (kept.has(value)) return
      const entry = blockDetail(document.content[index], digest, budget)
      if (entry) detail.push([index, entry])
    })
    if (detail.length) parts.detail = detail
  }
  return {
    content: digest(rest),
    notes: digestPairs(task.notes || [], note => note.id, digest),
    fields: Object.keys(fields).sort().map(key => [key, digest(fields[key])]),
    ...(Array.isArray(task.assets) ? { assets: digestPairs(task.assets, assetKey, digest) } : {}),
    ...(parts ? { document: parts } : {}),
  }
}

const validPairs = (value, limit) => Array.isArray(value) && value.length <= limit && value.every(entry => Array.isArray(entry) && entry.length === 2 && typeof entry[0] === 'string' && typeof entry[1] === 'string')

function validBase(base) {
  if (!validPairs(base.fields, MAX_BASE_FIELDS) || (base.assets !== undefined && !validPairs(base.assets, MAX_KEYED))) return false
  const document = base.document
  if (!document) return true
  if (typeof document.shell !== 'string' || !Array.isArray(document.blocks) || document.blocks.length > MAX_MERGE_BLOCKS || !document.blocks.every(value => typeof value === 'string')) return false
  return validDetail({ shell: document.shell, children: document.blocks, nested: document.detail })
}

// Three-way merge of items identified by a key (notes by ID, assets by file
// name). Returns null when both sides changed or deleted the same item differently.
function mergeKeyed(priorPairs, ours, theirs, keyOf, digest) {
  const prior = new Map(priorPairs)
  const left = new Map(ours.map(item => [keyOf(item), item])), right = new Map(theirs.map(item => [keyOf(item), item]))
  if (left.size !== ours.length || right.size !== theirs.length || left.has(null) || right.has(null)) return null
  const merged = []
  for (const key of new Set([...right.keys(), ...left.keys()])) {
    const a = left.get(key), b = right.get(key), old = prior.get(key)
    const useLocal = old === (b && digest(b))
    if (!useLocal && old !== (a && digest(a)) && !sameRecord(a, b)) return null
    const item = useLocal ? a : b
    if (item) merged.push(item)
  }
  return merged.length > MAX_KEYED ? null : merged
}

// Both sides changed the task: merge field by field, assets by file and the
// manuscript block by block, down to sentences. Returns null when the same
// field, file, sentence or block changed differently.
function mergeTaskFields(base, local, remote, digest) {
  if (!validBase(base)) return null
  const prior = new Map(base.fields), absent = digest(undefined)
  const old = key => prior.has(key) ? prior.get(key) : absent
  const changed = (side, key) => digest(side[key]) !== old(key)
  const merged = {}
  for (const key of new Set([...Object.keys(local), ...Object.keys(remote)])) {
    if (key === 'document' || SOURCE_FIELDS.includes(key)) continue
    let value
    if (!changed(remote, key) || sameRecord(local[key], remote[key])) value = local[key]
    else if (!changed(local, key)) value = remote[key]
    else if (key === 'assets' && base.assets && Array.isArray(local.assets) && Array.isArray(remote.assets)) {
      value = mergeKeyed(base.assets, local.assets, remote.assets, assetKey, digest)
      if (!value) return null
    } else return null
    if (value !== undefined) merged[key] = value
  }
  const documentChanged = side => {
    const parts = documentParts(side.document, digest)
    return !parts || !base.document || parts.shell !== base.document.shell || parts.blocks.length !== base.document.blocks.length || parts.blocks.some((value, index) => value !== base.document.blocks[index])
  }
  const manuscriptChanged = side => documentChanged(side) || SOURCE_FIELDS.some(key => changed(side, key))
  let source = remote, document = remote.document
  if (!manuscriptChanged(remote) || (sameRecord(local.document, remote.document) && SOURCE_FIELDS.every(key => sameRecord(local[key], remote[key])))) { source = local; document = local.document }
  else if (manuscriptChanged(local)) {
    // A private LaTeX source overrides the manuscript; merging blocks under it would hide an edit.
    if (SOURCE_FIELDS.some(key => changed(local, key) || changed(remote, key)) || local.sourceEdited || remote.sourceEdited || !base.document) return null
    if (!documentParts(local.document, digest) || !documentParts(remote.document, digest)) return null
    document = mergeNode({ shell: base.document.shell, children: base.document.blocks, nested: base.document.detail }, local.document, remote.document, digest)
    if (!document) return null
  }
  for (const key of SOURCE_FIELDS) if (source[key] !== undefined) merged[key] = source[key]
  if (document !== undefined) merged.document = document
  return merged
}

// Notes merge by ID and the rest of the task by field, file and manuscript
// block. Concurrent changes to the same note, field, file or sentence
// (including deletion) follow normal conflict handling.
export function reconcileTask(base, ours, theirs, digest = stableJSON) {
  if (!base || !ours || !theirs || !validPairs(base.notes, MAX_KEYED)) return null
  if (!Array.isArray(ours.notes ?? []) || !Array.isArray(theirs.notes ?? [])) return null
  const local = withoutNotes(ours), remote = withoutNotes(theirs)
  let task
  if (base.content === digest(remote)) task = local
  else if (base.content === digest(local) || sameRecord(local, remote)) task = remote
  else task = mergeTaskFields(base, local, remote, digest)
  if (!task) return null
  const notes = mergeKeyed(base.notes, ours.notes || [], theirs.notes || [], note => typeof note?.id === 'string' ? note.id : null, digest)
  if (!notes) return null
  return { ...task, ...(ours.notes || theirs.notes ? { notes } : {}) }
}

// Task order: keep both sides' moves when they do not overlap; otherwise keep
// the shared order, drop removed IDs and place added ones after their neighbour.
function mergeOrder(base, ours, theirs) {
  const merged = mergeBlocks(base, ours, theirs, id => id)
  if (merged && new Set(merged).size === merged.length) return merged
  const removed = new Set(base.filter(id => !ours.includes(id) || !theirs.includes(id)))
  const result = theirs.filter(id => !removed.has(id))
  ours.forEach((id, index) => {
    if (result.includes(id) || removed.has(id)) return
    let before = index - 1
    while (before >= 0 && !result.includes(ours[before])) before--
    // After the neighbour and after anything the other side added right there.
    let at = before < 0 ? 0 : result.indexOf(ours[before]) + 1
    while (at < result.length && !base.includes(result[at]) && !ours.includes(result[at])) at++
    result.splice(at, 0, id)
  })
  return result
}

function mergeMeanings(base, ours, theirs) {
  const merged = {}
  for (const symbol of new Set([...Object.keys(theirs), ...Object.keys(ours)])) {
    let value
    if (sameRecord(theirs[symbol], base[symbol]) || sameRecord(ours[symbol], theirs[symbol])) value = ours[symbol]
    else if (sameRecord(ours[symbol], base[symbol])) value = theirs[symbol]
    else return null
    if (value !== undefined) merged[symbol] = value
  }
  return merged
}

const validIds = value => Array.isArray(value) && value.length <= 10000 && value.every(id => typeof id === 'string')
const isObject = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value)

// A project or template record changed on both sides. Fields merge
// independently; a project also merges its task order, dictionary (as a set)
// and symbol meanings (by symbol). The base is the small record the sender last
// synced: project metadata or a template, never document content.
export const MERGEABLE_RECORD = /^(project|customTemplates|documentTemplates):/
export function reconcileRecord(recordKey, base, ours, theirs) {
  const project = recordKey.startsWith('project:')
  if (!MERGEABLE_RECORD.test(recordKey) || !isObject(base) || !isObject(ours) || !isObject(theirs) || base.id !== ours.id || ours.id !== theirs.id) return null
  if (project && (!validIds(base.taskIds) || !validIds(ours.taskIds) || !validIds(theirs.taskIds))) return null
  const merged = {}
  for (const key of new Set([...Object.keys(theirs), ...Object.keys(ours)])) {
    let value
    if (sameRecord(theirs[key], base[key]) || sameRecord(ours[key], theirs[key])) value = ours[key]
    else if (sameRecord(ours[key], base[key])) value = theirs[key]
    else if (!project) return null
    else if (key === 'taskIds') value = mergeOrder(base.taskIds, ours.taskIds, theirs.taskIds)
    else if (key === 'spellcheckWords' && validIds(base[key]) && validIds(ours[key]) && validIds(theirs[key])) {
      const removed = new Set(base[key].filter(word => !ours[key].includes(word)))
      try { value = sanitizePersonalWords([...theirs[key], ...ours[key]].filter(word => !removed.has(word))) } catch { return null }
    } else if (key === 'mathSymbolMeanings' && isObject(base[key]) && isObject(ours[key]) && isObject(theirs[key])) {
      value = mergeMeanings(base[key], ours[key], theirs[key])
      if (!value) return null
      value = sanitizeMathSymbolMeanings(value)
    } else return null
    if (value !== undefined) merged[key] = value
  }
  return merged
}

// A record patch carries the fields that changed and, for a manuscript, one
// splice of top-level blocks between the unchanged start and end. Typing in a
// long document then sends one paragraph instead of the whole record.
const MAX_PATCH_FIELDS = 256
export function recordPatch(before, after) {
  if (!isObject(before) || !isObject(after)) return null
  const set = {}, unset = []
  for (const key of Object.keys(after)) if (key !== 'document' && after[key] !== undefined && !sameRecord(before[key], after[key])) set[key] = after[key]
  for (const key of Object.keys(before)) if (before[key] !== undefined && after[key] === undefined) unset.push(key)
  const patch = { set, unset }
  const { document: old } = before, { document: next } = after
  if (next !== undefined && !sameRecord(old, next)) {
    const oldShell = isObject(old) && Array.isArray(old.content) ? { ...old, content: undefined } : null
    const nextShell = isObject(next) && Array.isArray(next.content) ? { ...next, content: undefined } : null
    if (oldShell && nextShell && sameRecord(oldShell, nextShell)) {
      const a = old.content, b = next.content
      let start = 0
      while (start < a.length && start < b.length && sameRecord(a[start], b[start])) start++
      let end = 0
      while (end < a.length - start && end < b.length - start && sameRecord(a[a.length - 1 - end], b[b.length - 1 - end])) end++
      patch.splice = [start, a.length - start - end, b.slice(start, b.length - end)]
    } else set.document = next
  }
  return patch
}

// Applies a patch from an untrusted peer. Returns null for a malformed patch
// or one that does not fit `before`; the caller then asks for the full record.
export function applyRecordPatch(before, patch) {
  if (!isObject(before) || !isObject(patch) || !isObject(patch.set) || !Array.isArray(patch.unset)) return null
  if (Object.keys(patch.set).length > MAX_PATCH_FIELDS || patch.unset.length > MAX_PATCH_FIELDS || !patch.unset.every(key => typeof key === 'string')) return null
  const after = { ...before }
  for (const key of patch.unset) delete after[key]
  for (const [key, value] of Object.entries(patch.set)) {
    if (key === '__proto__') return null
    after[key] = value
  }
  if (patch.splice !== undefined) {
    const [start, remove, insert] = Array.isArray(patch.splice) ? patch.splice : []
    const content = before.document?.content
    if (Object.hasOwn(patch.set, 'document') || !isObject(before.document) || !Array.isArray(content) || !Number.isSafeInteger(start) || !Number.isSafeInteger(remove) || start < 0 || remove < 0 || start + remove > content.length || !Array.isArray(insert)) return null
    after.document = { ...before.document, content: [...content.slice(0, start), ...insert, ...content.slice(start + remove)] }
  }
  return after
}

export function pdfRecordInput(records, id) {
  const task = records[`task:${id}`]
  if (task) {
    const { projectId: _projectId, ...document } = withoutNotes(task)
    return { document, template: records[`documentTemplates:${task.activeDocumentTemplateId}`] || null }
  }
  if (id.startsWith('compilation-')) {
    const project = records[`project:${id.slice(12)}`]
    if (project) return { project, tasks: project.taskIds.map(taskId => pdfRecordInput(records, taskId)) }
  }
  return null
}

export const pdfCompileInput = input => ({ source: input.source, images: input.images || [], assets: input.assets || [] })

export function workspaceRecords(workspace) {
  const records = Object.create(null)
  for (const project of workspace?.projects || []) {
    records[`project:${project.id}`] = { id: project.id, name: project.name, taskIds: project.tasks.map(task => task.id), spellcheckWords: sanitizePersonalWords(project.spellcheckWords || []), mathSymbolMeanings: sanitizeMathSymbolMeanings(project.mathSymbolMeanings) }
    for (const task of project.tasks) {
      const { updatedAt: _updatedAt, sourceTrusted: _sourceTrusted, ...data } = task
      records[`task:${task.id}`] = { ...data, projectId: project.id }
    }
  }
  for (const type of ['customTemplates', 'documentTemplates']) for (const item of workspace?.[type] || []) {
    const { untrusted: _untrusted, ...data } = item
    records[`${type}:${item.id}`] = data
  }
  return records
}

export function recordsWorkspace(records, local) {
  const projects = []
  const localTasks = new Map((local?.projects || []).flatMap(project => project.tasks.map(task => [task.id, task])))
  const localRecords = workspaceRecords(local)
  for (const [key, value] of Object.entries(records)) {
    if (!key.startsWith('project:') || !value) continue
    const tasks = Object.entries(records).filter(([id, task]) => id.startsWith('task:') && task?.projectId === value.id)
      .map(([, task]) => {
        const { projectId: _projectId, ...data } = task
        const templateKey = `documentTemplates:${task.activeDocumentTemplateId}`
        const unchanged = sameRecord(withoutNotes(localRecords[`task:${task.id}`]), withoutNotes(task)) && sameRecord(localRecords[templateKey], records[templateKey])
        return { ...data, updatedAt: Date.now(), sourceTrusted: unchanged ? localTasks.get(task.id)?.sourceTrusted === true : false }
      }).sort((a, b) => {
        const ai = value.taskIds.indexOf(a.id), bi = value.taskIds.indexOf(b.id)
        return (ai < 0 ? Infinity : ai) - (bi < 0 ? Infinity : bi)
      })
    if (!tasks.length) continue
    const previous = local?.projects?.find(project => project.id === value.id)
    projects.push({ id: value.id, name: value.name, tasks, activeTaskId: tasks.some(task => task.id === previous?.activeTaskId) ? previous.activeTaskId : tasks[0].id, spellcheckWords: sanitizePersonalWords(value.spellcheckWords || []), mathSymbolMeanings: sanitizeMathSymbolMeanings(value.mathSymbolMeanings) })
  }
  // A concurrent project deletion must not hide a task that another device saved.
  const orphans = Object.entries(records).filter(([id, task]) => id.startsWith('task:') && task && !projects.some(project => project.id === task.projectId))
  for (const [, task] of orphans) {
    let project = projects.find(item => item.id === task.projectId)
    if (!project) { project = { id: task.projectId, name: 'Dự án được khôi phục', tasks: [], activeTaskId: task.id, spellcheckWords: [], mathSymbolMeanings: {} }; projects.push(project) }
    const { projectId: _projectId, ...data } = task
    project.tasks.push({ ...data, updatedAt: Date.now(), sourceTrusted: false })
  }
  const templates = {}
  for (const type of ['customTemplates', 'documentTemplates']) templates[type] = Object.entries(records).filter(([id, value]) => id.startsWith(`${type}:`) && value)
    .map(([id, value]) => ({ ...value, untrusted: sameRecord(localRecords[id], value) ? local?.[type]?.find(item => item.id === value.id)?.untrusted === true : true }))
  const activeProjectId = projects.some(project => project.id === local?.activeProjectId) ? local.activeProjectId : projects[0]?.id
  return { ...local, ...templates, version: 1, projects, activeProjectId }
}

export function recordChanges(baseline, current) {
  return [...new Set([...Object.keys(baseline || {}), ...Object.keys(current)])]
    .filter(key => !sameRecord(baseline?.[key], current[key]))
    .map(key => ({ key, value: current[key] ?? null }))
}

// Rebase edits made while a network request was running. Both versions survive.
export function rebaseSyncWorkspace(submitted, live, received) {
  const base = workspaceRecords(submitted), ours = workspaceRecords(live), theirs = workspaceRecords(received)
  let recovered = 0
  for (const change of recordChanges(base, ours)) {
    if (sameRecord(theirs[change.key], base[change.key]) || sameRecord(theirs[change.key], change.value)) theirs[change.key] = change.value
    else if (change.value && change.key.startsWith('task:')) {
      const merged = reconcileTask(taskBase(base[change.key], stableJSON, change.value), change.value, theirs[change.key])
      if (merged) { theirs[change.key] = merged; continue }
      const id = `task-${crypto.randomUUID()}`
      theirs[`task:${id}`] = { ...change.value, id, title: `${change.value.title} — bản sửa trong lúc đồng bộ`.slice(0, 160) }
      recovered++
    } else if (change.value) {
      // Preserve local metadata and templates; remote tasks remain independently stored.
      const merged = reconcileRecord(change.key, base[change.key], change.value, theirs[change.key])
      if (merged) { theirs[change.key] = merged; continue }
      if (change.key.startsWith('project:')) theirs[change.key] = change.value
      else {
        const prefix = change.key.split(':')[0]
        const id = `${prefix === 'customTemplates' ? 'custom-' : 'layout-'}${crypto.randomUUID()}`
        theirs[`${prefix}:${id}`] = { ...change.value, id, name: `${change.value.name} — bản sao`.slice(0, 120) }
      }
      recovered++
    }
  }
  return { workspace: recordsWorkspace(theirs, live), recovered }
}
