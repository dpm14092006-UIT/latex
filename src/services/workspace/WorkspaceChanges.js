// Writes the workspace as JSON for the store, leaving out what it already has:
// a document that is still the same object goes as its id, a picture or
// attached file the store has named goes as that name (rust/crates/store).
import { storedFile } from './StoredFiles.js'

export function createWorkspaceChanges() {
  let stored = null
  // By the object that holds the text: ProseMirror reuses the attributes of an
  // untouched picture, and the name goes when the picture does.
  const names = new WeakMap()

  function encode(workspace, whole = false) {
    const partial = !whole && stored !== null
    const sent = []
    const projects = partial
      ? workspace.projects.map(project => ({ ...project, tasks: project.tasks.map(task => stored.has(task) ? task.id : task) }))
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
    if (!reply?.saved || !Array.isArray(reply.stored)) { stored = null; return }
    stored = new WeakSet(tasks)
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
