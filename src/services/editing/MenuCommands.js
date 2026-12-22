// Every menu entry as a flat list for the command palette. Entries that ask a
// question first (delete) stay in the menu, where the question is shown.
// An entry already offered is skipped: same `command` id as one in `taken` or
// an earlier menu, or the very same action listed in two menus.
export function menuCommands(menus, icon, taken = []) {
  const known = new Set(taken.map(command => command.id))
  const commands = []
  const visit = (items, path) => items.forEach((item, index) => {
    if (item === 'separator' || item.confirm) return
    if (item.items) { visit(item.items, [...path, item.label]); return }
    if (known.has(item.command) || known.has(item.run)) return
    if (item.command) known.add(item.command)
    if (item.run) known.add(item.run)
    const label = `${item.label} · ${path.join(' · ')}`
    commands.push({ id: `menu-${path.join('-')}-${index}`, label, Icon: item.Icon || icon, disabled: item.disabled, run: item.run })
  })
  for (const menu of menus) visit(menu.items, [menu.label])
  return commands
}
