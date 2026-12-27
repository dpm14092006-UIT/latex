import { ensureLatexPackage } from './LatexPrimitives.js'

// Characters people type or paste as plain text that Latin Modern has no glyph
// for. XeLaTeX drops such a character without an error, so "p ≤ 0,05" printed
// as "p 0,05". Each one gets a fallback in the preamble; the text itself stays
// as typed, so the LaTeX source reads and converts back like the draft.
const table = String.raw`
α \alpha β \beta γ \gamma δ \delta ε \varepsilon ϵ \epsilon ζ \zeta η \eta θ \theta ϑ \vartheta ι \iota κ \kappa λ \lambda
μ \mu ν \nu ξ \xi ο o π \pi ϖ \varpi ρ \rho ϱ \varrho σ \sigma ς \varsigma τ \tau υ \upsilon φ \varphi ϕ \phi χ \chi ψ \psi ω \omega
Γ \Gamma Δ \Delta Θ \Theta Λ \Lambda Ξ \Xi Π \Pi Σ \Sigma Υ \Upsilon Φ \Phi Ψ \Psi Ω \Omega
Α \mathrm{A} Β \mathrm{B} Ε \mathrm{E} Ζ \mathrm{Z} Η \mathrm{H} Ι \mathrm{I} Κ \mathrm{K} Μ \mathrm{M} Ν \mathrm{N} Ο \mathrm{O} Ρ \mathrm{P} Τ \mathrm{T} Χ \mathrm{X}
≤ \leq ≥ \geq ≠ \neq ≈ \approx ≡ \equiv ≅ \cong ≃ \simeq ∼ \sim ∝ \propto ≪ \ll ≫ \gg ≺ \prec ≻ \succ ≜ \triangleq ≔ \mathrel{:=}
∈ \in ∉ \notin ∋ \ni ⊂ \subset ⊃ \supset ⊆ \subseteq ⊇ \supseteq ⊄ \not\subset ⊊ \subsetneq ⊋ \supsetneq ∪ \cup ∩ \cap ∅ \emptyset ∖ \setminus
∀ \forall ∃ \exists ∄ \nexists ∧ \wedge ∨ \vee ⊢ \vdash ⊨ \models ⊤ \top ⊥ \perp ⊕ \oplus ⊖ \ominus ⊗ \otimes ⊙ \odot
∥ \parallel ∣ \mid ∤ \nmid ∠ \angle ∂ \partial ∇ \nabla ∆ \Delta ∑ \sum ∏ \prod ∐ \coprod ∫ \int ∬ \iint ∭ \iiint ∮ \oint ∛ \sqrt[3]{} ∴ \therefore ∵ \because
∘ \circ ∙ \bullet ⋅ \cdot ⋆ \star ⋯ \cdots ⋮ \vdots ⋱ \ddots ∓ \mp ∔ \dotplus ⌈ \lceil ⌉ \rceil ⌊ \lfloor ⌋ \rfloor ⟨ \langle ⟩ \rangle
↔ \leftrightarrow ↕ \updownarrow ↖ \nwarrow ↗ \nearrow ↘ \searrow ↙ \swarrow ↦ \mapsto ↪ \hookrightarrow ⇌ \rightleftharpoons
⇐ \Leftarrow ⇒ \Rightarrow ⇑ \Uparrow ⇓ \Downarrow ⇔ \Leftrightarrow ⟵ \longleftarrow ⟶ \longrightarrow ⟷ \longleftrightarrow ⟸ \Longleftarrow ⟹ \Longrightarrow ⟺ \Longleftrightarrow
ℂ \mathbb{C} ℍ \mathbb{H} ℕ \mathbb{N} ℙ \mathbb{P} ℚ \mathbb{Q} ℝ \mathbb{R} ℤ \mathbb{Z} ℓ \ell ℏ \hbar ℜ \Re ℑ \Im ℵ \aleph ℘ \wp ℒ \mathcal{L}
⅓ \tfrac{1}{3} ⅔ \tfrac{2}{3} ⅕ \tfrac{1}{5} ⅖ \tfrac{2}{5} ⅗ \tfrac{3}{5} ⅘ \tfrac{4}{5} ⅙ \tfrac{1}{6} ⅚ \tfrac{5}{6} ⅛ \tfrac{1}{8} ⅜ \tfrac{3}{8} ⅝ \tfrac{5}{8} ⅞ \tfrac{7}{8}
■ \blacksquare □ \square ▪ \blacksquare ▫ \square ▲ \blacktriangle △ \triangle ▼ \blacktriangledown ▽ \triangledown ▶ \blacktriangleright ▷ \triangleright ◀ \blacktriangleleft ◁ \triangleleft
► \blacktriangleright ◄ \blacktriangleleft ◆ \blacklozenge ◇ \lozenge ● \bullet ○ \circ ★ \bigstar ☆ \star ♠ \spadesuit ♥ \heartsuit ♦ \diamondsuit ♣ \clubsuit ✓ \checkmark ✔ \checkmark ✗ \times ✘ \times ☐ \square ☑ \boxtimes ☒ \boxtimes
′ {}^{\prime} ″ {}^{\prime\prime} ‴ {}^{\prime\prime\prime} ‣ \triangleright
℃ {}^{\circ}\mathrm{C} ℉ {}^{\circ}\mathrm{F} ‒ \text{--} ― \text{---} ‥ \text{..}
Ⅰ \mathrm{I} Ⅱ \mathrm{II} Ⅲ \mathrm{III} Ⅳ \mathrm{IV} Ⅴ \mathrm{V} Ⅵ \mathrm{VI} Ⅶ \mathrm{VII} Ⅷ \mathrm{VIII} Ⅸ \mathrm{IX} Ⅹ \mathrm{X} Ⅺ \mathrm{XI} Ⅻ \mathrm{XII}
ⅰ \mathrm{i} ⅱ \mathrm{ii} ⅲ \mathrm{iii} ⅳ \mathrm{iv} ⅴ \mathrm{v} ⅵ \mathrm{vi} ⅶ \mathrm{vii} ⅷ \mathrm{viii} ⅸ \mathrm{ix} ⅹ \mathrm{x}
`
const symbols = new Map([...table.trim().split(/\s+/u).entries()].reduce((pairs, [index, word]) => {
  if (index % 2) pairs.at(-1).push(word)
  else pairs.push([word])
  return pairs
}, []))
for (let number = 1; number <= 20; number += 1) symbols.set(String.fromCodePoint(0x245F + number), String.raw`\text{\textcircled{\scriptsize ${number}}}`)

export const FALLBACK_SYMBOLS = [...symbols.keys()]
const pattern = new RegExp(`[${FALLBACK_SYMBOLS.join('')}]`, 'gu')
const present = new RegExp(pattern.source, 'u')

export const hasFallbackSymbols = text => present.test(String(text ?? ''))
// Names TeX looks up: an active character inside one would not be a name anymore.
const names = /\\(?:cite\w*|nocite|ref|eqref|pageref|autoref|label|bibitem|hyperlink|hypertarget|includegraphics|input|include|bibliography|addbibresource|href|url|nolinkurl)\*?(?:\[[^\]]*\])*\{[^{}]*\}/gu
const helper = String.raw`\protected\def\vietlatexsymbol#1#2{\ifmmode#2\else\iffontchar\font#1 \char#1 \else\ensuremath{#2}\fi\fi}`

/** Adds a printable fallback for each known symbol in `latex` (or in `extra`, such as the BibTeX list). */
export function withSymbolFallbacks(latex, extra = '') {
  const used = new Set([...latex.matchAll(pattern), ...extra.matchAll(pattern)].map(match => match[0]))
  if (!used.size) return latex
  const reserved = [...latex.matchAll(names)].map(match => match[0]).join('')
  const lines = [...used].filter(symbol => !reserved.includes(symbol)).sort()
    .map(symbol => `\\catcode\`\\${symbol}=13 \\protected\\def${symbol}{\\vietlatexsymbol{${symbol.codePointAt(0)}}{${symbols.get(symbol)}}}`)
  const documentClass = /\\documentclass(?:\[[^\]]*\])?\{[^}]+\}/u.exec(latex)
  if (!lines.length || !documentClass) return latex
  // Right after the class: \title and \author are read before the body.
  const at = documentClass.index + documentClass[0].length
  const defined = `${latex.slice(0, at)}\n% Fallbacks for symbols the text font has no glyph for.\n${helper}\n${lines.join('\n')}${latex.slice(at)}`
  return ensureLatexPackage(ensureLatexPackage(defined, 'amsmath'), 'amssymb')
}
