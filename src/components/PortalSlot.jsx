import { useLayoutEffect, useRef, useState } from 'react'

// A pane rendered once through a portal into `host` and moved between
// layouts by moving the host element. React keeps the pane mounted, so
// switching "Chỉ soạn" / "Chia đôi" / "Chỉ PDF" no longer unmounts the editor
// (TipTap tears down and rebuilds every node view, i.e. the whole manuscript
// and its formulas) or the PDF viewer (pdf.js renders the pages again).
// `display: contents` keeps the host out of the flex layout of its slot.
export function usePortalHost() {
  const [host] = useState(() => {
    const element = document.createElement('div')
    element.style.display = 'contents'
    return element
  })
  return host
}

export function PortalSlot({ host }) {
  const slotRef = useRef(null)
  useLayoutEffect(() => {
    const slot = slotRef.current
    slot.appendChild(host)
    return () => { if (host.parentNode === slot) slot.removeChild(host) }
  }, [host])
  return <div ref={slotRef} style={{ display: 'contents' }} />
}
