function aborted(signal) {
  return signal?.aborted
}

const MAX_REVIEW_SNAPSHOT_BYTES = 128 * 1024 * 1024
export class ProjectReviewSnapshotTooLarge extends Error {
  constructor() {
    super('Bản kiểm tra vượt quá 128 MB dữ liệu. Hãy kiểm tra từng chương hoặc giảm tài nguyên rồi thử lại.')
    this.name = 'ProjectReviewSnapshotTooLarge'
  }
}

function copyNode(node) {
  const copy = { type: node.type }
  if (node.text !== undefined) copy.text = node.text
  if (node.attrs !== undefined) {
    copy.attrs = { ...node.attrs }
  }
  if (node.marks !== undefined) copy.marks = node.marks.map(mark => ({ ...mark, ...(mark.attrs ? { attrs: { ...mark.attrs } } : {}) }))
  if (Array.isArray(node.content)) copy.content = []
  return copy
}

/** Build a compact review-only snapshot that preserves audited image/asset data and yields between chunks. */
export async function createProjectReviewSnapshot(project, { signal, yieldControl = () => new Promise(resolve => setTimeout(resolve, 0)), chunkSize = 1200, maxBytes = MAX_REVIEW_SNAPSHOT_BYTES } = {}) {
  let visited = 0
  let bytes = (String(project.id || '').length + String(project.name || '').length) * 2
  if (bytes > maxBytes) throw new ProjectReviewSnapshotTooLarge()
  const tasks = []
  const accountValue = value => {
    const stack = [value]
    const seen = new WeakSet()
    while (stack.length) {
      const item = stack.pop()
      if (typeof item === 'string') bytes += item.length * 2
      else if (item && typeof item === 'object') {
        if (seen.has(item)) continue
        seen.add(item)
        bytes += Array.isArray(item) ? 24 : 32
        for (const [key, child] of Object.entries(item)) {
          bytes += key.length * 2
          stack.push(child)
        }
      }
      if (bytes > maxBytes) throw new ProjectReviewSnapshotTooLarge()
    }
  }
  const accountNode = source => {
    accountValue(source.text)
    accountValue(source.attrs)
    accountValue(source.marks)
  }
  for (const task of project.tasks) {
    if (aborted(signal)) throw new DOMException('Đã hủy rà soát dự án.', 'AbortError')
    const bibliography = task.settings?.bibliography ?? ''
    const settings = { bibliography }
    bytes += (String(task.id || '').length + String(task.title || '').length) * 2
    accountValue(bibliography)
    if (bytes > maxBytes) throw new ProjectReviewSnapshotTooLarge()
    const document = copyNode(task.document)
    accountNode(task.document)
    visited++
    const stack = [{ source: task.document, target: document }]
    while (stack.length) {
      if (aborted(signal)) throw new DOMException('Đã hủy rà soát dự án.', 'AbortError')
      const { source, target } = stack.pop()
      const children = source.content || []
      for (const child of children) {
        if (aborted(signal)) throw new DOMException('Đã hủy rà soát dự án.', 'AbortError')
        const copied = copyNode(child)
        accountNode(child)
        target.content.push(copied)
        if (Array.isArray(child.content)) stack.push({ source: child, target: copied })
        if (++visited >= chunkSize) {
          visited = 0
          await yieldControl()
        }
      }
    }
    for (const asset of task.assets || []) {
      accountValue(asset)
    }
    tasks.push({
      id: task.id,
      title: task.title,
      includeInCompilation: task.includeInCompilation,
      sourceEdited: task.sourceEdited,
      compilationPageBreak: task.compilationPageBreak,
      document,
      settings,
      assets: task.assets || [],
    })
  }
  if (aborted(signal)) throw new DOMException('Đã hủy rà soát dự án.', 'AbortError')
  return { id: project.id, name: project.name, tasks }
}
