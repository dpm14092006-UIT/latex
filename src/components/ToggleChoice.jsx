import { Moon, Sun } from 'lucide-react'

// A setting with exactly two values: one click switches to the other one.
// Both values stay visible so the current choice is never hidden in a menu.
export default function ToggleChoice({ label, value, options, onChange, disabled = false, className = '', showLabel = false }) {
  const [first, second] = options
  const current = value === second[0] ? second : first
  const other = current === first ? second : first
  return <button
    type="button"
    className={`toggle-choice ${className}`.trim()}
    aria-label={label}
    data-value={current[0]}
    title={`${label}: ${current[1]} — bấm để chuyển sang ${other[1]}`}
    disabled={disabled}
    onClick={() => onChange(other[0])}
  >
    {showLabel && <span className="toggle-choice-label">{label}</span>}
    <span className="toggle-choice-track" aria-hidden="true">
      {options.map(([id, text, Icon]) => <span key={id} className={id === current[0] ? 'is-on' : undefined}>{Icon && <Icon size={13} />}{text}</span>)}
    </span>
  </button>
}

// Light/dark switch shown on every screen (title bar, start screen, focus mode).
export function ThemeToggle({ theme, onToggle, className = '' }) {
  const dark = theme === 'dark'
  return <button type="button" data-testid="theme-toggle" className={`theme-toggle ${className}`.trim()} onClick={onToggle} aria-label={dark ? 'Chuyển sang nền sáng' : 'Chuyển sang nền tối'} title={dark ? 'Đang dùng nền tối — bấm để chuyển sang nền sáng' : 'Đang dùng nền sáng — bấm để chuyển sang nền tối'}>{dark ? <Sun size={16} /> : <Moon size={16} />}</button>
}
