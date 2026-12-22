import { useLayoutEffect, useRef, useState } from 'react'

// Whether a mouse or pen button is held anywhere in the window. Read during
// render; nothing re-renders when it changes, so ordinary clicks cost nothing.
let pointerHeld = false
if (typeof window !== 'undefined') {
  window.addEventListener('pointerdown', () => { pointerHeld = true }, true)
  for (const type of ['pointerup', 'pointercancel']) window.addEventListener(type, () => { pointerHeld = false }, true)
  // Capturing on window also receives every element's blur; only the window's
  // own blur (switching apps mid-press) ends the press.
  window.addEventListener('blur', event => { if (event.target === window) pointerHeld = false }, true)
}

/**
 * Shows a contextual toolbar above the scrolling stage without moving the
 * document under the pointer. A click that leaves a table used to hide the
 * table toolbar between mousedown and mouseup, so the text jumped up and the
 * click landed elsewhere. The toolbar now changes only once the button is
 * released, and the stage scrolls by the toolbar's height so the text keeps
 * its place on screen (when there is room above to scroll).
 */
export function useSteadyToolbar(visible, stageRef) {
  const [settled, setSettled] = useState(visible)
  if (!pointerHeld && settled !== visible) setSettled(visible)
  const shown = pointerHeld ? settled : visible

  // Held back during a press: catch up when the button is released.
  useLayoutEffect(() => {
    if (shown === visible) return
    const release = () => setSettled(visible)
    if (!pointerHeld) { queueMicrotask(release); return }
    window.addEventListener('pointerup', release, { once: true })
    window.addEventListener('pointercancel', release, { once: true })
    return () => { window.removeEventListener('pointerup', release); window.removeEventListener('pointercancel', release) }
  }, [shown, visible])

  const stageTop = useRef(null)
  useLayoutEffect(() => {
    const stage = stageRef.current
    if (!stage) return
    const top = stage.getBoundingClientRect().top
    // Instant: the stage scrolls smoothly, and page measuring restores the offset it read at the start.
    if (stageTop.current !== null && top !== stageTop.current) stage.scrollTo({ top: stage.scrollTop + top - stageTop.current, behavior: 'instant' })
    stageTop.current = top
  }, [shown, stageRef])
  return shown
}
