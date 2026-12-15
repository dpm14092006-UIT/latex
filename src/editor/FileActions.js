import { FileUp, Upload } from 'lucide-react'
import { MAX_LATEX_SOURCE_BYTES } from '../services/DocumentLimits.js'
import { exportLatexProject, exportWorkspace, importWorkspace } from '../services/ArchiveService.js'
import { writeWord } from '../services/WordDocument.js'
import { checkWordExport, matchingConversion } from '../services/ConversionGuard.js'
import { sanitizeSettings } from '../services/DocumentSettings.js'
import { createTask } from '../services/WorkspaceData.js'

export function createFileActions({
  editor, editorTaskIdRef, activeTask, sourceEditedRef, sourceDraftRef, lastSourceSyncRef,
  summaryMode, compilation, sourceSyncStatus, assets, title, settings, activeDocumentTemplate,
  latestCompileCaptureRef, setWorkspaceNotice, appendIncoming, captureWorkspace,
  addImportedDocument, importWord, importLatex,
}) {
  const pickFile = (accept, handler) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = accept
    input.addEventListener('change', () => {
      const file = input.files?.[0]
      if (!file) return
      void Promise.resolve().then(() => handler(file)).then(message => { if (typeof message === 'string') setWorkspaceNotice(message) }, error => setWorkspaceNotice(error.message || 'Không mở được tệp.'))
    }, { once: true })
    input.click()
  }
  const runFileAction = task => { void Promise.resolve().then(task).then(message => { if (typeof message === 'string') setWorkspaceNotice(message) }, error => setWorkspaceNotice(error.message || 'Không thực hiện được thao tác.')) }
  const importBackupFile = async file => { await appendIncoming(await importWorkspace(file)); return 'Đã mở gói sao lưu thành các thư mục mới.' }
  const exportBackupFile = async () => { await exportWorkspace(captureWorkspace()); return 'Đã xuất gói sao lưu.' }
  const exportWordFile = async (format = 'Word') => {
    if (!editor || editor.isDestroyed || editorTaskIdRef.current !== activeTask.id) throw new Error('Tài liệu đã thay đổi. Hãy mở lại menu xuất.')
    const source = sourceEditedRef.current ? sourceDraftRef.current : null
    const warning = checkWordExport({
      errors: summaryMode ? compilation.errors : [], format,
      source, status: sourceSyncStatus,
      conversion: matchingConversion(lastSourceSyncRef.current, activeTask.id, source, editor.state.doc, assets),
    })
    if (warning && !window.confirm(warning)) return
    if (format === 'Markdown') {
      const snapshot = editor.getJSON()
      const { writeMarkdown } = await import('../services/MarkdownDocument.js')
      await writeMarkdown(snapshot, title, settings, activeDocumentTemplate?.source)
      return 'Đã xuất Markdown. Tiêu đề, tác giả và ngày nằm ở đầu tệp; bố cục trang và kiểu chữ được giản lược. Hãy lưu thêm gói sao lưu để giữ nguyên dự án.'
    }
    await writeWord(editor.getJSON(), title, settings, activeDocumentTemplate?.source)
    return 'Đã xuất Word. Trích dẫn và danh mục tài liệu theo kiểu đã chọn; tham chiếu chéo được giữ dưới dạng tên nhãn — hãy rà soát bố cục trong Word.'
  }
  const importExcelFile = async file => {
    const { readExcel } = await import('../services/ExcelDocument.js')
    const result = await readExcel(file)
    addImportedDocument({ ...createTask(file.name.replace(/\.xlsx$/i, '') || 'Excel', result.document), sourceTrusted: false })
    return 'Đã nhập ' + result.sheets + ' trang tính Excel thành bảng trong tài liệu mới. Chỉ lấy dữ liệu ô hiển thị. ' + result.warnings.join(' ')
  }
  const importMarkdownFile = async file => {
    const { readMarkdown } = await import('../services/MarkdownDocument.js')
    const result = await readMarkdown(file)
    const { title: name, author, date } = result.metadata
    const task = createTask(name || file.name.replace(/\.(md|markdown)$/i, '') || 'Markdown', result.document)
    addImportedDocument({ ...task, settings: sanitizeSettings({ ...task.settings, ...(author ? { author } : {}), ...(date ? { date } : {}) }), sourceTrusted: false })
    return 'Đã mở Markdown thành tài liệu mới. ' + result.warnings.join(' ')
  }
  const importTexFile = async file => {
    if (file.size > MAX_LATEX_SOURCE_BYTES) throw new Error('Source LaTeX vượt quá giới hạn 800 KB.')
    const value = (await file.text()).replace(/^\uFEFF/u, '')
    if (!value.trim()) throw new Error('Tệp LaTeX đang trống.')
    if (new TextEncoder().encode(value).length > MAX_LATEX_SOURCE_BYTES) throw new Error('Source LaTeX vượt quá giới hạn 800 KB.')
    addImportedDocument({ ...createTask(file.name.replace(/\.tex$/i, '') || 'Source nhập'), sourceDraft: value, sourceEdited: true, sourceTrusted: false })
    return `Đã mở ${file.name} thành tài liệu mới.`
  }
  const exportLatexFile = async () => {
    const input = latestCompileCaptureRef.current()
    if (input.id !== activeTask.id) throw new Error('Tài liệu đã thay đổi. Hãy mở lại menu xuất.')
    if (!input.source.trim()) throw new Error('Mã LaTeX đang trống.')
    await exportLatexProject(input.source, input.images, input.assets, title)
    return 'Đã tải gói LaTeX kèm ảnh (.zip).'
  }
  const importMenuItems = [
    { label: 'Nhập tệp Word (.docx)…', Icon: FileUp, run: () => pickFile('.docx', importWord) },
    { label: 'Nhập Excel (.xlsx)…', Icon: FileUp, run: () => pickFile('.xlsx', importExcelFile) },
    { label: 'Nhập Markdown (.md)…', Icon: FileUp, run: () => pickFile('.md,.markdown,text/markdown', importMarkdownFile) },
    { label: 'Nhập dự án LaTeX (.zip)…', Icon: FileUp, run: () => pickFile('.zip', importLatex) },
    { label: 'Mở tệp LaTeX (.tex)…', Icon: FileUp, run: () => pickFile('.tex,text/plain', importTexFile) },
    { label: 'Mở gói sao lưu (.vls)…', Icon: Upload, run: () => pickFile('.vls,.zip', importBackupFile) },
  ]
  return { importMenuItems, runFileAction, importBackupFile, exportBackupFile, exportWordFile, exportLatexFile }
}
