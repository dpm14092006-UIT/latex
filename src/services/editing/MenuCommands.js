import { foldSearchText } from './TextSearch.js'

// Every menu entry as a flat list for the command palette. Entries that ask a
// question first (delete) stay in the menu, where the question is shown.
// The same action in two menus is listed once: same `command` id or same `run`.
export function menuCommands(menus, icon) {
  const known = new Set()
  const commands = []
  const visit = (items, path) => items.forEach((item, index) => {
    if (item === 'separator' || item.confirm || item.menuOnly) return
    if (item.items) { visit(item.items, [...path, item.label]); return }
    if (known.has(item.command) || known.has(item.run)) return
    if (item.command) known.add(item.command)
    if (item.run) known.add(item.run)
    commands.push({
      id: item.command || `menu-${path.join('-')}-${index}`, label: item.commandLabel || item.label, detail: path.join(' › '),
      // The name the usage meter knows; names the user typed are never counted.
      name: item.userNamed ? null : item.label,
      hint: item.hint, keywords: item.keywords, Icon: item.Icon || icon, disabled: item.disabled, run: item.run,
    })
  })
  for (const menu of menus) visit(menu.items, [menu.label])
  return commands
}

const RECENT = 5
const LIMIT = 40
const USUAL = ['new-task', 'export', 'formula', 'insert-citation', 'references', 'search-project', 'templates', 'manager']

// 0 the label starts with the query, 1 a word does, 2 it is inside the label, 3 it is spread over label and menu path.
function score(command, needle) {
  const label = foldSearchText(command.label)
  const position = label.indexOf(needle)
  if (position === 0) return 0
  if (position > 0) return label[position - 1] === ' ' ? 1 : 2
  const text = `${label} ${foldSearchText(`${command.detail || ''} ${command.keywords || ''}`)}`
  return needle.split(/\s+/u).every(word => text.includes(word)) ? 3 : -1
}

/** Palette groups: recent documents and usual commands first, then the best matches of a query. */
export function paletteGroups(commands, query) {
  const needle = foldSearchText(query)
  const documents = commands.filter(command => command.document), actions = commands.filter(command => !command.document)
  if (!needle) {
    const recent = [...documents].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)).slice(0, RECENT)
    const usual = USUAL.map(id => actions.find(command => command.id === id)).filter(command => command && !command.disabled)
    return [{ label: 'Mở gần đây', items: recent }, { label: 'Thường dùng', items: usual }].filter(group => group.items.length)
  }
  const best = (label, items) => {
    const found = items.map(command => ({ command, score: score(command, needle) })).filter(match => match.score >= 0)
      .sort((a, b) => Boolean(a.command.disabled) - Boolean(b.command.disabled) || a.score - b.score || (b.command.updatedAt || 0) - (a.command.updatedAt || 0))
    return { label, items: found.slice(0, LIMIT).map(match => match.command), score: found[0]?.score }
  }
  return [best('Lệnh', actions), best('Tài liệu', documents)].filter(group => group.items.length)
    .sort((a, b) => a.score - b.score).map(({ label, items }) => ({ label, items }))
}
