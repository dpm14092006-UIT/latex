// Measure at the actual font size and column width. Keep the tag outside the
// box so amsmath still owns numbering, labels and the size of the number.
export const fitMathDefinition = String.raw`\newcommand{\vietlatexfitmath}[4]{%
  \begingroup
  \dimen0=\linewidth
  \if\relax\detokenize{#1}\relax\else
    \setbox0=\hbox{\normalfont #1}%
    \advance\dimen0 by -\wd0 \advance\dimen0 by -1em
  \fi
  \setbox0=\hbox{$\displaystyle #2#3#4$}%
  \ifdim\wd0>\dimen0
    \if\relax\detokenize{#3}\relax\else
      \setbox0=\hbox{$\displaystyle\begin{gathered}#2\\#4\end{gathered}$}%
    \fi
  \fi
  \ifdim\wd0>\dimen0
    \edef\vietlatexmathwidth{\the\dimen0}%
    \resizebox{\vietlatexmathwidth}{!}{\box0}%
  \else\box0\fi
  \endgroup}`

// Only break between separate expressions at an explicit, top-level gap.
// Never break a grouped argument, paired delimiter or multiline environment.
function expressionParts(body) {
  let depth = 0
  for (const match of body.matchAll(/\\(?:left|right)(?![a-zA-Z])\s*(?:\\(?:[a-zA-Z]+|.)|.)|\\(?:[a-zA-Z]+|.)|[{}()[\]]/gu)) {
    const token = match[0]
    // \left and \right carry their delimiter, which may be of any kind or none.
    if (/^(?:[{([]|\\left(?![a-zA-Z]))/u.test(token)) depth++
    if (/^(?:[})\]]|\\right(?![a-zA-Z]))/u.test(token)) depth--
    if (!depth && /^\\q{1,2}uad$/u.test(token) && /[,;]\s*$/u.test(body.slice(0, match.index))) {
      return [body.slice(0, match.index), token, body.slice(match.index + token.length)]
    }
  }
  return [body, '', '']
}

export function fitDisplayMath(latex, numbered) {
  const tag = /\\tag(\*?)\s*\{([^{}]+)\}$/u.exec(latex)
  const body = tag ? latex.slice(0, tag.index) : latex
  if (!body.trim() || /\\(?:begin|end|label|tag|notag|nonumber|displaybreak|intertext|verb)\b|\\\\|(?<!\\)%/u.test(body)) return latex
  const reserve = tag ? (tag[1] ? tag[2] : '(' + tag[2] + ')') : numbered ? '(\\theequation)' : ''
  const [left, gap, right] = expressionParts(body)
  return '\\vietlatexfitmath{' + reserve + '}{' + left + '}{' + gap + '}{' + right + '}' + (tag?.[0] || '')
}
