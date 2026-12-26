import { FileUp, Upload, X } from 'lucide-react'
import { MAX_LATEX_SOURCE_BYTES } from '../services/document/DocumentLimits.js'
import { exportLatexProject, exportWorkspace, importWorkspace } from '../services/workspace/ArchiveService.js'
import { readLatexSource, writeWord } from '../services/exchange/WordDocument.js'
import { checkWordExport, matchingConversion } from '../services/document/ConversionGuard.js'
import { sanitizeSettings } from '../services/document/DocumentSettings.js'
import { normalizeDocumentContent } from '../services/document/RichTextFormats.js'
import { createTask } from '../services/workspace/WorkspaceData.js'

// A PDF can take minutes; the import menu offers to stop it meanwhile.
let readingPdf = false

export function createFileActions({
  cvMode, editor, editorTaskIdRef, activeTask, sourceEditedRef, sourceDraftRef, lastSourceSyncRef,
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
  // A CV has no draft, so its LaTeX is read at the moment it is exported.
  const cvContent = async format => {
    const source = sourceDraftRef.current
    checkWordExport({ source, conversion: { kind: 'ready' }, format })
    const { document, title: heading, metadata, warnings } = await readLatexSource(source, [], assets)
    return {
      document: normalizeDocumentContent(document), heading, settings: { ...settings, ...metadata }, template: '',
      warning: checkWordExport({ source, format, conversion: { kind: warnings.length ? 'warning' : 'ready', text: `Một số phần của CV được giản lược: ${warnings.slice(0, 3).join('; ')}` } }),
    }
  }
  const draftContent = format => {
    const source = sourceEditedRef.current ? sourceDraftRef.current : null
    return {
      document: editor.getJSON(), heading: title, settings, template: activeDocumentTemplate?.source,
      warning: checkWordExport({
        errors: summaryMode ? compilation.errors : [], format,
        source, status: sourceSyncStatus,
        conversion: matchingConversion(lastSourceSyncRef.current, activeTask.id, source, editor.state.doc, assets),
      }),
    }
  }
  const exportWordFile = async (format = 'Word') => {
    if (!editor || editor.isDestroyed || editorTaskIdRef.current !== activeTask.id) throw new Error('Tài liệu đã thay đổi. Hãy mở lại menu xuất.')
    const content = cvMode ? await cvContent(format) : draftContent(format)
    if (content.warning && !window.confirm(content.warning)) return
    // The file is named after the document; a CV prints its own heading, not the name it is kept under.
    const parts = [content.document, content.heading, content.settings, content.template, title]
    if (format === 'Markdown') {
      const { writeMarkdown } = await import('../services/exchange/MarkdownDocument.js')
      await writeMarkdown(...parts)
      return 'Đã xuất Markdown. Tiêu đề, tác giả và ngày nằm ở đầu tệp; bố cục trang và kiểu chữ được giản lược. Hãy lưu thêm gói sao lưu để giữ nguyên dự án.'
    }
    await writeWord(...parts)
    return 'Đã xuất Word. Trích dẫn và danh mục tài liệu theo kiểu đã chọn; tham chiếu chéo được giữ dưới dạng tên nhãn — hãy rà soát bố cục trong Word.'
  }
  const importExcelFile = async file => {
    const { readExcel } = await import('../services/exchange/ExcelDocument.js')
    const result = await readExcel(file)
    await addImportedDocument({ ...createTask(file.name.replace(/\.xlsx$/i, '') || 'Excel', result.document), sourceTrusted: false })
    return 'Đã nhập ' + result.sheets + ' trang tính Excel thành bảng trong tài liệu mới. Chỉ lấy dữ liệu ô hiển thị. ' + result.warnings.join(' ')
  }
  const importPdfFile = async file => {
    const { readPdf } = await import('../services/exchange/PdfImport.js')
    const engine = window.desktopAPI?.pdfEngine
    if (readingPdf) throw new Error('Đang đọc một PDF khác. Hãy chờ xong hoặc hủy trong menu Tệp → Nhập.')
    let shown = null
    const stopProgress = engine?.onProgress(text => {
      const previous = shown
      shown = text
      // Once dismissed or replaced by another message, progress stays out of the way.
      setWorkspaceNotice(current => previous === null || current === previous ? text : current)
    })
    readingPdf = Boolean(engine)
    let result
    try { result = await readPdf(file, { engine }) } finally { readingPdf = false; stopProgress?.() }
    if (!result) return 'Đã hủy nhập PDF.'
    await addImportedDocument({ ...createTask(result.title || file.name.replace(/\.pdf$/i, '') || 'PDF', result.document), sourceTrusted: false })
    return 'Đã mở PDF thành bản thảo mới. ' + result.warnings.join(' ')
  }
  const importMarkdownFile = async file => {
    const { readMarkdown } = await import('../services/exchange/MarkdownDocument.js')
    const result = await readMarkdown(file)
    const { title: name, author, date } = result.metadata
    const task = createTask(name || file.name.replace(/\.(md|markdown)$/i, '') || 'Markdown', result.document)
    await addImportedDocument({ ...task, settings: sanitizeSettings({ ...task.settings, ...(author ? { author } : {}), ...(date ? { date } : {}) }), sourceTrusted: false })
    return 'Đã mở Markdown thành tài liệu mới. ' + result.warnings.join(' ')
  }
  const importTexFile = async file => {
    if (file.size > MAX_LATEX_SOURCE_BYTES) throw new Error('Mã LaTeX vượt quá giới hạn 800 KB.')
    const value = (await file.text()).replace(/^\uFEFF/u, '')
    if (!value.trim()) throw new Error('Tệp LaTeX đang trống.')
    if (new TextEncoder().encode(value).length > MAX_LATEX_SOURCE_BYTES) throw new Error('Mã LaTeX vượt quá giới hạn 800 KB.')
    await addImportedDocument({ ...createTask(file.name.replace(/\.tex$/i, '') || 'Mã LaTeX nhập'), sourceDraft: value, sourceEdited: true, sourceTrusted: false })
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
    { label: 'Nhập Word hoặc PDF (.docx, .pdf)…', Icon: FileUp, run: () => pickFile('.docx,.pdf,application/pdf', file => /\.pdf$/i.test(file.name) || file.type === 'application/pdf' ? importPdfFile(file) : importWord(file)) },
    ...(readingPdf ? [{ label: 'Hủy đọc PDF đang chạy', Icon: X, run: () => window.desktopAPI.pdfEngine.cancel() }] : []),
    { label: 'Nhập Excel (.xlsx)…', Icon: FileUp, run: () => pickFile('.xlsx', importExcelFile) },
    { label: 'Nhập Markdown (.md)…', Icon: FileUp, run: () => pickFile('.md,.markdown,text/markdown', importMarkdownFile) },
    { label: 'Nhập dự án LaTeX (.zip)…', Icon: FileUp, run: () => pickFile('.zip', importLatex) },
    { label: 'Mở tệp LaTeX (.tex)…', Icon: FileUp, run: () => pickFile('.tex,text/plain', importTexFile) },
    { label: 'Mở gói sao lưu (.vls)…', Icon: Upload, run: () => pickFile('.vls,.zip', importBackupFile) },
  ]
  return { importMenuItems, runFileAction, importBackupFile, exportBackupFile, exportWordFile, exportLatexFile }
}
