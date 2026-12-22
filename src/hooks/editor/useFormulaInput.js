import { useCallback, useEffect, useRef, useState } from 'react'
import { normalizeFormulaInput } from '../../services/math/MathInput.js'
import { useMathKeyboard } from './useMathKeyboard.js'

export function useFormulaInput(formulaOpen, libraryOpen) {
  const [formula, setFormula] = useState('')
  const [katexRenderer, setKatexRenderer] = useState(null)
  const [formulaInputMode, setFormulaInputMode] = useState('visual')
  const [mathliveReady, setMathliveReady] = useState(false)
  const mathFieldRef = useRef(null)
  const mathKeyboard = useMathKeyboard(mathliveReady, formulaOpen && formulaInputMode === 'visual')
  const blurMathField = useCallback(() => {
    const field = mathFieldRef.current
    // MathLive can retain a stale global focus reference if its host is hidden or removed while focused.
    field?.shadowRoot?.activeElement?.blur?.()
    field?.blur()
    if (field && document.activeElement === field) HTMLElement.prototype.blur.call(field)
    window.mathVirtualKeyboard?.hide()
  }, [])
  const formulaPastedUntrustedRef = useRef(false)
  useEffect(() => {
    if (!formulaOpen || mathliveReady) return
    import('mathlive')
      .then(({ MathfieldElement }) => {
        MathfieldElement.fontsDirectory = new URL('./mathlive/fonts/', document.baseURI).href
        MathfieldElement.soundsDirectory = null
        setMathliveReady(true)
      })
      .catch(error => {
        console.error('Không thể tải MathLive:', error)
        setFormulaInputMode('latex')
      })
  }, [formulaOpen, mathliveReady])
  useEffect(() => {
    if (!formulaOpen || !mathliveReady || formulaInputMode !== 'visual' || !mathFieldRef.current) return
    const field = mathFieldRef.current
    const normalized = normalizeFormulaInput(formula)
    if (field.value !== normalized) field.value = normalized
  }, [formulaOpen, formulaInputMode, mathliveReady, formula])
  useEffect(() => {
    if (!formulaOpen || !mathliveReady || formulaInputMode !== 'visual' || !mathFieldRef.current) return
    const field = mathFieldRef.current
    field.smartMode = true
    field.mathModeSpace = '\\;'
    const onInput = () => setFormula(field.value)
    const onPaste = event => {
      formulaPastedUntrustedRef.current = true
      const clipboard = event.clipboardData
      const text = clipboard?.getData('text/plain')
      if (!text?.trim()) return
      const html = clipboard.getData('text/html') || ''
      const formats = Array.from(clipboard.types || []).join(' ')
      if (/mathml|latex|asciimath/i.test(formats) || /<(?:math\b|span\b[^>]*(?:mathjax|katex))/i.test(html)) return
      event.preventDefault()
      event.stopPropagation()
      const value = normalizeFormulaInput(text)
      if (!field.insert(value, { format: 'latex', selectionMode: 'after' })) setFormula(value)
    }
    field.addEventListener('input', onInput)
    field.addEventListener('paste', onPaste, true)
    return () => { field.removeEventListener('input', onInput); field.removeEventListener('paste', onPaste, true) }
  }, [formulaOpen, formulaInputMode, mathliveReady])
  // Let the custom element finish mounting before focusing it. A quick mode switch cancels this,
  // so MathLive cannot finish a delayed focus after its field has been hidden or removed.
  useEffect(() => {
    if (!formulaOpen || !mathliveReady || formulaInputMode !== 'visual' || !mathFieldRef.current) return
    const field = mathFieldRef.current
    const timer = window.setTimeout(() => {
      if (field.isConnected && formulaOpen && formulaInputMode === 'visual') field.focus()
    }, 80)
    return () => window.clearTimeout(timer)
  }, [formulaOpen, mathliveReady, formulaInputMode])
  useEffect(() => {
    if (!(formulaOpen || libraryOpen) || katexRenderer) return
    import('katex')
      .then(module => setKatexRenderer(() => module.default))
      .catch(error => console.error('Không thể tải KaTeX:', error))
  }, [formulaOpen, libraryOpen, katexRenderer])
  return { formula, setFormula, formulaInputMode, setFormulaInputMode, mathliveReady, mathFieldRef, mathKeyboard, blurMathField, formulaPastedUntrustedRef, katexRenderer }
}
