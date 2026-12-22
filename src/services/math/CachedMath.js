import { mountInlineMath } from './InlineMathViewport.js'
import katex from 'katex'
import { BlockMath, InlineMath } from '@tiptap/extension-mathematics'

// KaTeX builds a DOM tree for every formula each time ProseMirror creates its
// node view. Opening a document creates every view twice (TipTap installs node
// views after the first render), and editing a paragraph recreates the views
// inside it. Rendering each formula to an HTML string once and reusing it
// halves the startup cost of formula-heavy documents and keeps typing cheap.
const MAX_ENTRIES = 4000
const MAX_CHARS = 4 * 1024 * 1024
let chars = 0
const cache = new Map()

export function renderMathHtml(latex, options = {}) {
  const displayMode = Boolean(options.displayMode), throwOnError = options.throwOnError !== false
  const key = `${displayMode ? 'D' : 'I'}${throwOnError ? 'T' : 'F'}${latex}`
  const hit = cache.get(key)
  if (hit !== undefined) {
    // Refresh recency so long documents keep their visible formulas.
    cache.delete(key); cache.set(key, hit)
    return hit
  }
  let html
  try { html = katex.renderToString(latex, { ...options, throwOnError, displayMode }) } catch { html = null }
  const size = key.length + (html?.length || 0)
  if (size > MAX_CHARS) return html
  chars += size
  cache.set(key, html)
  while (cache.size > MAX_ENTRIES || chars > MAX_CHARS) {
    const [oldKey, oldHtml] = cache.entries().next().value
    chars -= oldKey.length + (oldHtml?.length || 0)
    cache.delete(oldKey)
  }
  return html
}

export function clearMathRenderCache() { cache.clear(); chars = 0 }

function mathNodeView({ tag, type, displayMode, errorClass, inner }) {
  return function addNodeView() {
    return ({ node, getPos }) => {
      const wrapper = document.createElement(tag)
      wrapper.className = 'tiptap-mathematics-render'
      if (this.editor.isEditable) wrapper.classList.add('tiptap-mathematics-render--editable')
      wrapper.dataset.type = type
      wrapper.setAttribute('data-latex', node.attrs.latex)
      const target = inner ? wrapper.appendChild(Object.assign(document.createElement('div'), { className: inner })) : wrapper
      const html = renderMathHtml(node.attrs.latex, { ...this.options.katexOptions, displayMode })
      let dispose
      if (html === null) {
        wrapper.textContent = node.attrs.latex
        wrapper.classList.add(errorClass)
      } else if (displayMode) target.innerHTML = html
      else dispose = mountInlineMath(this.editor, target, html)
      const handleClick = event => {
        event.preventDefault()
        event.stopPropagation()
        const pos = getPos()
        if (pos == null) return
        this.options.onClick?.(node, pos)
      }
      if (this.options.onClick) wrapper.addEventListener('click', handleClick)
      return { dom: wrapper, destroy() { dispose?.(); wrapper.removeEventListener('click', handleClick) } }
    }
  }
}

export const CachedBlockMath = BlockMath.extend({
  addNodeView: mathNodeView({ tag: 'div', type: 'block-math', displayMode: true, errorClass: 'block-math-error', inner: 'block-math-inner' }),
})

export const CachedInlineMath = InlineMath.extend({
  addNodeView: mathNodeView({ tag: 'span', type: 'inline-math', displayMode: false, errorClass: 'inline-math-error' }),
})
