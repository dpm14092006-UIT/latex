import { useEffect, useMemo, useRef, useState } from 'react'
import { analyzeMathSymbols, mathSymbolsToLatex, sanitizeMathSymbolMeanings } from '../../services/math/MathSymbolCatalog.js'
import '../../styles/math-symbol-catalog.css'

function downloadCatalog(rows) {
  const url = URL.createObjectURL(new Blob([mathSymbolsToLatex(rows)], { type: 'application/x-tex;charset=utf-8' }))
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = 'danh-muc-ky-hieu.tex'
  anchor.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export default function MathSymbolCatalog({ project, locked, apply, open }) {
  const tasks = project.tasks
  const mathSymbolMeanings = project.mathSymbolMeanings
  const catalog = useMemo(() => analyzeMathSymbols({ tasks, mathSymbolMeanings }), [tasks, mathSymbolMeanings])
  const [drafts, setDrafts] = useState(() => sanitizeMathSymbolMeanings(project.mathSymbolMeanings))
  useEffect(() => setDrafts(sanitizeMathSymbolMeanings(project.mathSymbolMeanings)), [project.id, project.mathSymbolMeanings, locked])
  const assigned = catalog.rows.filter(row => (drafts[row.symbol] ?? row.meaning).trim()).length

  function saveMeaning(symbol) {
    if (locked) return
    const meaning = drafts[symbol] ?? project.mathSymbolMeanings?.[symbol] ?? ''
    if (meaning.trim() === (project.mathSymbolMeanings?.[symbol] || '')) return
    const next = { ...project.mathSymbolMeanings, [symbol]: meaning }
    apply({ ...project, mathSymbolMeanings: sanitizeMathSymbolMeanings(next) })
  }

  // Escape closes the dialog without a blur event, so keep the meaning being typed.
  const editing = useRef(null)
  const saveRef = useRef(saveMeaning)
  saveRef.current = saveMeaning
  useEffect(() => () => { if (editing.current) saveRef.current(editing.current) }, [])

  return <section className="math-symbol-catalog" aria-labelledby="math-symbol-catalog-title">
    <h4 id="math-symbol-catalog-title">Danh mục ký hiệu toán học · {catalog.rows.length}</h4>
    <p>Nhận diện ký hiệu, toán tử và biến trong công thức thuộc các chương được tổng hợp. Gán ý nghĩa để lưu cùng thư mục; chọn vị trí để mở công thức.</p>
    <p>{catalog.rows.length} ký hiệu trong {catalog.formulas} công thức · {assigned} ý nghĩa đã gán</p>
    <button type="button" className="btn" disabled={!assigned} onClick={() => downloadCatalog(catalog.rows.map(row => ({ ...row, meaning: drafts[row.symbol] ?? row.meaning })))}>Tải danh mục ký hiệu (LaTeX)</button>
    {catalog.truncated && <p role="status">Đã đạt giới hạn quét 8 MiB, 20.000 công thức, 20.000 vị trí hoặc 500 ký hiệu. Hãy chia nhỏ tài liệu để xem thêm.</p>}
    {!catalog.rows.length ? <p>Chưa tìm thấy ký hiệu toán học trong các chương được tổng hợp.</p> : <ul className="math-symbol-list">
      {catalog.rows.map(row => <li key={row.symbol}>
        <strong><code>{row.symbol}</code></strong>
        <label>Ý nghĩa
          <input
            aria-label={`Ý nghĩa cho ${row.symbol}`}
            maxLength={300}
            value={drafts[row.symbol] ?? row.meaning}
            disabled={locked}
            onChange={event => setDrafts(current => ({ ...current, [row.symbol]: event.target.value }))}
            onFocus={() => { editing.current = row.symbol }}
            onBlur={() => { editing.current = null; saveMeaning(row.symbol) }}
          />
        </label>
        <span>{row.count} vị trí</span>
        <div className="math-symbol-locations" aria-label={`Vị trí của ${row.symbol}`}>
          {row.occurrences.slice(0, 5).map((location, index) => <button
            key={`${location.id}/${location.formula}/${location.index}/${index}`}
            type="button"
            className="btn btn--sm"
            disabled={!location.id}
            onClick={() => open(project.id, location)}
          >{location.title} · công thức {location.formula}</button>)}
          {row.count > 5 && <span>và {row.count - 5} vị trí khác</span>}
        </div>
      </li>)}
    </ul>}
  </section>
}
