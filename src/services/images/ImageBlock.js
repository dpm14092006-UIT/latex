import { Node, mergeAttributes } from '@tiptap/core'
import { closeHistory } from '@tiptap/pm/history'
import { acquireImagePreview, imageDimensionsFromDataUrl, imagePreviewCacheStats } from './ImagePreviewCache.js'

if (typeof window !== 'undefined' && window.desktopAPI?.testImagePreviewMode) {
  globalThis.__vietlatexTestImagePreviewCacheStats = imagePreviewCacheStats
}

const previewViews = new WeakMap()
const imageCounts = new WeakMap()
const MIN_PREVIEW_SOURCE_EDGE = 1800 // The controlled 1800 px sweep showed no net preview benefit.
const previewObserver = typeof globalThis.IntersectionObserver === 'function'
  ? new IntersectionObserver(entries => {
    for (const entry of entries) previewViews.get(entry.target)?.setNear(entry.isIntersecting)
  }, { rootMargin: '900px 0px' })
  : null

function documentImageCount(doc) {
  const cached = imageCounts.get(doc)
  if (cached !== undefined) return cached
  let count = 0
  doc.descendants(node => { if (node.type.name === 'imageBlock') count++ })
  imageCounts.set(doc, count)
  return count
}

export const ImageBlock = Node.create({
  name: 'imageBlock',
  group: 'block',
  atom: true,
  draggable: true,
  addAttributes() {
    return {
      src: { default: null, parseHTML: element => (element.querySelector('img') || element).getAttribute('src') },
      alt: { default: '', parseHTML: element => (element.querySelector('img') || element).getAttribute('alt') || '' },
      filename: { default: '', rendered: false },
      caption: { default: '', rendered: false, parseHTML: element => element.querySelector('figcaption')?.textContent || '' },
      label: { default: '', parseHTML: element => (element.querySelector('img') || element).getAttribute('data-label') || '', renderHTML: attrs => attrs.label ? { 'data-label': attrs.label } : {} },
    }
  },
  parseHTML() { return [{ tag: 'figure[data-latex-image]' }, { tag: 'img[data-latex-image]' }] },
  renderHTML({ node, HTMLAttributes }) {
    return ['figure', { 'data-latex-image': 'true', class: 'latex-image-figure' },
      ['img', mergeAttributes(HTMLAttributes, { class: 'latex-image-block', loading: 'lazy', decoding: 'async' })],
      ['figcaption', {}, node.attrs.caption || ''],
    ]
  },
  addNodeView() {
    return ({ node, editor, getPos }) => {
      let current = node
      let originalSrc = ''
      let previewLease = null
      let generation = 0
      let near = false
      let disposed = false
      let usePreview = false
      let previewObserved = false
      const testPreviewMode = window.desktopAPI?.testImagePreviewMode
      const previewAllowed = Boolean(previewObserver && testPreviewMode !== 'original' && (testPreviewMode === 'thumbnail' || !window.desktopAPI?.accessibilityEnabled) && documentImageCount(editor.state.doc) >= 8)
      const dom = document.createElement('figure')
      dom.className = 'latex-image-figure'
      dom.contentEditable = 'false'
      const image = document.createElement('img')
      image.className = 'latex-image-block'
      image.loading = 'lazy'
      image.decoding = 'async'
      const caption = document.createElement('input')
      caption.type = 'text'
      caption.className = 'latex-image-caption'
      caption.placeholder = 'Figure 1. Caption… / Figure ??? (tự nhập số)'
      caption.setAttribute('aria-label', 'Chú thích hình')
      caption.maxLength = 500
      const releasePreview = () => {
        previewLease?.release()
        previewLease = null
      }
      const showSource = () => {
        if (!originalSrc || disposed || (usePreview && !near)) return
        const requestGeneration = ++generation
        if (!usePreview) {
          image.src = originalSrc
          return
        }
        acquireImagePreview(originalSrc).then(lease => {
          if (disposed || !near || requestGeneration !== generation) {
            lease?.release()
            return
          }
          releasePreview()
          if (lease) {
            previewLease = lease
            image.src = lease.url
          } else image.src = originalSrc
        }).catch(() => {
          if (!disposed && near && requestGeneration === generation) image.src = originalSrc
        })
      }
      const setNear = isNear => {
        if (disposed || near === isNear) return
        near = isNear
        if (near) showSource()
        else {
          generation++
          releasePreview()
          image.removeAttribute('src')
        }
      }
      const refresh = () => {
        image.alt = current.attrs.alt || ''
        const nextSrc = current.attrs.src || ''
        if (nextSrc !== originalSrc) {
          originalSrc = nextSrc
          generation++
          releasePreview()
          image.removeAttribute('src')
          const dimensions = imageDimensionsFromDataUrl(originalSrc)
          usePreview = Boolean(previewAllowed && (testPreviewMode === 'thumbnail' || Math.max(dimensions?.width || 0, dimensions?.height || 0) > MIN_PREVIEW_SOURCE_EDGE))
          if (usePreview && !previewObserved) {
            previewObserver.observe(image)
            previewObserved = true
          } else if (!usePreview && previewObserved) {
            previewObserver.unobserve(image)
            previewObserved = false
          }
          if (dimensions) {
            image.width = dimensions.width
            image.height = dimensions.height
            image.style.aspectRatio = `${dimensions.width} / ${dimensions.height}`
          } else {
            image.removeAttribute('width')
            image.removeAttribute('height')
            image.style.removeProperty('aspect-ratio')
          }
          if (!usePreview || near) showSource()
        }
        if (caption.value !== current.attrs.caption) caption.value = current.attrs.caption || ''
        caption.disabled = !editor.isEditable
      }
      const onInput = () => {
        const position = getPos()
        if (!editor.isEditable || typeof position !== 'number') return
        editor.view.dispatch(editor.state.tr.setNodeMarkup(position, undefined, { ...current.attrs, caption: caption.value }))
      }
      const onFocus = () => {
        if (editor.isEditable) editor.view.dispatch(closeHistory(editor.state.tr))
      }
      const onKeyDown = event => {
        if ((event.ctrlKey || event.metaKey) && !event.altKey && ['z', 'y'].includes(event.key.toLowerCase())) {
          event.preventDefault()
          if (event.key.toLowerCase() === 'y' || event.shiftKey) editor.commands.redo()
          else editor.commands.undo()
          return
        }
        if (event.key === 'Enter' && !event.isComposing) {
          event.preventDefault()
          const position = getPos()
          if (typeof position === 'number') editor.commands.focus(position + current.nodeSize)
        }
      }
      const onImageError = () => {
        if (!previewLease || image.getAttribute('src') !== previewLease.url) return
        const failedPreview = previewLease
        previewLease = null
        failedPreview.release({ invalidate: true })
        image.src = originalSrc
      }
      caption.addEventListener('input', onInput)
      caption.addEventListener('focus', onFocus)
      caption.addEventListener('keydown', onKeyDown)
      image.addEventListener('error', onImageError)
      dom.append(image, caption)
      previewViews.set(image, { setNear })
      refresh()
      return {
        dom,
        update(nextNode) {
          if (nextNode.type !== current.type) return false
          current = nextNode
          refresh()
          return true
        },
        stopEvent: event => event.target === caption,
        ignoreMutation: () => true,
        destroy() {
          disposed = true
          generation++
          if (previewObserved) previewObserver?.unobserve(image)
          previewViews.delete(image)
          releasePreview()
          image.removeAttribute('src')
          caption.removeEventListener('input', onInput)
          caption.removeEventListener('focus', onFocus)
          caption.removeEventListener('keydown', onKeyDown)
          image.removeEventListener('error', onImageError)
        },
      }
    }
  },
})
