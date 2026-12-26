// Writes the workspace as JSON for the store, leaving out what it already has:
// a document that is still the same object goes as its id, one with a few new
// blocks as those blocks, a picture or attached file the store has named as that
// name (rust/crates/store).
import { storedFile } from './StoredFiles.js'

/**
 * The blocks that differ between two states of a document, which share every
 * block that did not change (see editorSnapshot). Null when that saves nothing.
 */
export function documentEdit(before, after) {
  const old = before?.content, content = after?.content
  if (!Array.isArray(old) || !Array.isArray(content) || before.type !== after.type || JSON.stringify(before.attrs) !== JSON.stringify(after.attrs)) return null
  const shorter = Math.min(old.length, content.length)
  let from = 0, end = 0
  while (from < shorter && old[from] === content[from]) from += 1
  while (end < shorter - from && old[old.length - 1 - end] === content[content.length - 1 - end]) end += 1
  const insert = content.slice(from, content.length - end)
  return insert.length * 2 < content.length ? { from, remove: old.length - end - from, size: content.length, insert } : null
}

export function createWorkspaceChanges() {
  let stored = null
  // The document and revision the store has, by the id of its task.
  let bases = new Map()
  // By the object that holds the text: ProseMirror reuses the attributes of an
  // untouched picture, and the name goes when the picture does.
  const names = new WeakMap()

  function withEdit(task) {
    const base = bases.get(task.id)
    const edit = base && documentEdit(base.document, task.document)
    return edit ? { ...task, document: undefined, documentEdit: { base: base.revision, ...edit } } : task
  }

  function encode(workspace, whole = false) {
    const partial = !whole && stored !== null
    const sent = []
    const projects = partial
      ? workspace.projects.map(project => ({ ...project, tasks: project.tasks.map(task => stored.has(task) ? task.id : withEdit(task)) }))
      : workspace.projects
    const text = JSON.stringify({ ...workspace, projects }, function (key, value) {
      if ((key !== 'src' && key !== 'data') || typeof value !== 'string' || storedFile(value)) return value
      const known = partial && names.get(this)
      if (known && known.key === key && known.value === value) return known.name
      sent.push({ holder: this, key, value })
      return value
    })
    return { text, whole: !partial, sent, tasks: workspace.projects.flatMap(project => project.tasks) }
  }

  /** Takes the answer to a save. Without one from the store, the next is whole. */
  function accept({ sent, tasks }, reply) {
    if (!reply?.saved || !Array.isArray(reply.stored)) { stored = null; bases = new Map(); return }
    stored = new WeakSet(tasks)
    const revisions = new Map(reply.revisions)
    bases = new Map(tasks.flatMap(task => {
      const base = revisions.has(task.id) ? { document: task.document, revision: revisions.get(task.id) } : bases.get(task.id)
      return base ? [[task.id, base]] : []
    }))
    if (reply.stored.length !== sent.length) return
    sent.forEach(({ holder, key, value }, index) => {
      const hash = reply.stored[index]
      if (hash) names.set(holder, { key, value, name: `${key === 'src' ? 'picture' : 'file'}:${hash}` })
    })
  }

  /** Saves through `send(text, options)`, whole when the store asks for it. */
  async function save(workspace, send) {
    for (const whole of [false, true]) {
      const changes = encode(workspace, whole)
      let reply
      try { reply = await send(changes.text, { whole: changes.whole, theme: workspace.theme }) } finally { accept(changes, reply) }
      if (!reply?.retry || changes.whole) return reply
    }
  }

  return { save }
}
