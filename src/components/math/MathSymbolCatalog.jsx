import { useEffect, useMemo, useRef, useState } from 'react'
import { analyzeMathSymbols, mathSymbolsToLatex, sanitizeMathSymbolMeanings } from '../../services/math/MathSymbolCatalog.js'
import '../../styles/math-symbol-catalog.css'
import { downloadBlob } from '../../services/workspace/ArchiveService.js'

function downloadCatalog(rows) {
  downloadBlob(new Blob([mathSymbolsToLatex(rows)], { type: 'application/x-tex;charset=utf-8' }), 'danh-muc-ky-hieu.tex')
}

// One button per formula; a symbol used twice in it is still one place to open.
const formulasOf = row => row.occurrences.filter((location, index, all) => index === 0 || location.id !== all[index - 1].id || location.formula !== all[index - 1].formula)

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
    <p>Lấy từ {catalog.formulas} công thức trong các chương được tổng hợp · {assigned} ký hiệu đã có ý nghĩa</p>
    <button type="button" className="sheet-outline" disabled={!assigned} onClick={() => downloadCatalog(catalog.rows.map(row => ({ ...row, meaning: drafts[row.symbol] ?? row.meaning })))}>Tải danh mục ký hiệu (LaTeX)</button>
    {catalog.truncated && <p role="status">Đã đạt giới hạn quét 8 MiB, 20.000 công thức, 20.000 vị trí hoặc 500 ký hiệu. Hãy chia nhỏ tài liệu để xem thêm.</p>}
    {!catalog.rows.length ? <p>Chưa tìm thấy ký hiệu toán học trong các chương được tổng hợp.</p> : <ul className="math-symbol-list">
      {catalog.rows.map(row => ({ ...row, formulas: formulasOf(row) })).map(row => <li key={row.symbol}>
        <code>{row.symbol}</code>
        <input
          aria-label={`Ý nghĩa cho ${row.symbol}`}
          placeholder="Ý nghĩa"
          maxLength={300}
          value={drafts[row.symbol] ?? row.meaning}
          disabled={locked}
          onChange={event => setDrafts(current => ({ ...current, [row.symbol]: event.target.value }))}
          onFocus={() => { editing.current = row.symbol }}
          onBlur={() => { editing.current = null; saveMeaning(row.symbol) }}
        />
        <span>{row.formulas.length} công thức</span>
        <div className="math-symbol-locations" aria-label={`Vị trí của ${row.symbol}`}>
          {row.formulas.slice(0, 5).map(location => <button
            key={`${location.id}/${location.formula}`}
            type="button"
            disabled={!location.id}
            onClick={() => open(project.id, location)}
          >{location.title} · công thức {location.formula}</button>)}
          {row.formulas.length > 5 && <span>và {row.formulas.length - 5} công thức khác</span>}
        </div>
      </li>)}
    </ul>}
  </section>
}
