import { useMemo, useRef, useState } from 'react'
import { comparisonItems, splitMath } from '../../services/workspace/DocumentHistory.js'
import { renderFormula } from '../../services/math/FormulaHtml.js'
import { WordCount } from './HistoryTimeline.jsx'

const MAX_ROWS = 1500
const TAGS = { add: 'ins', del: 'del' }
const SPOKEN = { add: 'Thêm: ', del: 'Bỏ: ' }

function Words({ text, maths, display }) {
  return splitMath(text, maths).map((piece, index) => piece.latex === undefined ? piece.text
    : <span key={index} dangerouslySetInnerHTML={{ __html: renderFormula(piece.latex, display) }} />)
}

// One paragraph of one version. `parts` marks the changed words; without them the whole line is of one kind.
function Line({ line, parts, tone, maths }) {
  if (!line) return <div className="history-cell is-empty" />
  const Whole = TAGS[tone]
  const words = text => <Words text={text} maths={maths} display={line.kind === 'math'} />
  return <div className="history-cell" data-kind={line.kind} data-level={line.level} data-tone={tone}>
    {parts ? parts.map((part, index) => {
      const Tag = TAGS[part.type]
      return Tag ? <Tag key={index}>{words(part.text)}</Tag> : <span key={index}>{words(part.text)}</span>
    }) : Whole ? <Whole><span className="version-sr">{SPOKEN[tone]}</span>{words(line.text)}</Whole> : words(line.text)}
  </div>
}

function Row({ row, columns, maths }) {
  const { type, left, right, parts } = row
  if (!columns) return <div className="history-row" data-type={type}><Line line={right || left} parts={parts} tone={type} maths={maths} /></div>
  const side = kind => parts?.filter(part => part.type === 'same' || part.type === kind)
  return <div className="history-row" data-type={type}>
    <Line line={left} parts={side('del')} tone={type === 'del' ? 'del' : undefined} maths={maths} />
    <Line line={right} parts={side('add')} tone={type === 'add' ? 'add' : undefined} maths={maths} />
  </div>
}

/**
 * Two versions, before on the left and after on the right, or merged in one
 * column. Without a comparison (`whole`) it is simply the text of a version.
 */
export default function HistoryCompare({ comparison, source = false, columns, whole = false, names, onRestoreGroup }) {
  const [unfolded, setUnfolded] = useState(() => new Set())
  const [limit, setLimit] = useState(MAX_ROWS)
  const body = useRef(null)
  const items = useMemo(() => comparisonItems(comparison, { unfolded, whole }), [comparison, unfolded, whole])
  const changed = comparison.groups.filter(group => group.changed)
  const split = columns && !whole
  const jump = key => {
    const index = items.findIndex(item => item.type === 'group' && item.group.key === key)
    const show = () => body.current?.querySelector(`[data-group="${key}"]`)?.scrollIntoView({ block: 'start' })
    if (index >= limit) { setLimit(index + MAX_ROWS); requestAnimationFrame(show) } else show()
  }
  return <>
    {!whole && changed.length > 1 && <div className="history-sections" role="group" aria-label="Các mục có sửa">
      {changed.map(group => <button type="button" key={group.key} onClick={() => jump(group.key)}><span>{group.title || 'Phần đầu tài liệu'}</span><WordCount added={group.added} removed={group.removed} /></button>)}
    </div>}
    <div ref={body} className="history-compare" data-columns={split || undefined} data-source={source || undefined} role="region" aria-label="So sánh nội dung" tabIndex={0}>
      {split && <div className="history-sides"><span>Trước · {names[0]}</span><span>Sau · {names[1]}</span></div>}
      {!comparison.rows.length && <p>Tài liệu trống.</p>}
      {items.slice(0, limit).map(item => item.type === 'fold'
        ? <button type="button" key={item.key} className="history-fold" onClick={() => setUnfolded(previous => new Set(previous).add(item.from))}>{item.count} đoạn không đổi</button>
        : item.type === 'group'
          ? <div key={item.key} className="history-group" data-group={item.group.key}>
            <strong>{item.group.title || 'Phần đầu tài liệu'}</strong><WordCount added={item.group.added} removed={item.group.removed} />
            {onRestoreGroup && item.group.changed > 0 && item.group.olderBlock !== null && <button type="button" onClick={() => onRestoreGroup(item.group.olderBlock)}>Lấy lại mục này như trước</button>}
          </div>
          : <Row key={item.key} row={item} columns={split} maths={comparison.maths} />)}
      {items.length > limit && <button type="button" className="history-fold" onClick={() => setLimit(value => value + MAX_ROWS)}>Hiện thêm {Math.min(MAX_ROWS, items.length - limit)} dòng</button>}
    </div>
  </>
}
