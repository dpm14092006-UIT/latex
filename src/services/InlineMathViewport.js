/**
 * Keep KaTeX trees near the viewport. Repeated inline equations share a
 * measured skeleton with the same break points and vertical struts. Unique
 * equations, complex layouts and small manuscripts always render in full.
 */
const pools = new WeakMap()
// JavaScript strings may use two bytes per UTF-16 code unit. Count that
// conservative size so multiple open editors cannot each retain a full pool.
const MAX_EDITOR_POOL_HTML_BYTES = 4 * 1024 * 1024
const MAX_APP_POOL_HTML_BYTES = 12 * 1024 * 1024
let appPooledHtmlBytes = 0

function estimateHtmlBytes(html) {
  return html.length * 2
}

function skeleton(sample) {
  const math = sample.querySelector('.katex-html')
  if (!math?.children.length || !sample.isConnected) return null
  const shell = document.createElement('span')
  shell.className = 'katex'
  const row = shell.appendChild(math.cloneNode(false))
  for (const base of math.children) {
    const strut = base.firstElementChild
    if (base.className !== 'katex-base' || strut?.className !== 'katex-strut') return null
    const style = getComputedStyle(base)
    const width = parseFloat(style.width) / parseFloat(style.fontSize)
    if (!Number.isFinite(width) || width <= 0) return null
    const box = row.appendChild(base.cloneNode(false))
    box.style.width = width + 'em'
    box.appendChild(strut.cloneNode(false))
  }
  return shell
}

function createPool() {
  const groups = new Map()
  const views = new WeakMap()
  let pooledHtmlBytes = 0
  const observer = new IntersectionObserver(entries => {
    for (const entry of entries) {
      const view = views.get(entry.target)
      if (!view) continue
      view.near = entry.isIntersecting
      refresh(entry.target, view)
    }
  }, { rootMargin: '1600px 0px', scrollMargin: '1600px 0px' })

  function refresh(target, view) {
    const { group } = view
    const full = view.near || !group.shell || target === group.sample
    if (full === view.full && (full || view.shell === group.shell)) return
    if (full) {
      target.removeAttribute('aria-label')
      target.innerHTML = group.html
    } else {
      target.setAttribute('aria-label', target.dataset.latex)
      target.replaceChildren(group.shell.cloneNode(true))
    }
    view.full = full
    view.shell = group.shell
  }

  function measure(group, force = false) {
    if (group.members.size < 13) return
    // One editor render can add hundreds of identical formulas before the
    // first microtask runs. Measure the shared skeleton once for that batch.
    if (group.shell && !force) return
    // Keep the expensive HTML only once a formula is common enough to need
    // virtualization. Unique formulas already have their rendered DOM and
    // should not also remain as large strings in this pool.
    const shell = skeleton(group.sample)
    if (!shell) {
      group.unsupported = true
      return
    }
    if (!group.html) {
      const html = group.sample.innerHTML
      const htmlBytes = estimateHtmlBytes(html)
      if (pooledHtmlBytes + htmlBytes > MAX_EDITOR_POOL_HTML_BYTES || appPooledHtmlBytes + htmlBytes > MAX_APP_POOL_HTML_BYTES) {
        group.unsupported = true
        return
      }
      group.html = html
      group.htmlBytes = htmlBytes
      pooledHtmlBytes += htmlBytes
      appPooledHtmlBytes += htmlBytes
    }
    group.shell = shell
    for (const target of group.members) {
      if (!group.observed) observer.observe(target)
      refresh(target, views.get(target))
    }
    group.observed = true
  }

  function scheduleMeasure(group) {
    if (group.measureScheduled || group.unsupported || group.shell) return
    group.measureScheduled = true
    queueMicrotask(() => {
      group.measureScheduled = false
      measure(group)
      if (document.fonts.status === 'loading' && !group.fontReadyScheduled) {
        group.fontReadyScheduled = true
        document.fonts.ready.then(() => {
          group.fontReadyScheduled = false
          measure(group, true)
        })
      }
    })
  }

  return (target, html) => {
    const key = target.dataset.latex
    let group = groups.get(key)
    if (!group) {
      group = { members: new Set(), html: null, shell: null, sample: target, observed: false, measureScheduled: false, fontReadyScheduled: false }
      groups.set(key, group)
    }
    group.members.add(target)
    const view = { group, near: false, full: true }
    views.set(target, view)
    if (group.members.size < 13) target.innerHTML = html
    else if (group.members.size === 13 || (!group.shell && !group.unsupported)) {
      target.innerHTML = html
      // Defer measurement until the editor is attached and math fonts loaded.
      scheduleMeasure(group)
    } else {
      if (group.unsupported || !group.shell) target.innerHTML = html
      else {
        if (group.observed) observer.observe(target)
        refresh(target, view)
      }
    }
    return () => {
      if (group.observed) observer.unobserve(target)
      views.delete(target)
      group.members.delete(target)
      if (!group.members.size) {
        if (group.html !== null) {
          pooledHtmlBytes -= group.htmlBytes
          appPooledHtmlBytes -= group.htmlBytes
        }
        groups.delete(key)
      }
      else {
        const removedSample = target === group.sample
        if (removedSample) group.sample = group.members.values().next().value
        if (group.members.size < 13 && group.html !== null) {
          for (const member of group.members) {
            observer.unobserve(member)
            const memberView = views.get(member)
            if (memberView?.full === false) {
              member.removeAttribute('aria-label')
              member.innerHTML = group.html
              memberView.full = true
              memberView.shell = null
            }
          }
          pooledHtmlBytes -= group.htmlBytes
          appPooledHtmlBytes -= group.htmlBytes
          group.html = null
          group.htmlBytes = 0
          group.shell = null
          group.observed = false
        } else if (removedSample && group.html) {
          const sampleView = views.get(group.sample)
          if (sampleView?.full === false) {
            group.sample.removeAttribute('aria-label')
            group.sample.innerHTML = group.html
            sampleView.full = true
          }
          if (group.observed && !group.unsupported) measure(group)
        }
      }
    }
  }
}

export function mountInlineMath(editor, target, html) {
  if (window.desktopAPI?.accessibilityEnabled || typeof IntersectionObserver === 'undefined' || !document.fonts || editor.state.doc.childCount < 250) {
    target.innerHTML = html
    return
  }
  if (!pools.has(editor)) pools.set(editor, createPool())
  return pools.get(editor)(target, html)
}
