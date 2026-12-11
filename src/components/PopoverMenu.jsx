import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ChevronLeft, ChevronRight } from 'lucide-react'

// A small Google Docs–style menu. Items: { label, Icon, run, disabled, danger,
// hint, items (submenu), confirm (question shown before `run`) } or 'separator'.
// The panel uses fixed positioning so scrolling lists and the sidebar's
// overflow never clip it.
export default function PopoverMenu({ label, title, className = '', children, items, align = 'start', onOpenChange, testId }) {
  const [open, setOpen] = useState(false)
  const [stack, setStack] = useState([])
  const [position, setPosition] = useState(null)
  const triggerRef = useRef(null), panelRef = useRef(null)
  const view = stack.at(-1) || { items }
  const close = (restoreFocus = true) => {
    setOpen(false); setStack([]); onOpenChange?.(false)
    if (restoreFocus) triggerRef.current?.focus()
  }
  const toggle = event => {
    event.stopPropagation()
    if (open) { close(false); return }
    setOpen(true); setStack([]); onOpenChange?.(true)
  }
  useLayoutEffect(() => {
    if (!open) return
    const trigger = triggerRef.current?.getBoundingClientRect(), panel = panelRef.current
    if (!trigger || !panel) return
    const width = panel.offsetWidth, height = panel.offsetHeight
    let left = align === 'end' ? trigger.right - width : trigger.left
    left = Math.max(8, Math.min(left, window.innerWidth - width - 8))
    let top = trigger.bottom + 4
    if (top + height > window.innerHeight - 8) top = Math.max(8, trigger.top - height - 4)
    setPosition({ top, left })
  }, [open, stack, align])
  useEffect(() => {
    if (!open) return
    panelRef.current?.querySelector('button:not(:disabled)')?.focus()
  }, [open, stack])
  useEffect(() => {
    if (!open) return
    const outside = event => { if (!panelRef.current?.contains(event.target) && !triggerRef.current?.contains(event.target)) close(false) }
    const keyboard = event => {
      if (event.isComposing) return
      if (event.key === 'Escape') {
        event.preventDefault(); event.stopPropagation()
        if (stack.length) setStack(current => current.slice(0, -1)); else close()
        return
      }
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
      const buttons = [...(panelRef.current?.querySelectorAll('button:not(:disabled)') || [])]
      if (!buttons.length) return
      event.preventDefault()
      const index = buttons.indexOf(document.activeElement)
      const next = event.key === 'ArrowDown' ? (index + 1) % buttons.length : (index - 1 + buttons.length) % buttons.length
      buttons[next].focus()
    }
    // Close only when the trigger itself moves (its scroll container or the
    // window); unrelated panes such as the PDF preview may scroll on their own.
    const dismiss = event => {
      const target = event.target
      if (panelRef.current?.contains(target)) return
      if (event.type === 'resize' || target === document || target?.contains?.(triggerRef.current)) close(false)
    }
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('keydown', keyboard, true)
    window.addEventListener('resize', dismiss)
    document.addEventListener('scroll', dismiss, true)
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('keydown', keyboard, true)
      window.removeEventListener('resize', dismiss)
      document.removeEventListener('scroll', dismiss, true)
    }
  })
  const choose = item => {
    if (item.items) { setStack(current => [...current, { title: item.label, items: item.items }]); return }
    if (item.confirm) { setStack(current => [...current, { title: item.label, confirm: item }]); return }
    close()
    item.run?.()
  }
  return <>
    <button ref={triggerRef} type="button" className={className} title={title} aria-label={label} data-testid={testId} aria-haspopup="menu" aria-expanded={open} onClick={toggle} onDoubleClick={event => event.stopPropagation()}>{children}</button>
    {open && createPortal(<div ref={panelRef} className="popover-menu" role="menu" aria-label={view.title || label} style={position ? { top: position.top, left: position.left } : { visibility: 'hidden', top: 0, left: 0 }} onClick={event => event.stopPropagation()}>
      {stack.length > 0 && <button type="button" role="menuitem" className="popover-menu-back" onClick={() => setStack(current => current.slice(0, -1))}><ChevronLeft size={14} /><span>{view.title}</span></button>}
      {view.confirm ? <div className="popover-menu-confirm">
        <p>{view.confirm.confirm}</p>
        <div><button type="button" role="menuitem" className="popover-menu-danger" onClick={() => { close(); view.confirm.run?.() }}>{view.confirm.confirmLabel || view.confirm.label}</button><button type="button" role="menuitem" onClick={() => setStack(current => current.slice(0, -1))}>Hủy</button></div>
      </div> : view.items.map((item, index) => item === 'separator'
        ? <hr key={`separator-${index}`} />
        : <button type="button" role="menuitem" key={`${item.label}-${index}`} data-testid={item.testId} disabled={item.disabled} className={item.danger ? 'popover-menu-danger' : undefined} aria-current={item.current ? 'true' : undefined} onClick={() => choose(item)}>
          {item.Icon ? <item.Icon size={14} /> : <span className="popover-menu-icon" />}
          <span>{item.label}</span>
          {item.items ? <ChevronRight size={13} /> : item.hint ? <kbd>{item.hint}</kbd> : null}
        </button>)}
      {!view.confirm && !view.items.length && <p className="popover-menu-empty">Không có lựa chọn.</p>}
    </div>, triggerRef.current?.closest('.mono-root') || document.body)}
  </>
}
