// A matching string alone is insufficient after a restore or a workspace merge.
// ProseMirror documents are immutable, so comparing identity doesn't traverse a book.
export function matchingConversion(last, taskId, source, doc, assets) {
  return last?.taskId === taskId && last.sourceDraft === source &&
    last.doc === doc && last.assets === assets ? last.status : null
}

export function checkWordExport({ errors, source, conversion, status, format = 'Word' }) {
  if (errors?.length) throw new Error(errors.join(' '))
  if (source === null) return ''
  if (!source.trim()) throw new Error('Mã LaTeX đang trống. Hãy nhập nội dung hoặc dùng lại bản thảo trước khi xuất ' + format + '.')
  if (!conversion) {
    if (status.kind === 'error') throw new Error(`Chưa thể xuất ${format}. ${status.text}`)
    throw new Error('Đang cập nhật bản thảo từ LaTeX. Vui lòng thử xuất ' + format + ' sau khi cập nhật xong.')
  }
  return conversion.kind === 'warning'
    ? `${conversion.text}\n\n${format} sẽ sử dụng bản thảo đã giản lược. Tiếp tục xuất?` : ''
}
