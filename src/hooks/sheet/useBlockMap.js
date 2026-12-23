import { useEffect, useMemo, useState } from 'react'
import { blockIndexOf } from '../../editor/CurrentBlock.js'
import { blockPlaces } from '../../services/pdf/BlockPlaces.js'

function useSelectedBlock(editor) {
  const [selected, setSelected] = useState(0)
  useEffect(() => {
    if (!editor) return undefined
    const follow = () => { if (!editor.isDestroyed) setSelected(blockIndexOf(editor.state.selection)) }
    follow()
    editor.on('transaction', follow)
    return () => editor.off('transaction', follow)
  }, [editor])
  return selected
}

// Where the selected block is in the other two layers. `blockLines` is null
// when the LaTeX was edited on its own; `places` also when the PDF is out of
// date or was compiled by an earlier session.
export function useBlockMap({ editor, serialization, sourceEdited, pdfBlob, pdfStale, compiler }) {
  const selected = useSelectedBlock(editor)
  const [positions, setPositions] = useState(null)
  useEffect(() => {
    setPositions(null)
    if (!pdfBlob) return undefined
    let disposed = false
    compiler.positions(pdfBlob).then(value => { if (!disposed) setPositions(value) }, error => console.error('Không đọc được vị trí đoạn trong PDF:', error))
    return () => { disposed = true }
  }, [pdfBlob, compiler])
  const blockLines = !sourceEdited ? serialization.blockLines : null
  const places = useMemo(() => pdfStale ? null : blockPlaces(blockLines, positions), [blockLines, positions, pdfStale])
  return { selected, blockLines, places, mark: places?.[selected] || null }
}
