import assert from 'node:assert/strict'
import test from 'node:test'
import { mountInlineMath } from '../../../src/services/math/InlineMathViewport.js'

function fakeNode(className = '') {
  return {
    className,
    style: {},
    children: [],
    appendChild(child) { this.children.push(child); return child },
    cloneNode() { return fakeNode(this.className) },
  }
}

function fakeTarget(latex) {
  const strut = { className: 'katex-strut', cloneNode() { return { ...this } } }
  const base = { className: 'katex-base', firstElementChild: strut, style: {}, cloneNode() { return fakeNode(this.className) } }
  const math = { children: [base], cloneNode() { return fakeNode('katex-html') } }
  const attributes = new Map()
  return {
    dataset: { latex },
    isConnected: true,
    innerHTML: '',
    querySelector(selector) { return selector === '.katex-html' ? math : null },
    setAttribute(name, value) { attributes.set(name, value) },
    removeAttribute(name) { attributes.delete(name) },
    hasAttribute(name) { return attributes.has(name) },
    replaceChildren() { this.innerHTML = '[pooled shell]' },
  }
}

test('a later inline formula stays rendered after its repeated group exceeds the pool budget', async () => {
  const globals = ['document', 'window', 'IntersectionObserver', 'getComputedStyle']
  const original = new Map(globals.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]))
  globalThis.window = {}
  globalThis.document = {
    fonts: { status: 'loaded', ready: Promise.resolve() },
    createElement: tag => fakeNode(tag),
  }
  globalThis.IntersectionObserver = class {
    observe() {}
    unobserve() {}
  }
  globalThis.getComputedStyle = () => ({ width: '10px', fontSize: '10px' })

  const editor = { state: { doc: { childCount: 250 } } }
  const formula = 'same-formula'
  const html = `x${'x'.repeat(4 * 1024 * 1024)}`
  const dispose = []
  try {
    for (let index = 0; index < 13; index++) {
      const target = fakeTarget(formula)
      dispose.push(mountInlineMath(editor, target, html))
    }
    await new Promise(resolve => setImmediate(resolve))

    const laterTarget = fakeTarget(formula)
    dispose.push(mountInlineMath(editor, laterTarget, html))
    assert.equal(laterTarget.innerHTML === html, true, `later formulas must render fully after budget rejection (actual ${laterTarget.innerHTML.length} / expected ${html.length} characters)`)
    assert.equal(laterTarget.hasAttribute('aria-label'), false)
  } finally {
    for (const cleanup of dispose) cleanup?.()
    for (const name of globals) {
      const descriptor = original.get(name)
      if (descriptor) Object.defineProperty(globalThis, name, descriptor)
      else delete globalThis[name]
    }
  }
})

test('inline math applies one HTML pool budget across simultaneously open editors', async () => {
  const globals = ['document', 'window', 'IntersectionObserver', 'getComputedStyle']
  const original = new Map(globals.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]))
  globalThis.window = {}
  globalThis.document = {
    fonts: { status: 'loaded', ready: Promise.resolve() },
    createElement: tag => fakeNode(tag),
  }
  globalThis.IntersectionObserver = class {
    observe() {}
    unobserve() {}
  }
  globalThis.getComputedStyle = () => ({ width: '10px', fontSize: '10px' })

  const html = 'x'.repeat((3 * 1024 * 1024) / 2)
  const targetsByEditor = []
  const dispose = []
  try {
    // The first four pools use the full 12 MiB application allowance. The
    // fifth editor must retain complete KaTeX output instead of pooling HTML.
    for (let editorIndex = 0; editorIndex < 5; editorIndex++) {
      const editor = { state: { doc: { childCount: 250 } } }
      const targets = []
      targetsByEditor.push(targets)
      for (let index = 0; index < 13; index++) {
        const target = fakeTarget('shared-formula-' + editorIndex)
        targets.push(target)
        dispose.push(mountInlineMath(editor, target, html))
      }
    }
    await new Promise(resolve => setImmediate(resolve))

    for (let editorIndex = 0; editorIndex < 4; editorIndex++) {
      assert.equal(targetsByEditor[editorIndex][12].hasAttribute('aria-label'), true, `editor ${editorIndex} should use its admitted pool`)
    }
    assert.equal(targetsByEditor[4][12].innerHTML, html, 'the first editor beyond the app budget must render full HTML')
    assert.equal(targetsByEditor[4][12].hasAttribute('aria-label'), false)
  } finally {
    for (const cleanup of dispose) cleanup?.()
    for (const name of globals) {
      const descriptor = original.get(name)
      if (descriptor) Object.defineProperty(globalThis, name, descriptor)
      else delete globalThis[name]
    }
  }
})
