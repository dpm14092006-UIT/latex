import { cloneElement, useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { formatShortcut, matchesShortcut } from './services/KeyboardShortcuts.js'
import { createRoot } from 'react-dom/client'
import { useEditor } from '@tiptap/react'
import { Extension } from '@tiptap/core'
import { ImageBlock } from './services/ImageBlock.js'
import { EditorState, Plugin, Selection } from '@tiptap/pm/state'
import { isHistoryTransaction } from '@tiptap/pm/history'
import { convertUnicodeScriptMath } from './services/UnicodeScriptMath.js'
import StarterKit from '@tiptap/starter-kit'
import Heading from '@tiptap/extension-heading'
import Placeholder from '@tiptap/extension-placeholder'
import { CachedBlockMath as BlockMath, CachedInlineMath as InlineMath } from './services/CachedMath.js'
import { TableRow, TableCell, TableHeader } from '@tiptap/extension-table'
import TextAlign from '@tiptap/extension-text-align'
import { AcademicAttributes, AcademicTable, Citation, CrossReference, Footnote } from './services/AcademicNodes.js'
import { HIGHLIGHT_COLORS, TEXT_COLORS, normalizeDocumentContent } from './services/RichTextFormats.js'
import { lanSyncLabel, syncAttentionMessage } from './services/LanSyncStatus.js'
import { richTextExtensions } from './services/RichTextExtensions.js'
import { sanitizeSettings } from './services/DocumentSettings.js'
import { assetBudgetError, base64ByteLength, validateAssetFileBatch, validateAssets, bytesToBase64 } from './services/ProjectAssets.js'
import { acceptsSourceEdit, MAX_LATEX_SOURCE_BYTES, MAX_DOCUMENT_IMAGES, MAX_TOTAL_DOCUMENT_IMAGE_BYTES } from './services/DocumentLimits.js'
import { exportLatexProject, exportWorkspace, importWorkspace, importLatexProject } from './services/ArchiveService.js'
import { readLatexSource, readWord, writeWord } from './services/WordDocument.js'
import { updateMathNode } from './services/MathNodeTransforms.js'
import { bibtexForCompile, parseBibtex, resolveCitationStyle } from './services/Bibliography.js'
import { CITATION_REFRESH } from './services/AcademicNodes.js'
import ReferencesDialog from './components/ReferencesDialog.jsx'
import StudioManager from './components/StudioManager.jsx'
import useAppUpdates from './hooks/useAppUpdates.js'
import { updateSummary } from './components/UpdatePanel.jsx'
import { ArrowLeft, ArrowRight, BookOpen, Copy, Download, Eye, FileCode2, FileDown, FilePenLine, FilePlus2, FileUp, Folder, FolderInput, FolderPlus, History, ListTree, PanelTopOpen, Pencil, Save, Settings2, Sigma, Sparkles, SpellCheck, Trash2, Upload } from 'lucide-react'
import { Group, Panel, Separator, useDefaultLayout } from 'react-resizable-panels'
import { normalizeFormulaInput, standaloneLatexPaste, unicodeScriptFormulas } from './math-input.js'
import { containsUntrustedLatex, isClipboardPasteTransaction, UNTRUSTED_LATEX_INSERT_META, UNTRUSTED_LATEX_PASTE_META, UNTRUSTED_LATEX_TEMPLATE_META } from './services/UntrustedLatex.js'
import {
  builtInDocumentTemplates,
  builtInTemplates,
  defaultDocumentTemplate,
  delimitedMathReplacements,
  imageStats,
  normalizeDocumentDelimiters,
  normalizeDocumentHeadings,
  normalizeHeadingBlocks,
  reconcileEditorImagesIntoLatexSource,
  starter,
  textIn,
  toLatex,
} from './services/DocumentSerializer.js'
import { isValidDocument, sanitizeDocumentTemplates, sanitizeFormulaTemplates } from './services/DocumentData.js'
import { LocalDocumentStore } from './services/LocalDocumentStore.js'
import { workspaceRecords, sameRecord, rebaseSyncWorkspace } from './services/LanSyncData.js'
import { createProject, createTask, loadWorkspace, updateWorkspaceTask, writeWorkspaceData, editWorkspace, mergeWorkspace, sanitizeWorkspace, uniqueProjectName } from './services/WorkspaceData.js'
import { LatexCompiler } from './services/LatexCompiler.js'
import { PDF_MODES, PdfCompileScheduler, compileInputKey, estimateSourcePages, sameCompileInput } from './services/PdfCompileScheduler.js'
import { ImageEncoder } from './services/ImageEncoder.js'
import DocumentHeader from './components/DocumentHeader.jsx'
import StudioNavigation from './components/StudioNavigation.jsx'
import { ThemeToggle } from './components/ToggleChoice.jsx'
import HomeScreen from './components/HomeScreen.jsx'
import DocumentFrame from './components/DocumentFrame.jsx'
import ProjectTabs from './components/ProjectTabs.jsx'
import { compileProject } from './services/ProjectCompilation.js'
import { locateInDocument } from './services/PdfTextSync.js'
import CommandPalette from './components/CommandPalette.jsx'
import KeyboardShortcutsDialog from './components/KeyboardShortcutsDialog.jsx'
import EditorPane from './components/EditorPane.jsx'
import PdfPreviewPane from './components/PdfPreviewPane.jsx'
import LatexSourcePane from './components/LatexSourcePane.jsx'
import { DocumentTemplatesDialog, FormulaDialog, FormulaLibraryDialog, WorkspaceDialog } from './components/DocumentDialogs.jsx'
import MathSuggestionDialog from './components/MathSuggestionDialog.jsx'
import TableLibrary from './components/TableLibrary.jsx'
import { activeTableNote } from './services/TableNoteEditor.js'
import SpellcheckTools from './components/SpellcheckTools.jsx'
import AiTools from './components/AiAssistant.jsx'
import { useMathKeyboard } from './hooks/useMathKeyboard.js'
import '@fontsource-variable/dm-sans'
import '@fontsource-variable/newsreader'
import '@fontsource-variable/newsreader/wght-italic.css'
import 'katex/dist/katex.min.css'
import './styles.css'
import './monochrome.css'
import './obsidian.css'
import './noir.css'
import './aurora.css'
import './table-library.css'
import './spellcheck.css'
import './ai.css'
import './keyboard-shortcuts.css'
import './document-frame.css'
import './workbench.css'

// LaTeX và bộ kiểm tra workspace chỉ có ba cấp tiêu đề; h4–h6 dán từ web/Word hạ về cấp 3.
const ThreeLevelHeading = Heading.extend({
  parseHTML() {
    return [1, 2, 3, 4, 5, 6].map(level => ({ tag: `h${level}`, attrs: { level: Math.min(level, 3) } }))
  },
}).configure({ levels: [1, 2, 3] })

// Loading another document must not join the undo history of the previous
// one: Ctrl+Z would bring the old task's text back and save it into this task.
function loadEditorDocument(editor, content) {
  editor.chain().setMeta('compilationLoad', true).setMeta('addToHistory', false).setContent(content, { emitUpdate: false }).run()
  const { doc, plugins } = editor.state
  editor.view.updateState(EditorState.create({ doc, plugins, selection: Selection.atStart(doc) }))
}

function findMathRanges(state, options) {
  const nodes = []
  const blocks = []
  state.doc.forEach((node, position) => { nodes.push({ node, position }); blocks.push(node.toJSON()) })
  return delimitedMathReplacements(blocks, options).map(({ start, end, nodes: replacement }) => ({
    from: nodes[start].position,
    to: nodes[end].position + nodes[end].node.nodeSize,
    replacement: replacement.map(node => state.schema.nodeFromJSON(node)),
  }))
}
function convertDelimitedMath(state, options) {
  const ranges = findMathRanges(state, options)
  if (!ranges.length) return null
  const transaction = state.tr
  const { empty, head } = state.selection
  const caretRange = empty ? ranges.find(range => head > range.from && head < range.to) : null
  for (const range of [...ranges].reverse()) transaction.replaceWith(range.from, range.to, range.replacement)
  // Whole blocks are replaced, so the caret would map past them into the next
  // paragraph. The text after the caret is unchanged; keep its distance to the
  // end of the replaced range.
  if (caretRange) {
    const start = transaction.mapping.map(caretRange.from, -1)
    const end = transaction.mapping.map(caretRange.to, 1)
    const position = Math.max(start, Math.min(end, end - (caretRange.to - head)))
    transaction.setSelection(Selection.near(transaction.doc.resolve(position), -1))
  }
  return transaction
}

function changedDocumentRanges(transactions, doc) {
  const maps = transactions.flatMap(transaction => transaction.mapping.maps)
  const ranges = []
  maps.forEach((map, mapIndex) => {
    map.forEach((_oldStart, _oldEnd, newStart, newEnd) => {
      let from = newStart
      let to = newEnd
      for (let nextMap = mapIndex + 1; nextMap < maps.length; nextMap += 1) {
        from = maps[nextMap].map(from, -1)
        to = maps[nextMap].map(to, 1)
      }
      const limit = doc.content.size
      from = Math.max(0, Math.min(limit, from))
      to = Math.max(from, Math.min(limit, to))
      ranges.push({ from, to })
    })
  })
  return ranges
}

function changedTopLevelBlocks(transactions, doc) {
  if (!doc.childCount) return []
  const blocks = new Map()
  for (const { from, to } of changedDocumentRanges(transactions, doc)) {
    const startInfo = doc.content.findIndex(from)
    const endInfo = doc.content.findIndex(to)
    const startIndex = Math.max(0, startInfo.index - 1)
    const endIndex = Math.min(doc.childCount - 1, endInfo.index + 1)
    let position = startInfo.offset
    for (let index = startInfo.index - 1; index >= startIndex; index -= 1) {
      position -= doc.child(index).nodeSize
    }
    for (let index = startIndex; index <= endIndex; index += 1) {
      const node = doc.child(index)
      blocks.set(index, { index, from: position, node })
      position += node.nodeSize
    }
  }
  return [...blocks.values()]
}

function changedTextContainsFormulaDelimiter(transactions, doc) {
  return changedDocumentRanges(transactions, doc).some(({ from, to }) => {
    const contextFrom = Math.max(0, from - 1)
    const contextTo = Math.min(doc.content.size, to + 1)
    return /[$\\[\]()]/u.test(doc.textBetween(contextFrom, contextTo, '\n', ' '))
  })
}

const FormulaDelimiters = Extension.create({
  name: 'formulaDelimiters',
  addProseMirrorPlugins() {
    return [new Plugin({
      props: { handlePaste(view, event) {
        const text = event.clipboardData?.getData('text/plain')
        const {$from} = view.state.selection
        if (!text || $from.parent.type.spec.code || $from.parent.type.name === 'codeBlock' || $from.marks().some(mark => mark.type.spec.code)) return false
        const parsed = standaloneLatexPaste(text, normalizeFormulaInput)
        if (!parsed) return false
        const name = parsed.type === 'inline' ? 'inlineMath' : 'blockMath'
        const mathNode = view.state.schema.nodes[name]
        if (!mathNode) return false
        const transaction = view.state.tr.replaceSelectionWith(mathNode.create({ latex: parsed.latex })).scrollIntoView()
        const generatedUnicode = unicodeScriptFormulas(text.trim()).some(formula => formula.source === text.trim())
        if (!generatedUnicode) transaction.setMeta(UNTRUSTED_LATEX_PASTE_META, true)
        if (!transaction.docChanged) return false
        event.preventDefault()
        view.dispatch(transaction)
        return true
      } },
      appendTransaction(transactions, _oldState, newState) {
        if (!transactions.some(transaction => transaction.docChanged)) return null
        if (!changedTextContainsFormulaDelimiter(transactions, newState.doc)) return null
        const pasted = transactions.some(isClipboardPasteTransaction)
        const conversion = convertDelimitedMath(newState, { bareFormulas: pasted })
        if (conversion && pasted) conversion.setMeta(UNTRUSTED_LATEX_PASTE_META, true)
        return conversion
      },
    })]
  },
})

const UnicodeScriptRecognition = Extension.create({
  name: 'unicodeScriptRecognition',
  addProseMirrorPlugins() {
    let editorView
    let pendingRange = null
    return [new Plugin({
      view(view) { editorView = view; return { destroy() { editorView = null } } },
      props: { handleDOMEvents: { blur(view) {
        window.setTimeout(() => {
          if (!view.isDestroyed && !view.composing) view.dispatch(view.state.tr.setMeta('unicodeScriptsComplete', true))
        }, 0)
        return false
      } } },
      appendTransaction(transactions, oldState, newState) {
        if (editorView?.composing) return null
        if (transactions.some(isHistoryTransaction)) { pendingRange = null; return null }
        // Loading/switching a saved document must never rewrite its formulas.
        if (transactions.some(transaction => transaction.getMeta('preventUpdate') || transaction.getMeta('compilationLoad') || transaction.getMeta('unicodeScriptsSkip'))) {
          pendingRange = null
          return null
        }
        const changed = transactions.some(transaction => transaction.docChanged && !transaction.getMeta('unicodeScriptsConverted'))
        if (!changed && transactions.some(transaction => transaction.getMeta('unicodeScriptsConverted'))) {
          if (pendingRange) pendingRange = { from: newState.selection.from, to: newState.selection.to }
          return null
        }
        const complete = transactions.some(transaction => transaction.getMeta('unicodeScriptsComplete'))
        const moved = !oldState.selection.eq(newState.selection)
        if (!complete && !changed && !moved) return null
        if (!changed && !pendingRange) return null
        const ranges = changed ? changedDocumentRanges(transactions, newState.doc) : [pendingRange]
        const pasted = transactions.some(isClipboardPasteTransaction)
        pendingRange = changed && !complete && !pasted ? { from: newState.selection.from, to: newState.selection.to } : null
        const conversion = convertUnicodeScriptMath(newState, {
          ranges,
          deferAtCursor: !complete && !transactions.some(isClipboardPasteTransaction),
        })
        return conversion?.setMeta('unicodeScriptsConverted', true) || null
      },
    })]
  },
})

const HeadingRecognition = Extension.create({
  name: 'headingRecognition',
  addProseMirrorPlugins() {
    return [new Plugin({
      appendTransaction(transactions, _oldState, newState) {
        if (!transactions.some(transaction => transaction.docChanged)) return null
        const activeIndex = newState.selection.$from.depth ? newState.selection.$from.index(0) : -1
        const pasted = transactions.some(isClipboardPasteTransaction)
        const replacements = []
        for (const { index, from, node } of changedTopLevelBlocks(transactions, newState.doc)) {
          const source = node.toJSON()
          const normalized = normalizeHeadingBlocks(source)
          if (index === activeIndex && node.type.name !== 'heading' && normalized.length === 1 && !pasted) continue
          if (normalized.length !== 1 || normalized[0] !== source) {
            const replacement = normalized.map(block => newState.schema.nodeFromJSON(block))
            replacements.push({
              from,
              to: from + node.nodeSize,
              nodes: replacement,
              updateAttributes: replacement.length === 1 && node.type.name === 'heading' && replacement[0].type === node.type,
            })
          }
        }
        if (!replacements.length) return null
        const transaction = newState.tr
        for (const replacement of replacements.reverse()) {
          if (replacement.updateAttributes) {
            transaction.setNodeMarkup(replacement.from, replacement.nodes[0].type, replacement.nodes[0].attrs, replacement.nodes[0].marks)
          } else {
            transaction.replaceWith(replacement.from, replacement.to, replacement.nodes)
          }
        }
        return transaction.docChanged ? transaction : null
      },
    })]
  },
})


function createTemplateId(prefix) {
  return `${prefix}${crypto.randomUUID()}`
}

function createLayoutStorage(storage) {
  return {
    getItem(key) {
      try {
        const value = storage.getItem(key)
        if (!value) return null
        const parsed = JSON.parse(value)
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
        const entries = Object.values(parsed)
        const flatLayout = entries.length > 0 && entries.every(Number.isFinite)
        const groupedLayouts = entries.length > 0 && entries.every(entry =>
          entry && typeof entry === 'object' && Array.isArray(entry.layout) && entry.layout.every(Number.isFinite),
        )
        return flatLayout || groupedLayouts ? value : null
      } catch {
        return null
      }
    },
    setItem(key, value) {
      try { storage.setItem(key, value) } catch {
        // Browser persistence is best-effort; the desktop store remains the durable copy.
      }
    },
  }
}

function App({ initialWorkspace }) {
  const storeRef = useRef(null)
  if (!storeRef.current) storeRef.current = new LocalDocumentStore(window.localStorage)
  const store = storeRef.current
  const restoredWorkspace = initialWorkspace?.version === 1 ? initialWorkspace : null
  const [workspace, setWorkspace] = useState(() => loadWorkspace(store, restoredWorkspace))
  const workspaceRef = useRef(workspace)
  const activeProject = workspace.projects.find(project => project.id === workspace.activeProjectId) || workspace.projects[0]
  const [summaryMode, setSummaryMode] = useState(false)
  const summaryModeRef = useRef(summaryMode)
  summaryModeRef.current = summaryMode
  const compilation = useMemo(() => summaryMode ? compileProject(activeProject) : null, [activeProject, summaryMode])
  const activeTask = summaryMode ? compilation : activeProject.tasks.find(task => task.id === activeProject.activeTaskId) || activeProject.tasks[0]
  const layoutStorageRef = useRef(null)
  if (!layoutStorageRef.current) layoutStorageRef.current = createLayoutStorage(store.storage)
  const compilerRef = useRef(null)
  if (!compilerRef.current) compilerRef.current = new LatexCompiler()
  const compiler = compilerRef.current
  const imageEncoderRef = useRef(null)
  if (!imageEncoderRef.current) imageEncoderRef.current = new ImageEncoder()
  const [title, setTitle] = useState(() => activeTask.title)
  const [saved, setSaved] = useState(true)
  const [lastSavedAt, setLastSavedAt] = useState(null)
  const [mode, setMode] = useState(() => ['write', 'preview', 'split', 'source', 'source-split'].includes(restoredWorkspace?.mode) ? restoredWorkspace.mode : 'split')
  const [activeTab, setActiveTab] = useState(() => ['write', 'source', 'preview'].includes(restoredWorkspace?.activeTab) ? restoredWorkspace.activeTab : 'write')
  const [theme, setTheme] = useState(() => {
    const themeDefaultsUpdated = store.readText('latex-theme-default-migrated', '') === '1'
    if (!themeDefaultsUpdated) return 'dark'
    const savedTheme = store.readText('latex-theme', restoredWorkspace?.theme ?? 'dark')
    return savedTheme === 'light' ? 'light' : 'dark'
  })
  const toggleTheme = useCallback(() => setTheme(value => value === 'dark' ? 'light' : 'dark'), [])
  const [focusMode, setFocusMode] = useState(false)
  const [homeOpen, setHomeOpen] = useState(false)
  const [layoutMemory, setLayoutMemoryState] = useState(() => store.readText('latex-layout-per-doc', '0') === '1')
  const setLayoutMemory = on => { setLayoutMemoryState(on); store.writeText('latex-layout-per-doc', on ? '1' : '0') }
  const readLayoutMap = () => { try { return JSON.parse(store.readText('latex-layout-map', '{}')) || {} } catch { return {} } }
  const [toolDrawer, setToolDrawer] = useState(null)
  // A pending Gemini request keeps its drawer: closing it would detach the answer from its selection.
  const [aiBusy, setAiBusy] = useState(false)
  const [pdfWindowOpen, setPdfWindowOpen] = useState(false)
  const [statusSlot, setStatusSlot] = useState(null)
  const [toolbarSlot, setToolbarSlot] = useState(null)
  const editorApiRef = useRef(null)
  const pdfApiRef = useRef(null)
  const [isCompact, setIsCompact] = useState(() => window.matchMedia('(max-width: 900px)').matches)
  const [navCollapsed, setNavCollapsed] = useState(false)
  const [mobileNavOpen, setMobileNavOpen] = useState(false)
  const navOpen = isCompact ? mobileNavOpen : !navCollapsed
  const closeNavigation = useCallback(() => setMobileNavOpen(false), [])
  const toggleNavigation = () => isCompact ? setMobileNavOpen(value => !value) : setNavCollapsed(value => !value)
  const [commandOpen, setCommandOpen] = useState(false)
  const [shortcutsOpen, setShortcutsOpen] = useState(false)
  const [frameOpen, setFrameOpen] = useState(false)
  const [pendingBlock, setPendingBlock] = useState(null)
  const [managerContext, setManagerContext] = useState(null)
  const [pendingHeading, setPendingHeading] = useState(null)
  const { defaultLayout, onLayoutChanged } = useDefaultLayout({ id: 'editor-preview-layout', storage: layoutStorageRef.current })
  const [formulaOpen, setFormulaOpen] = useState(false)
  const [formulaInsertError, setFormulaInsertError] = useState('')
  const [mathScanOpen, setMathScanOpen] = useState(false)
  const [formulaInputMode, setFormulaInputMode] = useState('visual')
  const [mathliveReady, setMathliveReady] = useState(false)
  const mathFieldRef = useRef(null)
  const mathKeyboard = useMathKeyboard(mathliveReady, formulaOpen && formulaInputMode === 'visual')
  const blurMathField = () => {
    const field = mathFieldRef.current
    // MathLive can retain a stale global focus reference if its host is hidden or removed while focused.
    field?.shadowRoot?.activeElement?.blur?.()
    field?.blur()
    if (field && document.activeElement === field) HTMLElement.prototype.blur.call(field)
    window.mathVirtualKeyboard?.hide()
  }
  const formulaPastedUntrustedRef = useRef(false)
  const noteFormulaTargetRef = useRef(null)
  const pendingInsertionSelectionRef = useRef(null)
  const openReferencesDialogRef = useRef(null)
  const [libraryOpen, setLibraryOpen] = useState(false)
  const [tableLibraryOpen, setTableLibraryOpen] = useState(false)
  const [newTemplateOpen, setNewTemplateOpen] = useState(false)
  const [templateName, setTemplateName] = useState('')
  const [templateLatex, setTemplateLatex] = useState('')
  const [templateType, setTemplateType] = useState('block')
  const [formula, setFormula] = useState('')
  const [katexRenderer, setKatexRenderer] = useState(null)
  const [formulaType, setFormulaType] = useState('inline')
  const [sourceDraft, setSourceDraft] = useState(() => activeTask.sourceDraft)
  const [sourceEdited, setSourceEdited] = useState(() => activeTask.sourceEdited)
  const [sourceDraftBackup, setSourceDraftBackup] = useState(() => activeTask.sourceDraftBackup)
  const [sourceSyncStatus, setSourceSyncStatus] = useState({ kind: 'idle', text: '' })
  const sourceEditedRef = useRef(sourceEdited)
  sourceEditedRef.current = sourceEdited
  const sourceDraftRef = useRef(sourceDraft)
  sourceDraftRef.current = sourceDraft
  const sourceSyncRequestRef = useRef(0)
  const lastSourceSyncRef = useRef({ taskId: '', sourceDraft: '', status: null })
  const [sourceTrusted, setSourceTrusted] = useState(() => activeTask.sourceTrusted !== false)
  const [settings, setSettings] = useState(() => sanitizeSettings(activeTask.settings))
  const [spellingSourceView, setSpellingSourceView] = useState(null)
  const [assets, setAssets] = useState(() => activeTask.assets || [])
  const assetsRef = useRef(assets)
  assetsRef.current = assets
  const [managerOpen, setManagerOpen] = useState(false)
  const [referencesDialog, setReferencesDialog] = useState(null)
  const [workspaceNotice, setWorkspaceNotice] = useState(initialWorkspace?.recoveryMessage || '')
  // Confirmations (e.g. a saved export) clear themselves unless a newer notice replaced them.
  const showTransientNotice = text => {
    setWorkspaceNotice(text)
    window.setTimeout(() => setWorkspaceNotice(current => current === text ? '' : current), 6000)
  }
  const [syncStatus, setSyncStatus] = useState(null)
  const updates = useAppUpdates()
  const syncBusyRef = useRef(null)
  const syncCanApplyRef = useRef(true)
  const syncActionRef = useRef(null)
  const [compileLog, setCompileLog] = useState('')
  const [compileErrorLine, setCompileErrorLine] = useState(null)
  const [editingFormulaPosition, setEditingFormulaPosition] = useState(null)
  const [documentTemplates, setDocumentTemplates] = useState(() => sanitizeDocumentTemplates(restoredWorkspace?.documentTemplates ?? store.readJson('latex-document-templates', [])))
  const [activeDocumentTemplateId, setActiveDocumentTemplateId] = useState(() => activeTask.activeDocumentTemplateId)
  const activeDocumentTemplateIdRef = useRef(activeDocumentTemplateId)
  activeDocumentTemplateIdRef.current = activeDocumentTemplateId
  const [documentTemplatesOpen, setDocumentTemplatesOpen] = useState(false)
  const [addingDocumentTemplate, setAddingDocumentTemplate] = useState(false)
  const [documentTemplateName, setDocumentTemplateName] = useState('')
  const [documentTemplateSource, setDocumentTemplateSource] = useState('')
  const [imageError, setImageError] = useState('')
  const [imageFocusVersion, setImageFocusVersion] = useState(0)
  const [imageSourceWarning, setImageSourceWarning] = useState('')
  const [workspaceDialogType, setWorkspaceDialogType] = useState(null)
  const focusEditorAfterDialogRef = useRef(false)
  const [workspaceFrame, setWorkspaceFrame] = useState(() => ({ templateId: '', documentTitle: '', settings: sanitizeSettings({ abstractEnabled: true }) }))
  const [workspaceItemName, setWorkspaceItemName] = useState('')
  const uploadInputRef = useRef(null)
  const imageInsertPositionRef = useRef(null)
  const [exporting, setExporting] = useState(false)
  const [pdfUrl, setPdfUrl] = useState('')
  const pdfBlobRef = useRef(null)
  const publishPdfRef = useRef(null), sharedPdfCaptureRef = useRef(null)
  const [sharedPdfRevision, setSharedPdfRevision] = useState(0)
  const [pdfShared, setPdfShared] = useState(false)
  const [pdfCached, setPdfCached] = useState(false)
  const pdfSchedulerRef = useRef(null)
  const [pdfStale, setPdfStale] = useState(false)
  const [editorPageCount, setEditorPageCount] = useState(1)
  const [pdfMode, setPdfMode] = useState(() => {
    const value = store.readText('latex-pdf-batch-mode', 'idle')
    // 0.7.0: compiling while typing made machines sluggish; everyone moves to 'idle' once,
    // except people who had already chosen manual updates.
    if (store.readText('latex-pdf-idle-default-v1', '0') !== '1') return value === 'manual' ? 'manual' : 'idle'
    return PDF_MODES.includes(value) ? value : 'idle'
  })
  const [compileState, setCompileState] = useState('waiting')
  const [compileError, setCompileError] = useState('')
  const [customTemplates, setCustomTemplates] = useState(() => sanitizeFormulaTemplates(restoredWorkspace?.customTemplates ?? store.readJson('latex-custom-templates', [])))
  const [docData, setDocData] = useState(() => {
    const storedDocument = activeTask.document
    return normalizeDocumentHeadings(normalizeDocumentDelimiters(isValidDocument(storedDocument) ? normalizeDocumentContent(storedDocument) : starter))
  })
  // Edits to the open document's content (not opening it, the theme or the
  // view) bump this; a task's updatedAt only advances when it did.
  const contentRevisionRef = useRef(0)
  const stampedRevisionRef = useRef(0)
  const loadingTaskContentRef = useRef(true)
  const contentStamp = useCallback(() => {
    if (stampedRevisionRef.current === contentRevisionRef.current) return {}
    stampedRevisionRef.current = contentRevisionRef.current
    return { updatedAt: Date.now() }
  }, [])
  const docSnapshotTimerRef = useRef(0)
  const docSnapshotVersionRef = useRef(0)
  const editor = useEditor({
    extensions: [
      Extension.create({
        name: 'compilationReadOnly',
        addProseMirrorPlugins() {
          return [new Plugin({ filterTransaction: transaction => !summaryModeRef.current || !transaction.docChanged || transaction.getMeta('compilationLoad') === true })]
        },
      }),
      StarterKit.configure({ heading: false, orderedList: false }),
      ThreeLevelHeading,
      Placeholder.configure({ placeholder: 'Bắt đầu viết nội dung của bạn…' }),
      BlockMath.configure({
        // Editing starts from the node's LaTeX; a leftover "Gõ thường" mode would show the previous plain text instead.
        katexOptions: { throwOnError: false, displayMode: true },
        onClick: (node, pos) => { if (summaryModeRef.current) return; noteFormulaTargetRef.current = null; pendingInsertionSelectionRef.current = null; formulaPastedUntrustedRef.current = false; setFormula(node.attrs.latex); setFormulaType('block'); setFormulaInputMode(current => current === 'recognize' ? 'visual' : current); setEditingFormulaPosition(pos); setFormulaOpen(true) },
      }),
      InlineMath.configure({
        katexOptions: { throwOnError: false, displayMode: false },
        onClick: (node, pos) => { if (summaryModeRef.current) return; noteFormulaTargetRef.current = null; pendingInsertionSelectionRef.current = null; formulaPastedUntrustedRef.current = false; setFormula(node.attrs.latex); setFormulaType('inline'); setFormulaInputMode(current => current === 'recognize' ? 'visual' : current); setEditingFormulaPosition(pos); setFormulaOpen(true) },
      }),
      TextAlign.configure({ types: ['heading', 'paragraph'], alignments: ['left', 'center', 'right', 'justify'] }),
      ...richTextExtensions,
      AcademicAttributes, Citation, CrossReference, Footnote,
      AcademicTable.configure({ resizable: true }),
      TableRow,
      TableHeader,
      TableCell,
      ImageBlock,
      FormulaDelimiters,
      UnicodeScriptRecognition,
      HeadingRecognition,
    ],
    content: docData,
    editorProps: {
      attributes: { spellcheck: 'false' },
    },
    onCreate: ({ editor: createdEditor }) => {
      // A source-backed task must finish importing its LaTeX before the draft
      // editor runs any normalization that could be mistaken for a user edit.
      if (sourceEditedRef.current) return
      const transaction = convertDelimitedMath(createdEditor.state)
      if (transaction) createdEditor.view.dispatch(transaction.setMeta('unicodeScriptsSkip', true))
    },
    onUpdate: ({ editor: updatedEditor, transaction, appendedTransactions }) => {
      if (!transaction.docChanged && !appendedTransactions?.some(item => item.docChanged)) return
      if (summaryModeRef.current) return
      contentRevisionRef.current += 1
      const version = ++docSnapshotVersionRef.current
      window.clearTimeout(docSnapshotTimerRef.current)
      docSnapshotTimerRef.current = window.setTimeout(() => {
        if (version !== docSnapshotVersionRef.current) return
        docSnapshotTimerRef.current = 0
        setDocData(updatedEditor.getJSON())
      }, 120)
      const wasSourceEdited = sourceEditedRef.current
      if (wasSourceEdited) {
        // Keep rich-text edits and the PDF in sync. The custom source remains
        // in sourceDraft so it can be restored if the user needs it again.
        sourceSyncRequestRef.current += 1
        sourceEditedRef.current = false
        setSourceDraftBackup(Boolean(sourceDraftRef.current.trim()))
        setSourceEdited(false)
        setSourceSyncStatus({ kind: 'idle', text: '' })
      }
      if (containsUntrustedLatex(transaction, appendedTransactions)) setSourceTrusted(false)
      setSaved(false)
    },
  })
  useEffect(() => { editor?.setEditable(!summaryMode) }, [editor, summaryMode])
  useEffect(() => {
    if (!editor) return
    const openNoteFormula = event => {
      if (summaryModeRef.current) return
      noteFormulaTargetRef.current = event.detail
      pendingInsertionSelectionRef.current = null
      formulaPastedUntrustedRef.current = false
      setFormulaInsertError('')
      setEditingFormulaPosition(null)
      setFormula(event.detail.latex || '')
      setFormulaType('inline')
      setFormulaInputMode('visual')
      setFormulaOpen(true)
    }
    editor.view.dom.addEventListener('table-note-formula', openNoteFormula)
    return () => editor.view.dom.removeEventListener('table-note-formula', openNoteFormula)
  }, [editor])
  const editorTaskIdRef = useRef(activeTask.id)
  const rememberEditorSelection = () => {
    const state = editor?.state
    if (!state) return null
    const selection = { from: state.selection.from, to: state.selection.to, doc: state.doc, taskId: activeTask.id }
    pendingInsertionSelectionRef.current = selection
    return selection
  }
  const openReferencesDialog = (tab = 'cite', editing = null) => {
    if (summaryModeRef.current) return
    const insertionSelection = editing ? null : rememberEditorSelection()
    if (editing) pendingInsertionSelectionRef.current = null
    setReferencesDialog({ tab, editing, insertionSelection })
  }
  openReferencesDialogRef.current = openReferencesDialog
  const closeReferencesDialog = () => {
    pendingInsertionSelectionRef.current = null
    setReferencesDialog(null)
  }
  useEffect(() => {
    if (!editor || editorTaskIdRef.current === activeTask.id) return
    sourceSyncRequestRef.current += 1
    docSnapshotVersionRef.current += 1
    window.clearTimeout(docSnapshotTimerRef.current)
    docSnapshotTimerRef.current = 0
    loadEditorDocument(editor, normalizeDocumentContent(activeTask.document))
    editorTaskIdRef.current = activeTask.id
  // The task ID guard prevents replacing the live editor when its persisted document snapshot changes.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor, activeTask.id])
  useEffect(() => () => {
    docSnapshotVersionRef.current += 1
    window.clearTimeout(docSnapshotTimerRef.current)
  }, [])
  const activeDocumentTemplate = builtInDocumentTemplates.find(item => item.id === activeDocumentTemplateId)
    || documentTemplates.find(item => item.id === activeDocumentTemplateId)
  const deferredDocData = useDeferredValue(docData)
  const deferredTitle = useDeferredValue(title)
  const serialization = useMemo(() => toLatex(deferredDocData, deferredTitle, activeDocumentTemplate?.source, settings), [deferredDocData, deferredTitle, activeDocumentTemplate?.source, settings])
  const citationStyle = resolveCitationStyle(settings.citationStyle, activeDocumentTemplate?.source)
  const compileAssets = useMemo(() => settings.bibliography.trim()
    ? [...assets.filter(asset => asset.filename.toLowerCase() !== 'references.bib'), { filename: 'references.bib', data: bytesToBase64(new TextEncoder().encode(bibtexForCompile(settings.bibliography, citationStyle))) }]
    : assets, [assets, settings.bibliography, citationStyle])
  // Citation labels in the editor follow the reference list and style; refresh them when either changes.
  const citationEntries = useMemo(() => parseBibtex(settings.bibliography), [settings.bibliography])
  useEffect(() => {
    const storage = editor?.storage.citation
    if (!storage || editor.isDestroyed) return
    storage.entries = citationEntries
    storage.style = citationStyle
    storage.onOpen = target => openReferencesDialogRef.current?.('cite', target?.keys ? target : null)
    editor.view.dispatch(editor.state.tr.setMeta(CITATION_REFRESH, true).setMeta('addToHistory', false))
  }, [editor, citationEntries, citationStyle])
  const compileAssetError = useMemo(() => summaryMode && compilation.errors.length ? compilation.errors.join(' ') : assetBudgetError(compileAssets), [compileAssets, summaryMode, compilation])
  const latex = serialization.latex
  const effectiveLatex = sourceEdited ? sourceDraft : latex
  const sourceDraftBackupAvailable = !sourceEdited && sourceDraftBackup
  useEffect(() => {
    const requestId = ++sourceSyncRequestRef.current
    const taskId = activeTask.id
    if (!sourceEdited || !sourceDraft.trim() || !editor || editor.isDestroyed) {
      setSourceSyncStatus({ kind: 'idle', text: '' })
      return undefined
    }
    if (lastSourceSyncRef.current.taskId === taskId && lastSourceSyncRef.current.sourceDraft === sourceDraft) {
      setSourceSyncStatus(current => current.kind === 'pending'
        ? lastSourceSyncRef.current.status || { kind: 'ready', text: 'Bản thảo đã được cập nhật từ LaTeX.' }
        : current)
      return undefined
    }

    setSourceSyncStatus({ kind: 'pending', text: 'Đang cập nhật bản thảo…' })
    const timer = window.setTimeout(async () => {
      try {
        const result = await readLatexSource(sourceDraft, serialization.images, assets)
        if (requestId !== sourceSyncRequestRef.current || !sourceEditedRef.current || editor.isDestroyed) return
        if (!isValidDocument(result.document)) throw new Error('Nội dung LaTeX chưa thể chuyển thành bản thảo.')
        docSnapshotVersionRef.current += 1
        window.clearTimeout(docSnapshotTimerRef.current)
        docSnapshotTimerRef.current = 0
        editor.chain().setMeta('addToHistory', false).setContent(normalizeDocumentContent(result.document), { emitUpdate: false }).run()
        setDocData(normalizeDocumentContent(result.document))
        if (result.title) setTitle(result.title)
        setSettings(current => {
          const metadata = result.metadata
          const next = {
            ...current,
            author: metadata.author,
            date: metadata.date,
            abstractEnabled: metadata.abstractEnabled,
            abstract: metadata.abstract,
            ...(metadata.abstractTitle ? { abstractTitle: metadata.abstractTitle } : {}),
          }
          return Object.keys(next).every(key => next[key] === current[key]) ? current : next
        })
        const details = result.warnings.slice(0, 3).join('; ')
        const syncStatus = {
          kind: result.warnings.length ? 'warning' : 'ready',
          text: result.warnings.length ? `Đã cập nhật bản thảo; một số phần được giản lược: ${details}` : 'Bản thảo đã được cập nhật từ LaTeX.',
        }
        lastSourceSyncRef.current = { taskId, sourceDraft, status: syncStatus }
        setSourceSyncStatus(syncStatus)
      } catch (error) {
        if (requestId !== sourceSyncRequestRef.current || !sourceEditedRef.current || editor.isDestroyed) return
        const detail = String(error?.message || 'Không thể đọc source LaTeX.').replace(/\s+/gu, ' ').slice(0, 180)
        setSourceSyncStatus({ kind: 'error', text: `Chưa cập nhật bản thảo: ${detail}` })
      }
    }, 700)
    return () => window.clearTimeout(timer)
  }, [activeTask.id, editor, sourceEdited, sourceDraft, serialization.images, assets])
  useEffect(() => {
    if (!sourceEdited) {
      setImageSourceWarning('')
      return
    }
    const result = reconcileEditorImagesIntoLatexSource(sourceDraft, serialization.images, serialization.imageAnchors)
    setImageSourceWarning(result.unplacedImages.length
      ? `Không thể xác định vị trí của ${result.unplacedImages.join(', ')} trong Source riêng vì không tìm thấy đoạn văn bản quanh ảnh. Ảnh vẫn ở bản thảo nhưng chưa được đưa vào PDF. Hãy khôi phục source tự sinh hoặc thêm \\includegraphics tại vị trí mong muốn.`
      : '')
    if (result.source !== sourceDraft) setSourceDraft(result.source)
  }, [sourceEdited, sourceDraft, serialization.images, serialization.imageAnchors])
  const normalizedFormula = normalizeFormulaInput
  const outline = useMemo(
    () => (normalizeDocumentHeadings(deferredDocData).content || [])
      .filter(node => node.type === 'heading')
      .map((node, index) => ({
        label: textIn(node) || `Tiêu đề ${index + 1}`,
        level: node.attrs?.level || 1,
      })),
    [deferredDocData],
  )
  const wordCount = useMemo(() => {
    const text = textIn(deferredDocData).trim()
    return text ? text.split(/\s+/).length : 0
  }, [deferredDocData])
  const formulaCount = useMemo(() => {
    let count = 0
    const visit = node => {
      if (node?.type === 'inlineMath' || node?.type === 'blockMath') count += 1
      for (const child of node?.content || []) visit(child)
    }
    visit(deferredDocData)
    return count
  }, [deferredDocData])
  const imageSummary = useMemo(() => imageStats(deferredDocData), [deferredDocData])
  const writeWorkspace = useCallback(next => {
    workspaceRef.current = next
    setWorkspace(next)
    setSaved(false)
    return true
  }, [])
  const saveCurrentTaskSnapshot = useCallback(() => {
    if (summaryModeRef.current) return true
    const current = workspaceRef.current
    const project = current.projects.find(item => item.id === activeProject.id)
    const task = project?.tasks.find(item => item.id === activeTask.id)
    if (!project || !task) return false
    const next = updateWorkspaceTask(current, project.id, task.id, {
      title,
      document: editor && editorTaskIdRef.current === task.id ? editor.getJSON() : docData,
      sourceDraft,
      sourceEdited,
      sourceDraftBackup,
      activeDocumentTemplateId,
      settings, assets, sourceTrusted,
      ...contentStamp(),
    })
    return writeWorkspace(next)
  }, [title, docData, sourceDraft, sourceEdited, sourceDraftBackup, activeDocumentTemplateId, activeProject.id, activeTask.id, settings, assets, sourceTrusted, editor, writeWorkspace, contentStamp])
  useEffect(() => {
    if (!loadingTaskContentRef.current) contentRevisionRef.current += 1
  }, [title, sourceDraft, sourceEdited, sourceDraftBackup, activeDocumentTemplateId, settings, assets, sourceTrusted])
  // Runs after the effect above on every render: values set by loading a task
  // are not edits, later changes are.
  useEffect(() => { loadingTaskContentRef.current = false })
  const loadTaskIntoEditor = task => {
    loadingTaskContentRef.current = true
    stampedRevisionRef.current = contentRevisionRef.current
    sourceSyncRequestRef.current += 1
    docSnapshotVersionRef.current += 1
    window.clearTimeout(docSnapshotTimerRef.current)
    docSnapshotTimerRef.current = 0
    setTitle(task.title)
    setDocData(normalizeDocumentHeadings(normalizeDocumentDelimiters(isValidDocument(task.document) ? normalizeDocumentContent(task.document) : starter)))
    setSourceDraft(task.sourceDraft)
    sourceDraftRef.current = task.sourceDraft
    setSourceSyncStatus({ kind: 'idle', text: '' })
    setSourceDraftBackup(task.sourceDraftBackup)
    sourceEditedRef.current = task.sourceEdited
    setSourceEdited(task.sourceEdited)
    setActiveDocumentTemplateId(task.activeDocumentTemplateId)
    setSettings(sanitizeSettings(task.settings))
    setAssets(task.assets || [])
    setSourceTrusted(task.sourceTrusted !== false)
    setSaved(true)
    setImageError('')
    // The scheduler owns PDF lifecycle. A LAN merge of another document may
    // reload this unchanged task; clearing its URL would hide a valid PDF.
  }
  const switchToTask = (projectId, taskId) => {
    saveCurrentTaskSnapshot()
    if (layoutMemory && !isCompact) {
      const remembered = readLayoutMap()[taskId]
      if (['write', 'split', 'source', 'source-split', 'preview'].includes(remembered)) setMode(remembered)
    }
    summaryModeRef.current = false
    setSummaryMode(false)
    const current = workspaceRef.current
    const project = current.projects.find(item => item.id === projectId)
    const task = project?.tasks.find(item => item.id === taskId)
    if (!project || !task) return
    const next = {
      ...current,
      activeProjectId: project.id,
      projects: current.projects.map(item => item.id === project.id ? { ...item, activeTaskId: task.id } : item),
    }
    writeWorkspace(next)
    loadTaskIntoEditor(task)
  }
  const createWorkspaceItem = () => {
    const name = workspaceItemName.trim()
    if (!name || !workspaceDialogType) return
    saveCurrentTaskSnapshot()
    const current = workspaceRef.current
    let next
    const selectedTemplate = [...builtInDocumentTemplates, ...documentTemplates].find(item => item.id === workspaceFrame.templateId)
    const task = createTask(workspaceDialogType === 'project' ? workspaceFrame.documentTitle.trim() || name : name, structuredClone(selectedTemplate?.starterDocument || (workspaceDialogType === 'task' ? { type: 'doc', content: [{ type: 'paragraph' }] } : starter)))
    task.settings = sanitizeSettings(workspaceFrame.settings)
    task.activeDocumentTemplateId = selectedTemplate?.id || ''
    task.sourceTrusted = !selectedTemplate?.untrusted
    if (workspaceDialogType === 'project') {
      const project = createProject(uniqueProjectName(current.projects, name), task)
      next = { ...current, projects: [...current.projects, project], activeProjectId: project.id }
    } else {
      const project = current.projects.find(item => item.id === current.activeProjectId)
      if (!project) return
      next = {
        ...current,
        projects: current.projects.map(item => item.id === project.id ? {
          ...item,
          tasks: [...item.tasks, task],
          activeTaskId: task.id,
        } : item),
      }
    }
    summaryModeRef.current = false
    setSummaryMode(false)
    writeWorkspace(next)
    loadTaskIntoEditor(task)
    focusEditorAfterDialogRef.current = true
    setWorkspaceDialogType(null)
    setActiveTab('write')
    if (mode === 'source' || mode === 'preview') setMode('write')
    else if (mode === 'source-split') setMode('split')
    setWorkspaceItemName('')
  }
  useEffect(() => {
    const timer = window.setTimeout(() => saveCurrentTaskSnapshot(), 220)
    return () => window.clearTimeout(timer)
  }, [saveCurrentTaskSnapshot])
  useLayoutEffect(() => {
    document.documentElement.dataset.theme = theme
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'dark' ? '#000000' : '#f3f4f9')
    store.writeText('latex-theme', theme)
    store.writeText('latex-theme-default-migrated', '1')
  }, [theme, store])
  const latestWorkspaceRef = useRef(null)
  latestWorkspaceRef.current = {
    version: 1,
    projects: workspace.projects,
    activeProjectId: workspace.activeProjectId,
    activeTaskId: activeTask.id,
    title,
    document: docData,
    sourceDraft,
    sourceEdited,
    sourceDraftBackup,
    theme,
    customTemplates,
    documentTemplates,
    activeDocumentTemplateId,
    mode,
    activeTab,
    settings, assets, sourceTrusted,
  }
  const workspaceRevisionRef = useRef(0)
  const workspaceDirtyRef = useRef(false)
  const workspaceWriteQueueRef = useRef(Promise.resolve())
  const persistWorkspaceRef = useRef(null)
  persistWorkspaceRef.current = force => {
    const save = async () => {
      if (!force && !workspaceDirtyRef.current) return true
      const revision = workspaceRevisionRef.current
      const latest = latestWorkspaceRef.current
      const current = workspaceRef.current
      const project = current.projects.find(item => item.id === latest.activeProjectId)
      const task = project?.tasks.find(item => item.id === latest.activeTaskId)
      const snapshot = project && task ? updateWorkspaceTask(current, project.id, task.id, {
        title: latest.title,
        document: editor && editorTaskIdRef.current === task.id ? editor.getJSON() : latest.document,
        sourceDraft: latest.sourceDraft,
        sourceEdited: latest.sourceEdited,
        sourceDraftBackup: latest.sourceDraftBackup,
        activeDocumentTemplateId: latest.activeDocumentTemplateId,
        settings: latest.settings, assets: latest.assets, sourceTrusted: latest.sourceTrusted,
        ...contentStamp(),
      }) : current
      workspaceRef.current = snapshot
      const workspace = {
        ...latestWorkspaceRef.current,
        projects: snapshot.projects,
        activeProjectId: snapshot.activeProjectId,
        savedAt: new Date().toISOString(),
      }
      let nativeSaved = false
      if (window.desktopAPI?.saveWorkspace) {
        try { nativeSaved = (await window.desktopAPI.saveWorkspace(workspace))?.saved === true }
        catch (error) { console.error('Không thể ghi bản sao tiến trình cục bộ:', error) }
      }
      const localSaved = [
        nativeSaved || writeWorkspaceData(store, { projects: workspace.projects, activeProjectId: workspace.activeProjectId, savedAt: workspace.savedAt }),
        store.writeText('latex-theme', workspace.theme),
        store.writeJson('latex-custom-templates', workspace.customTemplates),
        store.writeJson('latex-document-templates', workspace.documentTemplates),
      ].every(Boolean)
      const persisted = window.desktopAPI?.saveWorkspace ? nativeSaved : localSaved
      if (revision === workspaceRevisionRef.current) {
        workspaceDirtyRef.current = !persisted
        setSaved(persisted)
        if (persisted) setLastSavedAt(new Date())
        if (!persisted) setImageError('Không thể lưu tiến trình trên máy. Hãy kiểm tra dung lượng ổ đĩa rồi thử lại.')
      }
      return persisted
    }
    const pending = workspaceWriteQueueRef.current.catch(() => false).then(save)
    workspaceWriteQueueRef.current = pending
    return pending
  }
  useEffect(() => {
    workspaceRevisionRef.current += 1
    workspaceDirtyRef.current = true
    setSaved(false)
    const timer = window.setTimeout(() => { void persistWorkspaceRef.current?.(false) }, 300)
    return () => window.clearTimeout(timer)
  }, [title, docData, sourceDraft, sourceEdited, sourceDraftBackup, theme, customTemplates, documentTemplates, activeDocumentTemplateId, mode, activeTab, workspace, settings, assets, sourceTrusted])
  useEffect(() => {
    const interval = window.setInterval(() => {
      if (workspaceDirtyRef.current) void persistWorkspaceRef.current?.(false)
    }, 1500)
    const flush = () => { void persistWorkspaceRef.current?.(true) }
    const visibility = () => { if (document.visibilityState === 'hidden') flush() }
    window.addEventListener('pagehide', flush)
    document.addEventListener('visibilitychange', visibility)
    const unregisterClose = window.desktopAPI?.onFlushBeforeClose(async () => {
      try {
        const saved = await persistWorkspaceRef.current?.(true)
        window.desktopAPI.completeClose(saved === true)
      } catch (error) {
        console.error('Không thể hoàn tất lần lưu trước khi đóng:', error)
        window.desktopAPI.completeClose(false)
      }
    })
    return () => {
      window.clearInterval(interval)
      window.removeEventListener('pagehide', flush)
      document.removeEventListener('visibilitychange', visibility)
      unregisterClose?.()
    }
  }, [])
  useEffect(() => { const media = window.matchMedia('(max-width: 900px)'); const onChange = event => setIsCompact(event.matches); media.addEventListener('change', onChange); return () => media.removeEventListener('change', onChange) }, [])
  useEffect(() => {
    const keyboard = event => {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return
      const dialog = document.querySelector('.modal-backdrop [role="dialog"], dialog[open]')
      let action
      if (matchesShortcut(event, 'help') && (!dialog || dialog.classList.contains('studio-shortcuts'))) action = () => setShortcutsOpen(value => !value)
      else if (matchesShortcut(event, 'commands') && (!dialog || dialog.classList.contains('mono-command') && !dialog.classList.contains('studio-shortcuts'))) action = () => { setMobileNavOpen(false); setCommandOpen(value => !value) }
      else if (matchesShortcut(event, 'save') && !dialog) action = () => { void persistWorkspaceRef.current?.(true) }
      if (!action) return
      event.preventDefault()
      event.stopPropagation()
      if (!event.repeat) action()
    }
    window.addEventListener('keydown', keyboard, true)
    return () => window.removeEventListener('keydown', keyboard, true)
  }, [])
  useEffect(() => {
    if (!formulaOpen && !mathScanOpen && !libraryOpen && !tableLibraryOpen && !documentTemplatesOpen && !workspaceDialogType && !managerOpen && !referencesDialog) return
    const dialog = document.querySelector('.modal-backdrop [role="dialog"]')
    if (!dialog) return
    const previouslyFocused = document.activeElement
    const focusable = () => [...dialog.querySelectorAll('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), math-field, [tabindex]:not([tabindex="-1"])')].filter(node => node.getClientRects().length && !node.closest('[hidden], [inert]'))
    // MathLive can be present before its custom-element internals are ready;
    // the dedicated effect below focuses it after the field mounts.
    const initialTarget = focusable().find(node => node.matches('input, select, textarea')) || focusable()[0]
    initialTarget?.focus()
    const onKeyDown = event => {
      if (event.key === 'Escape') {
        // Escape cancels an IME (Telex/VNI) composition first; a busy dialog keeps its pending result, as its close button does.
        if (event.isComposing || dialog.matches('[aria-busy="true"]') || dialog.querySelector('[aria-busy="true"]')) return
        if (window.mathVirtualKeyboard?.visible) {
          event.preventDefault()
          event.stopImmediatePropagation()
          window.mathVirtualKeyboard.hide()
          return
        }
        // Captured and consumed so the editor's document-level Escape does not also collapse its toolbar.
        event.preventDefault()
        if (formulaOpen) blurMathField()
        pendingInsertionSelectionRef.current = null; setFormulaOpen(false); setMathScanOpen(false); setLibraryOpen(false); setTableLibraryOpen(false); setDocumentTemplatesOpen(false); setWorkspaceDialogType(null); setManagerOpen(false); setManagerContext(null); setReferencesDialog(null); return
      }
      if (event.key !== 'Tab') return
      const items = focusable()
      if (!items.length) return
      const first = items[0], last = items[items.length - 1]
      if (event.shiftKey && (document.activeElement === first || !dialog.contains(document.activeElement))) { event.preventDefault(); last.focus() }
      else if (!event.shiftKey && (document.activeElement === last || !dialog.contains(document.activeElement))) { event.preventDefault(); first.focus() }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
      // A new document is typed into right away; when the opener is gone
      // (it lived in a closed menu), the editor takes focus instead of <body>.
      const editorElement = document.querySelector('.studio-paper .ProseMirror')
      if (focusEditorAfterDialogRef.current || !previouslyFocused?.isConnected || previouslyFocused === document.body) editorElement?.focus()
      else previouslyFocused.focus?.()
      focusEditorAfterDialogRef.current = false
    }
  }, [formulaOpen, mathScanOpen, libraryOpen, tableLibraryOpen, documentTemplatesOpen, workspaceDialogType, managerOpen, referencesDialog])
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
  }, [formulaOpen, formulaInputMode, mathliveReady, formula])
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
  const liveLatexCacheRef = useRef(null)
  const captureCompileInput = useCallback(({ trusted = sourceTrusted } = {}) => {
    // Manual update/export reads the editor itself, not its deferred 120 ms snapshot.
    // ProseMirror documents are immutable: while the editor state is unchanged the
    // previous serialization is reused (this runs on every snapshot, deferred
    // render and sync tick, and a long manuscript takes a while to serialize).
    const doc = editor && !editor.isDestroyed ? editor.state.doc : null
    const templateSource = activeDocumentTemplate?.source
    const cached = liveLatexCacheRef.current
    const live = doc && cached?.doc === doc && cached.title === title && cached.templateSource === templateSource && cached.settings === settings
      ? cached.live
      : toLatex(doc ? editor.getJSON() : docData, title, templateSource, settings)
    if (doc) liveLatexCacheRef.current = { doc, title, templateSource, settings, live }
    const source = sourceEditedRef.current
      ? reconcileEditorImagesIntoLatexSource(sourceDraftRef.current, live.images, live.imageAnchors).source
      : live.latex
    return {
      id: activeTask.id, source, images: live.images, assets: compileAssets,
      pageCount: sourceEdited ? estimateSourcePages(source) : editorPageCount,
      blocked: !trusted ? 'Source nhập từ ngoài đang chờ bạn xác nhận tin cậy.'
        : compileAssetError ? `Không thể biên dịch với cấu hình tài nguyên hiện tại. ${compileAssetError}` : '',
    }
  }, [editor, docData, title, activeDocumentTemplate?.source, settings, activeTask.id, compileAssets, sourceTrusted, sourceEdited, compileAssetError, editorPageCount])
  const latestCompileCaptureRef = useRef(captureCompileInput)
  useLayoutEffect(() => { latestCompileCaptureRef.current = captureCompileInput }, [captureCompileInput])
  useEffect(() => {
    const scheduler = new PdfCompileScheduler({
      compile: (...args) => compiler.compile(...args),
      onState: state => {
        setPdfShared(state.shared)
        setPdfCached(state.cached)
        setCompileState(state.status)
        setCompileError(state.error)
        setCompileLog(state.log)
        setCompileErrorLine(state.line)
        setPdfStale(state.stale)
        if (pdfBlobRef.current !== state.blob) {
          pdfBlobRef.current = state.blob
          setPdfUrl(state.blob ? URL.createObjectURL(state.blob) : '')
          if (state.status === 'ready' && state.blob && !state.cached) void publishPdfRef.current?.(state.blob, state.input)
          if (state.status === 'ready' && state.blob && !state.cached && state.input) void rememberPdf(state.blob, state.input)
        }
      },
    })
    pdfSchedulerRef.current = scheduler
    return () => { scheduler.dispose(); pdfSchedulerRef.current = null }
  }, [compiler])
  useEffect(() => {
    pdfSchedulerRef.current?.setMode(pdfMode)
    store.writeText('latex-pdf-batch-mode', pdfMode)
    store.writeText('latex-pdf-idle-default-v1', '1')
  }, [pdfMode, store])
  useEffect(() => {
    pdfSchedulerRef.current?.update(captureCompileInput())
  }, [captureCompileInput, effectiveLatex, sourceEdited])
  const syncActive = Boolean(syncStatus && ((syncStatus.mode && syncStatus.mode !== 'off') || syncStatus.projectSync?.length))
  useEffect(() => {
    if (!window.desktopAPI?.getSyncPdf || !syncActive) return undefined
    let disposed = false
    const timer = window.setTimeout(async () => {
      const input = latestCompileCaptureRef.current()
      const scheduler = pdfSchedulerRef.current
      try {
        const cached = await window.desktopAPI.getSyncPdf(sharedPdfCaptureRef.current(), input)
        if (disposed || !cached || !sameCompileInput(input, latestCompileCaptureRef.current())) return
        if (sameCompileInput(scheduler?.result?.input, input) && (!cached.shared || scheduler.result.sha256 === cached.sha256)) return
        scheduler.receiveShared(input, new Blob([cached.bytes], { type: 'application/pdf' }), { shared: cached.shared, sha256: cached.sha256 })
      } catch (error) { console.error('Không nhận được PDF đồng bộ:', error) }
    }, 150)
    return () => { disposed = true; window.clearTimeout(timer) }
  }, [captureCompileInput, sharedPdfRevision, syncActive])
  // Opening the app or a document no longer compiles; show its last PDF right away.
  useEffect(() => {
    const cache = window.desktopAPI?.pdfCache
    if (!cache || summaryMode) return undefined
    let disposed = false
    const taskId = activeTask.id
    const timer = window.setTimeout(async () => {
      try {
        const entry = await cache.get(taskId)
        const scheduler = pdfSchedulerRef.current
        if (disposed || !entry || !scheduler || scheduler.result) return
        const input = latestCompileCaptureRef.current()
        if (input.id !== taskId) return
        const blob = new Blob([entry.bytes], { type: 'application/pdf' })
        if (!input.blocked && entry.key === await compileInputKey(input) && sameCompileInput(input, latestCompileCaptureRef.current())) scheduler.receiveShared(input, blob, { shared: false })
        else scheduler.receiveStale(blob)
      } catch (error) { console.error('Không mở được PDF gần nhất:', error) }
    }, 120)
    return () => { disposed = true; window.clearTimeout(timer) }
  }, [activeTask.id, summaryMode])
  useEffect(() => () => { if (pdfUrl) URL.revokeObjectURL(pdfUrl) }, [pdfUrl])
  useEffect(() => {
    if (activeDocumentTemplateId && ![...builtInDocumentTemplates, ...documentTemplates].some(item => item.id === activeDocumentTemplateId)) setActiveDocumentTemplateId('')
  }, [activeDocumentTemplateId, documentTemplates])
  const insertMath = (value, type, untrusted = false, untrustedMeta = UNTRUSTED_LATEX_TEMPLATE_META) => {
    if (!editor || !value.trim()) return
    const latexValue = normalizeFormulaInput(value)
    const noteTarget = noteFormulaTargetRef.current
    if (noteTarget) return noteTarget.note.insertFormula(noteTarget, latexValue, untrusted)
    const saved = pendingInsertionSelectionRef.current
    const useSaved = saved?.taskId === activeTask.id && saved.doc === editor.state.doc
    const selection = useSaved ? saved : editor.state.selection
    const { from, to } = selection
    const chain = editor.chain()
    if (type === 'block') {
      const mathNode = editor.schema.nodes.blockMath.create({ latex: latexValue })
      chain.command(({ tr }) => {
        tr.replaceRangeWith(from, to, mathNode)
        return true
      })
    } else {
      chain.insertContentAt({ from, to }, { type: 'inlineMath', attrs: { latex: latexValue } })
    }
    if (untrusted) chain.setMeta(untrustedMeta, true)
    chain.run()
    pendingInsertionSelectionRef.current = null
    editor.commands.focus()
  }
  const insertFormula = () => {
    if (!editor || !formula.trim()) return
    // Broken syntax (unbalanced braces, a dangling ^) breaks XeLaTeX for the
    // whole document. Commands KaTeX does not know may still exist in LaTeX.
    if (katexRenderer) {
      try {
        katexRenderer.renderToString(normalizeFormulaInput(formula), { throwOnError: true, displayMode: formulaType === 'block' })
      } catch (error) {
        if (!/Undefined control sequence|No such environment|Unknown (?:column|environment)/i.test(String(error?.message))) {
          setFormulaInsertError(`Công thức chưa đúng cú pháp: ${String(error?.message || error).replace(/^KaTeX parse error:\s*/, '')}`)
          return
        }
      }
    }
    const noteTarget = noteFormulaTargetRef.current
    if (noteTarget) {
      if (!noteTarget.note.insertFormula(noteTarget, normalizeFormulaInput(formula), formulaPastedUntrustedRef.current)) {
        setFormulaInsertError('Không thể chèn công thức: ghi chú tối đa 2.000 ký tự hoặc vị trí đang sửa đã thay đổi.')
        return
      }
      formulaPastedUntrustedRef.current = false
      closeFormula()
      return
    }
    if (editingFormulaPosition !== null) {
      const transaction = updateMathNode(editor.state, editingFormulaPosition, normalizeFormulaInput(formula), formulaType)
      if (transaction) {
        if (formulaPastedUntrustedRef.current) transaction.setMeta(UNTRUSTED_LATEX_INSERT_META, true)
        editor.view.dispatch(transaction.scrollIntoView())
      }
      formulaPastedUntrustedRef.current = false
      setEditingFormulaPosition(null); closeFormula(); return
    }
    insertMath(formula, formulaType, formulaPastedUntrustedRef.current, UNTRUSTED_LATEX_INSERT_META)
    formulaPastedUntrustedRef.current = false
    closeFormula()
  }
  const saveTemplate = () => {
    if (!templateName.trim() || !templateLatex.trim()) return
    if (templateName.trim().length > 120 || templateLatex.length > 12_000) { setImageError('Tên mẫu tối đa 120 ký tự; công thức tối đa 12.000 ký tự.'); return }
    const item = { id: createTemplateId('custom-'), name: templateName.trim(), latex: normalizeFormulaInput(templateLatex), type: templateType }
    const next = [...customTemplates, item]
    if (!store.writeJson('latex-custom-templates', next)) {
      setImageError('Không đủ dung lượng lưu mẫu công thức. Hãy xóa bớt mẫu hoặc ảnh rồi thử lại.')
      return
    }
    setCustomTemplates(next)
    setTemplateName(''); setTemplateLatex(''); setNewTemplateOpen(false)
  }
  const removeTemplate = (id) => {
    const next = customTemplates.filter(item => item.id !== id)
    if (!store.writeJson('latex-custom-templates', next)) {
      setImageError('Không thể cập nhật mẫu công thức trên máy.')
      return
    }
    setCustomTemplates(next)
  }
  const applyDocumentTemplate = id => {
    const selectedBuiltIn = builtInDocumentTemplates.find(item => item.id === id)
    if (selectedBuiltIn?.starterDocument) {
      const currentDocument = editor?.getJSON() || docData
      const previousTemplate = builtInDocumentTemplates.find(item => item.id === activeDocumentTemplateIdRef.current)
      const currentNodes = Array.isArray(currentDocument?.content) ? currentDocument.content : []
      const blankParagraph = node => node?.type === 'paragraph'
        && !(node.content || []).some(child => child.type !== 'text' || String(child.text || '').trim())
      const sameOutlineNode = (actual, expected) => {
        if (actual?.type !== expected?.type) return false
        if (expected.type === 'heading') return Number(actual.attrs?.level) === Number(expected.attrs?.level) && textIn(actual).trim() === textIn(expected).trim()
        return expected.type === 'paragraph' && blankParagraph(actual)
      }
      let contentToKeep = currentNodes
      const previousOutline = previousTemplate?.starterDocument?.content || []
      if (previousOutline.length && currentNodes.length >= previousOutline.length
        && previousOutline.every((node, index) => sameOutlineNode(currentNodes[index], node))) {
        let firstKeptNode = previousOutline.length
        const stagingHeading = currentNodes[firstKeptNode]
        if (stagingHeading?.type === 'heading' && Number(stagingHeading.attrs?.level) === 1
          && textIn(stagingHeading).trim() === 'Nội dung hiện có (chưa sắp xếp)') firstKeptNode++
        contentToKeep = currentNodes.slice(firstKeptNode)
      }
      const hasExistingContent = contentToKeep.some(node => node.type !== 'paragraph' || !blankParagraph(node))
      const nextDocument = {
        type: 'doc',
        content: [
          ...selectedBuiltIn.starterDocument.content,
          ...(hasExistingContent ? [
            { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'Nội dung hiện có (chưa sắp xếp)' }] },
            ...contentToKeep,
          ] : []),
        ],
      }
      docSnapshotVersionRef.current += 1
      window.clearTimeout(docSnapshotTimerRef.current)
      docSnapshotTimerRef.current = 0
      editor?.commands.setContent(nextDocument, { emitUpdate: false })
      setDocData(nextDocument)
    }
    setActiveDocumentTemplateId(id)
    if (sourceEdited && sourceDraft.trim()) setSourceDraftBackup(true)
    sourceEditedRef.current = false
    setSourceEdited(false)
    const builtIn = !id || builtInDocumentTemplates.some(item => item.id === id)
    const custom = documentTemplates.find(item => item.id === id)
    setSourceTrusted(current => {
      if (custom?.untrusted) return false
      if (assets.length || (!builtIn && !custom)) return current
      return true
    })
    store.remove('latex-source-mode')
    setDocumentTemplatesOpen(false)
  }
  const saveDocumentTemplate = () => {
    const source = documentTemplateSource.trim()
    if (!documentTemplateName.trim() || !source.includes('{{content}}')) return
    if (documentTemplateName.trim().length > 120 || new TextEncoder().encode(source).length > 800 * 1024) { setImageError('Tên mẫu tối đa 120 ký tự; source tối đa 800 KB.'); return }
    const item = { id: createTemplateId('layout-'), name: documentTemplateName.trim(), source }
    const next = [...documentTemplates, item]
    try {
      if (!store.writeJson('latex-document-templates', next)) throw new Error('Không thể lưu mẫu LaTeX.')
      setDocumentTemplates(next)
      applyDocumentTemplate(item.id)
      setDocumentTemplateName(''); setDocumentTemplateSource(''); setAddingDocumentTemplate(false)
    } catch {
      setImageError('Không đủ dung lượng lưu mẫu LaTeX. Hãy xóa bớt mẫu hoặc ảnh rồi thử lại.')
    }
  }
  const removeDocumentTemplate = id => {
    const next = documentTemplates.filter(item => item.id !== id)
    setDocumentTemplates(next)
    if (activeDocumentTemplateId === id) setActiveDocumentTemplateId('')
  }
  const insertImageFile = async event => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file || !editor) return
    setImageError('')
    if (!file.type.startsWith('image/')) { setImageError('Hãy chọn một tệp hình ảnh.'); return }
    if (file.size > 15 * 1024 * 1024) { setImageError('Ảnh gốc vượt quá 15 MB. Hãy chọn ảnh nhỏ hơn.'); return }
    if (imageSummary.count >= MAX_DOCUMENT_IMAGES) { setImageError(`Mỗi tài liệu có thể lưu tối đa ${MAX_DOCUMENT_IMAGES} ảnh.`); return }
    const taskId = editorTaskIdRef.current
    try {
      const src = await imageEncoderRef.current.encode(file)
      // Encoding is async: the saved position belongs to the document that was open when the image was chosen.
      if (editor.isDestroyed || summaryModeRef.current || editorTaskIdRef.current !== taskId) {
        imageInsertPositionRef.current = null
        setImageError('Ảnh chưa được chèn vì tài liệu đã thay đổi trong lúc xử lý ảnh. Hãy chọn lại ảnh.')
        return
      }
      const latest = imageStats(editor.getJSON())
      if (latest.count >= MAX_DOCUMENT_IMAGES) { setImageError(`Mỗi tài liệu có thể lưu tối đa ${MAX_DOCUMENT_IMAGES} ảnh.`); return }
      const encodedImage = src.slice(src.indexOf(',') + 1)
      if (latest.storedBytes + base64ByteLength(encodedImage) > MAX_TOTAL_DOCUMENT_IMAGE_BYTES) { setImageError('Ảnh vượt quá dung lượng lưu trên máy. Hãy xóa bớt ảnh trong tài liệu.'); return }
      const position = Math.min(imageInsertPositionRef.current ?? editor.state.selection.to, editor.state.doc.content.size)
      const mime = src.match(/^data:image\/(png|jpeg)/)?.[1]
      if (!mime || !['png', 'jpeg'].includes(mime)) throw new Error('Định dạng ảnh sau khi chuyển đổi không được hỗ trợ.')
      const inserted = editor.chain().focus().insertContentAt(position, { type: 'imageBlock', attrs: { src, alt: file.name, filename: file.name } }).run()
      if (!inserted) throw new Error('Không thể chèn ảnh vào vị trí hiện tại.')
      setImageFocusVersion(version => version + 1)
      imageInsertPositionRef.current = null
    } catch (error) { setImageError(error.message || 'Không thể chèn ảnh.') }
  }
  const exportPdf = async () => {
    if (exporting || ((!sourceTrusted || compileAssetError) && !(pdfCached && !pdfStale))) return
    const scheduler = pdfSchedulerRef.current
    const documentId = activeTask.id
    setExporting(true)
    try {
      const filename = `${title.replace(/[\\/:*?"<>|]/g, '').trim() || 'tai-lieu'}.pdf`
      let blob
      // If editing continued during compilation, export only after the latest revision is ready.
      let current = false
      do {
        const input = latestCompileCaptureRef.current()
        if (input.id !== documentId) throw new DOMException('Đã chuyển tài liệu.', 'AbortError')
        blob = await scheduler.request(input)
        const latest = latestCompileCaptureRef.current()
        if (latest.id !== documentId) throw new DOMException('Đã chuyển tài liệu.', 'AbortError')
        if (latest.blocked && !scheduler.result?.cached) throw new Error(latest.blocked)
        current = sameCompileInput(scheduler.result?.input, latest)
      } while (!current)
      if (window.desktopAPI?.savePdf) {
        const bytes = new Uint8Array(await blob.arrayBuffer())
        const result = await window.desktopAPI.savePdf(bytes, filename)
        if (result?.saved) showTransientNotice(`Đã lưu ${result.name || filename}.`)
      } else {
        const url = URL.createObjectURL(blob)
        const anchor = window.document.createElement('a'); anchor.href = url; anchor.download = filename; anchor.click()
        window.setTimeout(() => URL.revokeObjectURL(url), 1000)
      }
    } catch (error) {
      if (error.name !== 'AbortError') {
        console.error(error)
        // A banner instead of alert(): it does not freeze the window and stays readable.
        const detail = String(error.message || 'Hãy thử lại.').replace(/^Error invoking remote method '[^']+': (?:\w*Error: )?/, '')
        setWorkspaceNotice(`Chưa thể lưu PDF. ${detail}`)
      }
    } finally {
      setExporting(false)
    }
  }
  const updateSource = value => {
    if (summaryModeRef.current) return
    if (!acceptsSourceEdit(effectiveLatex, value)) {
      setImageError('Source LaTeX vượt giới hạn 800 KB. Hãy giảm nội dung trước khi biên dịch.')
      return
    }
    sourceSyncRequestRef.current += 1
    sourceEditedRef.current = true
    sourceDraftRef.current = value
    setSourceSyncStatus({ kind: 'pending', text: 'Đang cập nhật bản thảo…' })
    setSourceDraftBackup(false)
    setSourceDraft(value)
    setSourceEdited(true)
  }
  const resetSource = () => {
    if (sourceEdited && !window.confirm('Quay về source tạo từ bản thảo? Hãy sao lưu trước nếu cần giữ source riêng.')) return
    sourceSyncRequestRef.current += 1
    sourceEditedRef.current = false
    sourceDraftRef.current = ''
    setSourceSyncStatus({ kind: 'idle', text: '' })
    setSourceDraft('')
    setSourceDraftBackup(false)
    setSourceEdited(false)
    store.writeText('latex-source', latex)
    store.remove('latex-source-mode')
  }
  const restoreSourceDraft = () => {
    if (!sourceDraftBackup || !sourceDraft.trim()) return
    sourceEditedRef.current = true
    setSourceDraftBackup(false)
    setSourceEdited(true)
    setSourceTrusted(false)
  }
  const format = (action, options) => { if (summaryModeRef.current) return; const chain = editor?.chain().focus(); if (!chain) return; (options ? chain[action](options) : chain[action]()).run() }
  const openFormula = () => {
    if (summaryModeRef.current) return
    const note = editor && activeTableNote(editor.view)
    if (note && !note.editor.isDestroyed) { note.requestFormula(); return }
    noteFormulaTargetRef.current = null
    setFormulaInsertError('')
    rememberEditorSelection()
    formulaPastedUntrustedRef.current = false
    setEditingFormulaPosition(null)
    setFormulaType('inline')
    setFormulaInputMode('visual')
    setFormula('')
    setFormulaOpen(true)
  }
  const closeFormula = () => { noteFormulaTargetRef.current = null; pendingInsertionSelectionRef.current = null; blurMathField(); setFormulaOpen(false) }
  const openFormulaLibrary = () => { if (summaryModeRef.current) return; noteFormulaTargetRef.current = activeTableNote(editor.view)?.insertionTarget() || null; rememberEditorSelection(); setLibraryOpen(true) }
  const closeFormulaLibrary = () => { noteFormulaTargetRef.current = null; pendingInsertionSelectionRef.current = null; setLibraryOpen(false) }
  const jumpToHeading = index => {
    if (isCompact) setActiveTab('write')
    else if (mode === 'preview' || mode === 'source') setMode('write')
    else if (mode === 'source-split') setMode('split')
    setPendingHeading(index)
  }
  const currentView = isCompact ? activeTab : mode
  const syncNotice = syncAttentionMessage(syncStatus)
  const toggleFocusMode = () => setFocusMode(value => !value)
  useEffect(() => {
    if (pendingHeading === null || currentView === 'preview' || currentView === 'source' || currentView === 'source-split') return
    const frame = requestAnimationFrame(() => {
      let headingIndex = 0
      editor?.state.doc.forEach((node, position) => {
        if (node.type.name !== 'heading') return
        if (headingIndex === pendingHeading) editor.commands.setTextSelection(position + 1)
        headingIndex += 1
      })
      editor?.commands.focus(undefined, { scrollIntoView: false })
      editor?.view.dom.querySelectorAll('h1, h2, h3')[pendingHeading]?.scrollIntoView({ behavior: 'smooth', block: 'center' })
      setPendingHeading(null)
    })
    return () => cancelAnimationFrame(frame)
  }, [pendingHeading, currentView, editor])
  useEffect(() => {
    if (pendingBlock === null || currentView === 'preview' || currentView === 'source' || currentView === 'source-split' || !editor) return
    const frame = requestAnimationFrame(() => {
      let index = 0
      editor.state.doc.forEach((node, position) => {
        if (index++ !== pendingBlock) return
        if (node.isAtom) editor.commands.setNodeSelection(position)
        else {
          const selection = Selection.near(editor.state.doc.resolve(position + 1))
          editor.commands.setTextSelection({ from: selection.from, to: selection.to })
        }
        editor.commands.focus(undefined, { scrollIntoView: false })
        const dom = editor.view.nodeDOM(position)
        const element = dom?.nodeType === 1 ? dom : dom?.parentElement
        element?.scrollIntoView({ behavior: 'smooth', block: 'center' })
      })
      setPendingBlock(null)
    })
    return () => cancelAnimationFrame(frame)
  }, [pendingBlock, currentView, editor])
  const requestImage = () => {
    imageInsertPositionRef.current = editor?.state.selection.to ?? null
    uploadInputRef.current?.click()
  }
  const captureWorkspace = () => {
    saveCurrentTaskSnapshot()
    return { ...latestWorkspaceRef.current, projects: workspaceRef.current.projects, activeProjectId: workspaceRef.current.activeProjectId, version: 1, savedAt: new Date().toISOString() }
  }
  const snapshotWorkspace = async () => {
    if (!await persistWorkspaceRef.current?.(true)) throw new Error('Không lưu được workspace; thao tác đã dừng để bảo vệ dữ liệu.')
    if (window.desktopAPI?.backupWorkspace) await window.desktopAPI.backupWorkspace()
    else await exportWorkspace(captureWorkspace())
  }
  const activateWorkspace = (next, keepSummary = false) => {
    const showSummary = keepSummary && summaryModeRef.current
    summaryModeRef.current = showSummary
    setSummaryMode(showSummary)
    writeWorkspace(next)
    const project = next.projects.find(item => item.id === next.activeProjectId) || next.projects[0]
    const task = showSummary ? compileProject(project) : project.tasks.find(item => item.id === project.activeTaskId) || project.tasks[0]
    const sameTask = editorTaskIdRef.current === task.id
    loadTaskIntoEditor(task)
    // Also refresh when the active id stays the same (rename or restored settings),
    // but leave the live editor alone when its document is unchanged.
    if (editor && !editor.isDestroyed) {
      const current = editor.getJSON()
      if (!sameTask) {
        loadEditorDocument(editor, task.document)
        editorTaskIdRef.current = task.id
      } else if (JSON.stringify(current) !== JSON.stringify(normalizeDocumentContent(task.document))) {
        const { from, to } = editor.state.selection
        editor.chain().setMeta('compilationLoad', true).setMeta('addToHistory', false).setContent(task.document, { emitUpdate: false }).run()
        const size = editor.state.doc.content.size
        editor.commands.setTextSelection({ from: Math.min(from, size), to: Math.min(to, size) })
      }
    }
  }
  const captureForSync = () => {
    const latest = latestWorkspaceRef.current, current = workspaceRef.current
    const next = !summaryModeRef.current ? updateWorkspaceTask(current, latest.activeProjectId, latest.activeTaskId, {
      title: latest.title, document: editor && editorTaskIdRef.current === latest.activeTaskId ? editor.getJSON() : latest.document,
      sourceDraft: latest.sourceDraft, sourceEdited: latest.sourceEdited, sourceDraftBackup: latest.sourceDraftBackup,
      activeDocumentTemplateId: latest.activeDocumentTemplateId, settings: latest.settings, assets: latest.assets, sourceTrusted: latest.sourceTrusted,
    }) : current
    return { ...latest, projects: next.projects, activeProjectId: next.activeProjectId, version: 1 }
  }
  sharedPdfCaptureRef.current = captureForSync
  publishPdfRef.current = async (blob, input) => {
    if (!window.desktopAPI?.publishSyncPdf || !sameCompileInput(input, latestCompileCaptureRef.current())) return
    try {
      const bytes = new Uint8Array(await blob.arrayBuffer())
      if (!sameCompileInput(input, latestCompileCaptureRef.current())) return
      const published = await window.desktopAPI.publishSyncPdf(captureForSync(), input, bytes)
      const result = pdfSchedulerRef.current?.result
      if (result?.blob === blob) result.sha256 = published.sha256
      void syncActionRef.current?.('auto')
    } catch (error) { setWorkspaceNotice(`Bản PDF đã biên dịch; chưa đưa vào đồng bộ: ${error.message}`) }
  }
  syncCanApplyRef.current = !formulaOpen && !mathScanOpen && !libraryOpen && !tableLibraryOpen && !documentTemplatesOpen && !workspaceDialogType && !referencesDialog
  syncActionRef.current = async (action, value) => {
    if (action === 'auto' && !syncCanApplyRef.current) return
    if (syncBusyRef.current) {
      if (action === 'auto') return
      await syncBusyRef.current
      return syncActionRef.current?.(action, value)
    }
    if (!window.desktopAPI?.exchangeSync) return
    let finishSync
    syncBusyRef.current = new Promise(resolve => { finishSync = resolve })
    try {
      let status = await window.desktopAPI.syncStatus()
      setSyncStatus(status)
      if (action === 'auto' && status.mode === 'off' && !status.projectSync?.length && !status.pendingJoin) return
      if (action === 'keep-awake') { setSyncStatus(await window.desktopAPI.setSyncKeepAwake(value)); return }
      if (!await persistWorkspaceRef.current?.(action !== 'auto')) throw new Error('Chưa lưu được dữ liệu; lượt đồng bộ đã dừng để bảo vệ bản thảo.')
      const submitted = captureForSync()
      if (action === 'project-invite') return await window.desktopAPI.projectSyncInvitation(value)
      if (action === 'project-enable') { setSyncStatus(await window.desktopAPI.enableProjectSync(value.id, submitted, value.url)); return }
      if (action === 'project-join') { setSyncStatus(await window.desktopAPI.joinProjectSync(value, submitted)); return }
      if (action === 'project-disconnect') { setSyncStatus(await window.desktopAPI.disconnectProjectSync(value, submitted)); return }
      if (action === 'project-cancel-join') { setSyncStatus(await window.desktopAPI.cancelProjectJoin()); return }
      if (action === 'project-approve') { setSyncStatus(await window.desktopAPI.approveProjectPeer(value.id, value.device, value.allowed)); return }
      if (action === 'project-revoke') { setSyncStatus(await window.desktopAPI.revokeProjectPeer(value.id, value.device)); return }
      if (action === 'project-keep-awake') { setSyncStatus(await window.desktopAPI.keepProjectAwake(value.id, value.enabled)); return }
      if (action === 'project-resolve') await window.desktopAPI.resolveProjectSync(value.projectId, value.id, value.choice, value.currentRev)
      if (action === 'invite') return await window.desktopAPI.syncInvitation(value)
      if (action === 'host' || action === 'join' || action === 'off') {
        status = await window.desktopAPI.configureSync(action === 'host' ? 'host' : action === 'join' ? 'client' : 'off', submitted, value)
        setSyncStatus(status)
        if (action === 'off') return
      }
      if (action === 'revoke') { setSyncStatus(await window.desktopAPI.revokeSyncPeer(value)); return }
      if (action === 'resolve') await window.desktopAPI.resolveSync(value.id, value.choice, value.currentRev)
      const result = await window.desktopAPI.exchangeSync(submitted)
      if (!result.workspace) { setSyncStatus(result.status); return result.status }
      // Citation/formula dialogs may have captured positions in the current document.
      // Keep the received revision pending until those dialogs close.
      if (!syncCanApplyRef.current) { setSyncStatus(result.status); return }
      const live = captureForSync()
      const rebased = rebaseSyncWorkspace(submitted, live, result.workspace)
      const changed = !sameRecord(workspaceRecords(live), workspaceRecords(rebased.workspace))
      // Save the remote merge before acknowledging. A crash cannot acknowledge unseen data.
      // Native persistence is queued with autosave; the live editor is captured again on the next tick.
      if (changed) await window.desktopAPI.backupWorkspace()
      const latest = captureForSync()
      const final = rebaseSyncWorkspace(live, latest, rebased.workspace)
      const accepted = { ...final.workspace, savedAt: new Date().toISOString() }
      const apply = !sameRecord(workspaceRecords(latest), workspaceRecords(accepted))
      if (apply) {
        // Applying state is synchronous here; autosave will capture typing during the native write.
        setDocumentTemplates(accepted.documentTemplates || [])
        setCustomTemplates(accepted.customTemplates || [])
        activateWorkspace(accepted, true)
      }
      if (apply && !(await window.desktopAPI.saveWorkspace(accepted))?.saved) throw new Error('Không lưu được dữ liệu vừa đồng bộ.')
      const completedStatus = await window.desktopAPI.acknowledgeSync(result.receipt)
      setSyncStatus(completedStatus)
      setSharedPdfRevision(value => value + 1)
      if (rebased.recovered + final.recovered) setWorkspaceNotice('Đã giữ bản sửa trong lúc đồng bộ thành bản sao. Kiểm tra các tab có tên “bản sửa trong lúc đồng bộ”.')
      else setWorkspaceNotice(current => /^Có \d+ xung đột\./.test(current) ? '' : current)
      return completedStatus
    } catch (error) {
      setSyncStatus(current => ({ ...current, error: error.message }))
      if (action !== 'auto') throw error
    } finally { syncBusyRef.current = null; finishSync() }
  }
  useEffect(() => {
    if (!window.desktopAPI?.syncStatus) return
    void window.desktopAPI.syncStatus().then(setSyncStatus).catch(error => setSyncStatus({ mode: 'off', error: error.message }))
    const tick = () => { void syncActionRef.current?.('auto') }
    const unsubscribeTick = window.desktopAPI.onSyncTick?.(tick)
    const timer = unsubscribeTick ? null : window.setInterval(tick, 5000)
    window.addEventListener('online', tick)
    return () => { unsubscribeTick?.(); window.clearInterval(timer); window.removeEventListener('online', tick) }
  }, [])
  const workspaceAction = async (action, projectId, taskId, name) => {
    if (action.startsWith('delete-')) await snapshotWorkspace()
    saveCurrentTaskSnapshot()
    activateWorkspace(editWorkspace(workspaceRef.current, action, projectId, taskId, name), true)
  }
  const appendIncoming = async incoming => {
    saveCurrentTaskSnapshot()
    const templateIdMap = new Map()
    const additions = (incoming.documentTemplates || []).map(template => { const id = createTemplateId('layout-'); templateIdMap.set(template.id, id); return { ...template, id, untrusted: true } })
    const imported = { ...incoming, projects: incoming.projects.map(project => ({ ...project, tasks: project.tasks.map(task => ({ ...task, activeDocumentTemplateId: templateIdMap.get(task.activeDocumentTemplateId) || (builtInDocumentTemplates.some(item => item.id === task.activeDocumentTemplateId) ? task.activeDocumentTemplateId : '') })) })) }
    setDocumentTemplates(current => [...current, ...additions])
    setCustomTemplates(current => [...current, ...(incoming.customTemplates || []).map(template => ({ ...template, id: createTemplateId('custom-'), untrusted: true }))])
    activateWorkspace(mergeWorkspace(workspaceRef.current, imported))
  }
  // Like opening a file in Word or Google Docs: an imported file lands next to
  // the open document instead of creating yet another folder per import.
  const addImportedDocument = task => {
    saveCurrentTaskSnapshot()
    const current = workspaceRef.current
    const projectId = current.projects.some(item => item.id === current.activeProjectId) ? current.activeProjectId : current.projects[0].id
    activateWorkspace({
      ...current,
      activeProjectId: projectId,
      projects: current.projects.map(item => item.id === projectId ? { ...item, tasks: [...item.tasks, task], activeTaskId: task.id } : item),
    })
  }
  const importLatex = async file => {
    const value = await importLatexProject(file)
    const task = { ...createTask(value.title), sourceDraft: value.latex, sourceEdited: true, sourceTrusted: false, assets: value.assets }
    addImportedDocument(task)
    return `Đã nhập ${value.title} và ${value.assets.length} tài nguyên. Xác nhận tin cậy để biên dịch.`
  }
  const importWord = async file => {
    const value = await readWord(file)
    addImportedDocument({ ...createTask(file.name.replace(/\.docx$/i, ''), value.document), sourceTrusted: false })
    return `Đã nhập bản thảo Word. ${value.warnings.join(' ')}`
  }
  const updateAssets = async (action, value) => {
    if (action === 'remove') { setAssets(current => current.filter(asset => asset.filename !== value)); return }
    if (!value.length) return
    const budgetIncoming = settings.bibliography.trim()
      ? value.filter(file => file.name.toLowerCase() !== 'references.bib')
      : value
    validateAssetFileBatch(budgetIncoming, compileAssets)
    const incoming = []
    for (const file of value) incoming.push({ filename: file.name, data: bytesToBase64(new Uint8Array(await file.arrayBuffer())) })
    setAssets(validateAssets([...assetsRef.current, ...incoming]))
    setSourceTrusted(false)
    return `Đã thêm ${incoming.length} tệp. Xác nhận tin cậy trước khi biên dịch tài nguyên mới.`
  }
  const editorPane = <EditorPane
    readOnly={summaryMode}
    editor={editor}
    documentId={activeTask.id}
    title={title}
    settings={settings}
    onEditAbstract={() => { setManagerContext({ tab: 'settings' }); setManagerOpen(true) }}
    onPageCountChange={setEditorPageCount}
    focusMode={focusMode}
    onFormat={format}
    uploadInputRef={uploadInputRef}
    imageError={imageError}
    onImageChange={insertImageFile}
    onRequestImage={requestImage}
    onOpenFormula={openFormula}
    onOpenReferences={tab => openReferencesDialog(tab || 'cite')}
    onOpenTableLibrary={() => { if (!summaryModeRef.current) setTableLibraryOpen(true) }}
    apiRef={editorApiRef}
    statusSlot={statusSlot}
    toolbarSlot={toolbarSlot}
    sourceEdited={sourceEdited}
    sourceSyncStatus={sourceSyncStatus}
    onResetSource={resetSource}
    sourceDraftBackupAvailable={sourceDraftBackupAvailable}
    onRestoreSourceDraft={restoreSourceDraft}
  />
  // Second-screen PDF window (desktop): follow every new PDF while it is open.
  useEffect(() => {
    const pdfWindow = window.desktopAPI?.pdfWindow
    if (!pdfWindow) return undefined
    return pdfWindow.onClosed(() => setPdfWindowOpen(false))
  }, [])
  useEffect(() => {
    const pdfWindow = window.desktopAPI?.pdfWindow
    if (!pdfWindowOpen || !pdfWindow || !pdfUrl) return undefined
    let cancelled = false
    void fetch(pdfUrl).then(response => response.arrayBuffer()).then(bytes => { if (!cancelled) return pdfWindow.show(bytes, title) }).catch(error => { if (!cancelled) { setPdfWindowOpen(false); setWorkspaceNotice(error.message || 'Không mở được cửa sổ PDF.') } })
    return () => { cancelled = true }
  // The title follows the next PDF; re-sending on every keystroke of the title would reload the window.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pdfWindowOpen, pdfUrl])
  const togglePdfWindow = () => {
    const pdfWindow = window.desktopAPI?.pdfWindow
    if (!pdfWindow) { if (pdfUrl) window.open(pdfUrl, '_blank', 'noopener'); else setWorkspaceNotice('Chưa có PDF. Bấm Cập nhật PDF trước.'); return }
    if (pdfWindowOpen) { setPdfWindowOpen(false); void pdfWindow.close().catch(() => {}); return }
    if (!pdfUrl) { setWorkspaceNotice('Chưa có PDF. Bấm Cập nhật PDF trước.'); return }
    setPdfWindowOpen(true)
  }
  const updatePdf = () => { void pdfSchedulerRef.current?.request(captureCompileInput(), { fresh: true }).catch(() => {}) }
  const previewPane = <PdfPreviewPane
    pdfShared={pdfShared}
    apiRef={pdfApiRef}
    compileState={compileState}
    pdfStale={pdfStale}
    pdfMode={pdfMode}
    onPdfModeChange={setPdfMode}
    compileBlocked={!sourceTrusted || Boolean(compileAssetError)}
    onUpdate={updatePdf}
    compileError={compileError}
    pdfUrl={pdfUrl}
    images={serialization.images}
    imageFocusKey={`${activeTask.id}:${imageFocusVersion}:${imageSummary.count}`}
    imageSyncWarning={imageSourceWarning}
    compileLog={compileLog}
  />
  const sourcePane = <LatexSourcePane
    onSourceReady={setSpellingSourceView}
    readOnly={summaryMode}
    effectiveLatex={effectiveLatex}
    sourceEdited={sourceEdited}
    onChange={updateSource}
    onReset={resetSource}
    identity={activeTask.id}
    errorLine={compileErrorLine}
    sourceSyncStatus={sourceSyncStatus}
  />
  const changeView = view => {
    if (isCompact) { setActiveTab(view === 'split' ? 'write' : view === 'source-split' ? 'source' : view); return }
    setMode(view)
    if (layoutMemory && !summaryMode) {
      const map = readLayoutMap()
      map[activeTask.id] = view
      const keys = Object.keys(map)
      for (const key of keys.slice(0, Math.max(0, keys.length - 500))) delete map[key]
      store.writeText('latex-layout-map', JSON.stringify(map))
    }
  }
  const modalOpen = Boolean(formulaOpen || mathScanOpen || libraryOpen || tableLibraryOpen || documentTemplatesOpen || workspaceDialogType || managerOpen || referencesDialog)
  const createItem = (type, templateId = '') => { setWorkspaceItemName(''); setWorkspaceFrame({ templateId, documentTitle: '', settings: sanitizeSettings({ abstractEnabled: true }) }); setWorkspaceDialogType(type) }
  const openManager = (context = null) => { setManagerContext(context); setManagerOpen(true) }
  const createTaskIn = projectId => {
    const project = workspaceRef.current.projects.find(item => item.id === projectId)
    if (project && (projectId !== workspaceRef.current.activeProjectId || summaryModeRef.current)) switchToTask(project.id, project.activeTaskId)
    createItem('task')
  }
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
  const exportWordFile = async () => { await writeWord(editor?.getJSON() || docData, title, settings, activeDocumentTemplate?.source); return 'Đã xuất Word. Trích dẫn và danh mục tài liệu theo kiểu đã chọn; tham chiếu chéo được giữ dưới dạng tên nhãn — hãy rà soát bố cục trong Word.' }
  const importTexFile = async file => {
    if (file.size > MAX_LATEX_SOURCE_BYTES) throw new Error('Source LaTeX vượt quá giới hạn 800 KB.')
    const value = (await file.text()).replace(/^\uFEFF/u, '')
    if (!value.trim()) throw new Error('Tệp LaTeX đang trống.')
    if (new TextEncoder().encode(value).length > MAX_LATEX_SOURCE_BYTES) throw new Error('Source LaTeX vượt quá giới hạn 800 KB.')
    addImportedDocument({ ...createTask(file.name.replace(/\.tex$/i, '') || 'Source nhập'), sourceDraft: value, sourceEdited: true, sourceTrusted: false })
    return `Đã mở ${file.name} thành tài liệu mới.`
  }
  const exportLatexFile = async () => { await exportLatexProject(effectiveLatex, serialization.images, compileAssets, title); return 'Đã tải gói LaTeX kèm ảnh (.zip).' }
  const importMenuItems = [
    { label: 'Nhập tệp Word (.docx)…', Icon: FileUp, run: () => pickFile('.docx', importWord) },
    { label: 'Nhập dự án LaTeX (.zip)…', Icon: FileUp, run: () => pickFile('.zip', importLatex) },
    { label: 'Mở tệp LaTeX (.tex)…', Icon: FileUp, run: () => pickFile('.tex,text/plain', importTexFile) },
    { label: 'Mở gói sao lưu (.vls)…', Icon: Upload, run: () => pickFile('.vls,.zip', importBackupFile) },
  ]
  const newMenu = [
    { label: 'Tài liệu mới', Icon: FilePlus2, hint: activeProject.name, run: () => createTaskIn(activeProject.id) },
    { label: 'Thư mục mới', Icon: FolderPlus, run: () => createItem('project') },
    'separator',
    ...importMenuItems,
  ]
  const otherFolders = workspace.projects.filter(item => item.id !== activeProject.id)
  const fileMenu = [
    { label: 'Mới', Icon: FilePlus2, items: newMenu },
    { label: 'Mở thư mục', Icon: Folder, items: workspace.projects.map(project => ({ label: project.name, Icon: Folder, current: project.id === activeProject.id, run: () => switchToTask(project.id, project.activeTaskId) })) },
    'separator',
    { label: 'Đổi tên', Icon: Pencil, disabled: summaryMode, run: () => { const input = document.getElementById('document-title-input'); input?.focus(); input?.select() } },
    { label: 'Tạo bản sao', Icon: Copy, disabled: summaryMode, run: () => runFileAction(() => workspaceAction('duplicate-task', activeProject.id, activeTask.id)) },
    { label: 'Chuyển đến thư mục', Icon: FolderInput, disabled: summaryMode || !otherFolders.length, items: otherFolders.map(target => ({ label: target.name, Icon: Folder, run: () => runFileAction(() => workspaceAction('move-task', activeProject.id, activeTask.id, target.id)) })) },
    'separator',
    { label: 'Nhập', Icon: FileUp, items: importMenuItems },
    { label: 'Tải xuống', Icon: Download, items: [
      { label: 'PDF (.pdf)', Icon: FileDown, disabled: exporting || !((sourceTrusted && !compileAssetError) || (pdfCached && !pdfStale)), run: () => { void exportPdf() } },
      { label: 'Word (.docx)', Icon: FileDown, run: () => runFileAction(exportWordFile) },
      { label: 'LaTeX kèm ảnh (.zip)', Icon: FileDown, disabled: summaryMode && Boolean(compileAssetError), run: () => runFileAction(exportLatexFile) },
      { label: 'Gói sao lưu toàn bộ (.vls)', Icon: FileDown, run: () => runFileAction(exportBackupFile) },
    ] },
    'separator',
    { label: 'Lưu ngay', Icon: Save, hint: formatShortcut('Ctrl S'), run: () => { void persistWorkspaceRef.current?.(true) } },
    { label: 'Lịch sử phiên bản', Icon: History, run: () => openManager({ tab: 'backup' }) },
    { label: 'Thiết lập trang và tác giả…', Icon: Settings2, run: () => openManager({ tab: 'settings' }) },
    { label: 'Tệp tài nguyên…', Icon: FileUp, run: () => openManager({ tab: 'assets' }) },
    'separator',
    { label: 'Xóa tài liệu', Icon: Trash2, danger: true, disabled: summaryMode, confirm: `Xóa “${title || 'Chưa đặt tên'}”? Ứng dụng tự tạo bản sao lưu trước khi xóa.`, confirmLabel: 'Xóa tài liệu', run: () => runFileAction(() => workspaceAction('delete-task', activeProject.id, activeTask.id)) },
  ]
  const commandItems = [
    { id: 'insert-citation', label: formatShortcut('Chèn trích dẫn (Ctrl+Shift+C)'), Icon: BookOpen, run: () => openReferencesDialog('cite') },
    { id: 'references', label: 'Danh mục tài liệu tham khảo', Icon: BookOpen, run: () => openReferencesDialog('library') },
    { id: 'scan-citations', label: 'Quét trích dẫn chưa liên kết REF', Icon: BookOpen, run: () => openReferencesDialog('scan') },
    { id: 'new-task', label: 'Tạo tài liệu mới', Icon: FilePenLine, run: () => createItem('task') },
    { id: 'new-project', label: 'Tạo thư mục mới', Icon: FolderPlus, run: () => createItem('project') },
    ...workspace.projects.flatMap(project => project.tasks.map(task => ({
      id: `open-${project.id}-${task.id}`,
      label: `Mở ${task.title || 'Chưa đặt tên'} · ${project.name}`,
      Icon: FilePenLine,
      run: () => switchToTask(project.id, task.id),
    }))),
    { id: 'formula', label: 'Chèn công thức', Icon: Sigma, run: openFormula },
    { id: 'templates', label: 'Mẫu tài liệu', Icon: BookOpen, disabled: summaryMode, run: () => setDocumentTemplatesOpen(true) },
    { id: 'document-frame', label: 'Khung tài liệu: cấu trúc, trang và lề', Icon: BookOpen, run: () => { setFocusMode(false); setFrameOpen(true) } },
    { id: 'write', label: 'Soạn thảo', Icon: FilePenLine, run: () => changeView('write') },
    { id: 'source', label: 'Mã LaTeX', Icon: FileCode2, run: () => changeView('source') },
    { id: 'preview', label: 'Xem bản in PDF', Icon: Eye, run: () => changeView('preview') },
    { id: 'export', label: 'Xuất PDF', Icon: FileDown, disabled: exporting || !sourceTrusted || Boolean(compileAssetError), run: exportPdf },
    { id: 'scan-math', label: 'Quét công thức và gợi ý LaTeX', Icon: Sigma, disabled: summaryMode || !editor, run: () => editor && setMathScanOpen(true) },
    ...(window.desktopAPI?.enableProjectSync ? [{ id: 'project-sync', label: 'Đồng bộ thư mục giữa các thiết bị', Icon: Settings2, run: () => openManager({ tab: 'sync' }) }] : []),
    { id: 'manager', label: 'Cài đặt, sao lưu và tài liệu', Icon: Settings2, run: () => openManager() }, { id: 'home', label: 'Về màn hình chính', Icon: Folder, run: () => setHomeOpen(true) },
    { id: 'focus', label: focusMode ? 'Thoát chế độ tập trung' : 'Chế độ tập trung', Icon: PanelTopOpen, run: toggleFocusMode },
    { id: 'shortcuts', label: 'Phím tắt bàn phím (F1)', Icon: BookOpen, run: () => setShortcutsOpen(true) },
    { id: 'save', label: formatShortcut('Lưu ngay trên máy (Ctrl+S)'), Icon: FileDown, run: () => { void persistWorkspaceRef.current?.(true) } },
  ]
  const sourceShown = currentView === 'source' || currentView === 'source-split'
  const layout = currentView === 'preview' ? 'preview' : currentView === 'split' || currentView === 'source-split' ? 'split' : 'write'
  const changeLayout = next => changeView(next === 'preview' ? 'preview' : next === 'split' ? (sourceShown ? 'source-split' : 'split') : (sourceShown ? 'source' : 'write'))
  const changeKind = latex => changeView(layout === 'split' ? (latex ? 'source-split' : 'split') : (latex ? 'source' : 'write'))
  // Menu commands that act on the draft first bring the draft pane into view.
  const withEditorPane = action => {
    if (sourceShown || layout === 'preview') changeView(layout === 'split' ? 'split' : 'write')
    requestAnimationFrame(() => requestAnimationFrame(() => { if (editorApiRef.current) action(editorApiRef.current) }))
  }
  const openTool = tool => {
    if (aiBusy) return
    setFrameOpen(false)
    setToolDrawer(current => current === tool ? null : tool)
  }
  const toggleFrame = () => { if (aiBusy) return; setToolDrawer(null); setFrameOpen(value => !value) }
  const openSummary = () => { saveCurrentTaskSnapshot(); const project = workspaceRef.current.projects.find(item => item.id === activeProject.id); summaryModeRef.current = true; setSummaryMode(true); loadTaskIntoEditor(compileProject(project)) }
  // Text near the caret, used to find the same passage in the PDF (no SyncTeX needed).
  const caretSnippet = () => {
    if (sourceShown && spellingSourceView) {
      const state = spellingSourceView.state
      const line = state.doc.lineAt(state.selection.main.head)
      return line.text.replace(/\\[A-Za-z@]+\*?(\[[^\]]*\])?/g, ' ').replace(/[{}$%&~^_\\]/g, ' ')
    }
    if (!editor) return ''
    const { $from } = editor.state.selection
    const block = $from.parent.textContent
    if (block.trim().split(/\s+/).length >= 4) return block.slice(Math.max(0, $from.parentOffset - 160), $from.parentOffset + 160)
    const after = editor.state.doc.textBetween($from.pos, Math.min(editor.state.doc.content.size, $from.pos + 400), ' ', ' ')
    return `${block} ${after}`
  }
  const jumpToPdf = () => {
    const snippet = caretSnippet()
    const page = editorApiRef.current?.page ?? 0
    if (layout !== 'split') changeLayout('split')
    requestAnimationFrame(() => {
      const api = pdfApiRef.current
      if (!api) return
      void Promise.resolve(snippet.trim() && api.findText ? api.findText(snippet) : false).then(found => { if (!found && !sourceShown) api.goToPage(page + 1) })
    })
  }
  const jumpFromPdf = snippet => {
    if (!editor || !snippet) return
    if (sourceShown) changeKind(false)
    else if (layout === 'preview') changeLayout('split')
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const range = locateInDocument(editor.state.doc, snippet)
      if (range) editor.chain().focus().setTextSelection({ from: range.from, to: range.to }).scrollIntoView().run()
      else setWorkspaceNotice('Không tìm thấy đoạn này trong bản thảo (có thể nằm trong mẫu hoặc mã LaTeX riêng).')
    }))
  }
  const jumpToDraft = () => {
    const page = (pdfApiRef.current?.page ?? 1) - 1
    if (sourceShown) changeKind(false)
    requestAnimationFrame(() => requestAnimationFrame(() => editorApiRef.current?.goToPage(page)))
  }
  const draftOnly = summaryMode
  const mark = on => on ? '✓' : ''
  const editMenu = [
    { label: 'Hoàn tác', hint: formatShortcut('Ctrl Z'), disabled: draftOnly, run: () => editor?.chain().focus().undo().run() },
    { label: 'Làm lại', hint: formatShortcut('Ctrl Y'), disabled: draftOnly, run: () => editor?.chain().focus().redo().run() },
    'separator',
    { label: 'Tìm', hint: formatShortcut('Ctrl F'), disabled: draftOnly, run: () => withEditorPane(api => api.openFind()) },
    { label: 'Tìm và thay thế', hint: formatShortcut('Ctrl H'), disabled: draftOnly, run: () => withEditorPane(api => api.openFind(true)) },
    { label: 'Chọn tất cả', hint: formatShortcut('Ctrl A'), run: () => editor?.chain().focus().selectAll().run() },
  ]
  const viewMenu = [
    { label: 'Chỉ soạn', hint: mark(layout === 'write'), run: () => changeLayout('write') },
    { label: 'Chia đôi soạn | PDF', hint: mark(layout === 'split'), disabled: isCompact, run: () => changeLayout('split') },
    { label: 'Chỉ PDF', hint: mark(layout === 'preview'), run: () => changeLayout('preview') },
    { label: window.desktopAPI?.pdfWindow ? 'PDF ở cửa sổ riêng' : 'Mở PDF ở thẻ mới', hint: mark(pdfWindowOpen), run: togglePdfWindow },
    'separator',
    { label: sourceShown ? 'Chuyển sang bản thảo' : 'Chuyển sang mã LaTeX', disabled: layout === 'preview', run: () => changeKind(!sourceShown) },
    { label: 'Bảng thư mục và mục lục', hint: mark(navOpen), run: toggleNavigation },
    { label: 'Bản thảo: cuộn liên tục', hint: mark(editorApiRef.current?.navigation !== 'page'), run: () => withEditorPane(api => api.setNavigation('scroll')) },
    { label: 'Bản thảo: từng trang', hint: mark(editorApiRef.current?.navigation === 'page'), run: () => withEditorPane(api => api.setNavigation('page')) },
    'separator',
    { label: 'Chế độ tập trung', run: toggleFocusMode },
    { label: theme === 'dark' ? 'Nền sáng' : 'Nền tối', run: toggleTheme },
  ]
  const insertMenu = [
    { label: 'Công thức', hint: formatShortcut('Ctrl Shift M'), disabled: draftOnly, run: openFormula },
    { label: 'Bảng', disabled: draftOnly, items: [
      ...[[2, 2], [3, 3], [4, 4], [5, 3]].map(([rows, cols]) => ({ label: `${rows} hàng × ${cols} cột`, run: () => withEditorPane(api => api.insertTable(rows, cols)) })),
      'separator',
      { label: 'Từ thư viện bảng…', run: () => setTableLibraryOpen(true) },
    ] },
    { label: 'Hình ảnh…', disabled: draftOnly, run: requestImage },
    'separator',
    { label: 'Trích dẫn', hint: formatShortcut('Ctrl Shift C'), disabled: draftOnly, run: () => openReferencesDialog('cite') },
    { label: 'Nhãn, tham chiếu chéo, chú thích chân trang', disabled: draftOnly, run: () => openManager({ tab: 'academic' }) },
    { label: 'Liên kết', hint: formatShortcut('Ctrl Shift K'), disabled: draftOnly, run: () => withEditorPane(api => api.openLink()) },
    'separator',
    { label: 'Ngắt trang', hint: formatShortcut('Ctrl Enter'), disabled: draftOnly, run: () => editor?.chain().focus().setPageBreak().run() },
    { label: 'Đường kẻ ngang', disabled: draftOnly, run: () => editor?.chain().focus().setHorizontalRule().run() },
    { label: 'Ngày hôm nay', disabled: draftOnly, run: () => withEditorPane(api => api.insertDate()) },
  ]
  const formatMenu = [
    { label: 'Văn bản', disabled: draftOnly, items: [
      { label: 'In đậm', hint: formatShortcut('Ctrl B'), run: () => format('toggleBold') },
      { label: 'In nghiêng', hint: formatShortcut('Ctrl I'), run: () => format('toggleItalic') },
      { label: 'Gạch chân', hint: formatShortcut('Ctrl U'), run: () => format('toggleUnderline') },
      { label: 'Gạch ngang', hint: formatShortcut('Ctrl Shift S'), run: () => format('toggleStrike') },
      { label: 'Chỉ số trên', run: () => format('toggleSuperscript') },
      { label: 'Chỉ số dưới', run: () => format('toggleSubscript') },
      'separator',
      { label: 'Màu chữ', items: [...TEXT_COLORS.map(([value, name]) => ({ label: name, run: () => format('setColor', value) })), 'separator', { label: 'Màu tự động', run: () => format('unsetColor') }] },
      { label: 'Tô sáng', items: [...HIGHLIGHT_COLORS.map(([value, name]) => ({ label: name, run: () => format('setHighlight', { color: value }) })), 'separator', { label: 'Không tô sáng', run: () => format('unsetHighlight') }] },
    ] },
    { label: 'Kiểu đoạn', disabled: draftOnly, items: [
      { label: 'Đoạn văn', run: () => format('setParagraph') },
      ...[1, 2, 3].map(level => ({ label: `Tiêu đề ${level}`, run: () => format('setHeading', { level }) })),
      'separator',
      { label: 'Khối trích dẫn', run: () => format('toggleBlockquote') },
      { label: 'Khối mã', run: () => format('toggleCodeBlock') },
    ] },
    { label: 'Căn lề', disabled: draftOnly, items: [['left', 'Căn trái'], ['center', 'Căn giữa'], ['right', 'Căn phải'], ['justify', 'Căn đều hai bên']].map(([value, label]) => ({ label, run: () => format('setTextAlign', value) })) },
    'separator',
    { label: 'Sao chép định dạng', disabled: draftOnly, run: () => withEditorPane(api => api.formatPainter()) },
    { label: 'Xóa định dạng', hint: formatShortcut('Ctrl \\'), disabled: draftOnly, run: () => editor?.chain().focus().unsetAllMarks().unsetTextAlign().run() },
    'separator',
    { label: 'Mẫu tài liệu…', disabled: draftOnly, run: () => setDocumentTemplatesOpen(true) },
    { label: 'Khung tài liệu', hint: mark(frameOpen), run: toggleFrame },
    { label: 'Thiết lập trang và tác giả…', run: () => openManager({ tab: 'settings' }) },
  ]
  const aiAvailable = Boolean(window.desktopAPI?.ai)
  const toolsMenu = [
    { label: 'Tài liệu tham khảo', run: () => openReferencesDialog('library') },
    { label: 'Quét trích dẫn chưa liên kết', disabled: draftOnly, run: () => openReferencesDialog('scan') },
    { label: 'Chính tả', hint: mark(toolDrawer === 'spell'), run: () => openTool('spell') },
    ...(aiAvailable ? [{ label: 'Trợ lý AI', hint: mark(toolDrawer === 'ai'), run: () => openTool('ai') }] : []),
    'separator',
    { label: 'Quét công thức và gợi ý LaTeX', disabled: draftOnly || !editor, run: () => setMathScanOpen(true) },
    { label: 'Thư viện công thức', disabled: draftOnly, run: openFormulaLibrary },
    'separator',
    ...(window.desktopAPI?.enableProjectSync ? [{ label: 'Đồng bộ thư mục…', run: () => openManager({ tab: 'sync' }) }] : []),
    { label: 'Cài đặt…', run: () => openManager() },
  ]
  const helpMenu = [
    { label: 'Phím tắt', hint: 'F1', run: () => setShortcutsOpen(true) },
    { label: 'Phiên bản và cập nhật', run: () => openManager({ tab: 'system' }) },
  ]
  const menus = [
    { id: 'file', label: 'Tệp', items: fileMenu },
    { id: 'edit', label: 'Chỉnh sửa', items: editMenu },
    { id: 'view', label: 'Xem', items: viewMenu },
    { id: 'insert', label: 'Chèn', items: insertMenu },
    { id: 'format', label: 'Định dạng', items: formatMenu },
    { id: 'tools', label: 'Công cụ', items: toolsMenu },
    { id: 'help', label: 'Trợ giúp', items: helpMenu },
  ]
  const railTools = [
    { id: 'cite', label: 'Tài liệu tham khảo và trích dẫn', Icon: BookOpen, active: Boolean(referencesDialog), run: () => openReferencesDialog('library') },
    ...(aiAvailable ? [{ id: 'ai', label: 'Trợ lý AI', Icon: Sparkles, active: toolDrawer === 'ai', run: () => openTool('ai') }] : []),
    { id: 'spell', label: 'Chính tả', Icon: SpellCheck, active: toolDrawer === 'spell', run: () => openTool('spell') },
    { id: 'frame', label: 'Khung tài liệu: cấu trúc, trang và lề', Icon: ListTree, active: frameOpen, run: toggleFrame },
  ]
  const pdfStatusLabel = compileState === 'compiling' ? 'Đang tạo PDF…' : compileState === 'error' ? 'PDF có lỗi — xem chỗ lỗi' : compileState === 'blocked' ? 'PDF chờ xác nhận' : pdfStale ? 'PDF chưa cập nhật' : compileState === 'ready' ? 'PDF đã khớp bản thảo' : 'PDF chưa được tạo'
  const pdfStatusTone = compileState === 'error' ? 'error' : compileState === 'ready' && !pdfStale ? 'ready' : compileState === 'compiling' ? 'busy' : 'waiting'
  const onPdfStatus = () => {
    if (compileState === 'error') { if (layout === 'preview') changeLayout('split'); changeKind(true); return }
    if (layout === 'write') { changeLayout('split'); return }
    updatePdf()
  }
  const homeNewMenu = newMenu.map(item => item === 'separator' || !item.run ? item : { ...item, run: () => { setHomeOpen(false); item.run() } })
  const pdfPane = cloneElement(previewPane, { onPdfPick: jumpFromPdf })
  const leftPane = sourceShown ? sourcePane : editorPane
  const kindSwitch = !isCompact && layout !== 'preview' && <div className="pane-kind" role="group" aria-label="Kiểu soạn">
    <button type="button" aria-pressed={!sourceShown} onClick={() => changeKind(false)}>Bản thảo</button>
    <button type="button" aria-pressed={sourceShown} onClick={() => changeKind(true)}>Mã LaTeX</button>
  </div>
  return (
    <div className={`studio-app mono-root${focusMode ? ' mono-focus' : ''}${!navOpen ? ' mono-nav-collapsed' : ''}${homeOpen ? ' is-home' : ''}`}>
      {homeOpen && <HomeScreen
        theme={theme} onToggleTheme={toggleTheme}
        projects={workspace.projects} activeProjectId={activeProject.id} activeTaskId={summaryMode ? '' : activeTask.id}
        templates={[...builtInDocumentTemplates, ...documentTemplates]} newMenu={homeNewMenu}
        onOpen={(projectId, taskId) => { switchToTask(projectId, taskId); setHomeOpen(false) }}
        onNewFromTemplate={templateId => { setHomeOpen(false); createItem('task', templateId) }}
        onNewFolder={() => { setHomeOpen(false); createItem('project') }}
        onNewIn={projectId => { setHomeOpen(false); createTaskIn(projectId) }}
        onAction={(action, projectId, taskId, name) => runFileAction(() => workspaceAction(action, projectId, taskId, name))}
        onOpenSettings={() => openManager()}
        onOpenSync={window.desktopAPI?.enableProjectSync ? () => openManager({ tab: 'sync' }) : undefined}
        onClose={() => setHomeOpen(false)}
      />}
      <div className="mono-shell" hidden={homeOpen} inert={homeOpen || modalOpen}>
      {!focusMode ? <DocumentHeader
        readOnly={summaryMode}
        title={title} projectName={activeProject.name} menus={menus} savedAt={lastSavedAt}
        onTitleChange={event => { if (!summaryMode) setTitle(event.target.value) }} saved={saved}
        exporting={exporting} canExport={(sourceTrusted && !compileAssetError) || (pdfCached && !pdfStale)} onExport={exportPdf}
        layout={layout} onLayoutChange={changeLayout} isCompact={isCompact}
        onHome={() => { saveCurrentTaskSnapshot(); setHomeOpen(true) }} onToggleNav={toggleNavigation} navOpen={navOpen}
        onCommand={() => setCommandOpen(true)}
        theme={theme} onToggleTheme={toggleTheme}
        onOpenSync={window.desktopAPI?.enableProjectSync ? () => openManager({ tab: 'sync' }) : undefined}
      /> : <div className="studio-focus-strip">
        <button type="button" className="studio-focus-exit" onClick={toggleFocusMode} title="Mở lại thanh trên và thanh trạng thái" aria-label="Mở lại giao diện"><PanelTopOpen size={14} /><span>Mở lại giao diện</span></button>
        <strong className="studio-focus-title" title={title}>{title}</strong>
        <span className="studio-save studio-focus-save" role="status" data-saving={!saved}>{saved ? 'Đã lưu' : 'Đang lưu…'}</span>
        <ThemeToggle className="studio-focus-theme" theme={theme} onToggle={toggleTheme} />
      </div>}

      {!focusMode && <div className="doc-toolbar-slot" ref={setToolbarSlot} />}
      {!sourceTrusted && <div className="studio-trust-banner" role="status"><span>Tài liệu, source hoặc tài nguyên nhập từ ngoài chưa được xác nhận để biên dịch trên máy này. XeLaTeX cục bộ có thể đọc tệp trên máy; chỉ tiếp tục khi bạn tin cậy tài liệu.</span><button type="button" onClick={() => { setSourceTrusted(true); void pdfSchedulerRef.current?.request(captureCompileInput({ trusted: true }), { fresh: true }).catch(() => {}) }}>Tin cậy và biên dịch</button></div>}
      {workspaceNotice && <div className="studio-trust-banner" role="status"><span>{workspaceNotice}</span><button type="button" onClick={() => setWorkspaceNotice('')}>Đã hiểu</button></div>}
      {syncNotice && <div className="studio-trust-banner" role="status"><span>{syncNotice}</span><button type="button" onClick={() => openManager({ tab: 'sync' })}>Mở Đồng bộ</button></div>}
      {['available', 'ready'].includes(updates.status?.status) && <div className="studio-trust-banner" role="status"><span>{updateSummary(updates.status)}</span><button type="button" onClick={() => openManager({ tab: 'system' })}>Xem bản cập nhật</button></div>}

      <div className="flex min-h-0 flex-1 overflow-hidden workbench-row">
        {!focusMode && !homeOpen && <StudioNavigation
          summary={summaryMode}
          projects={workspace.projects} activeProject={activeProject} activeTaskId={activeTask.id} currentTitle={title}
          outline={outline} open={navOpen} onToggle={toggleNavigation} onClose={closeNavigation} isCompact={isCompact}
          onSelect={switchToTask} onCreateProject={() => createItem('project')} onCreateTaskIn={createTaskIn}
          onAction={(action, projectId, taskId, name) => runFileAction(() => workspaceAction(action, projectId, taskId, name))}
          newMenu={newMenu} onJump={jumpToHeading} onSummary={openSummary} blocked={modalOpen}
        />}
        <main className="studio-workspace">
            {summaryMode && <ProjectTabs key={activeProject.id} project={activeProject} activeId={activeTask.id} currentTitle={title} summary={summaryMode}
              onSelect={switchToTask} onCreate={() => createItem('task')} onAction={workspaceAction} onSummary={openSummary} />}
            {summaryMode && compilation.errors.length > 0 && <div className="studio-trust-banner" role="alert">{compilation.errors.join(' ')}</div>}
            <div className="mono-workspace-content min-h-0 flex-1 overflow-hidden">
              {!isCompact && layout === 'split'
                ? <Group
                    className="flex h-full min-h-0 w-full"
                    orientation="horizontal"
                    defaultLayout={defaultLayout}
                    onLayoutChanged={(next, meta) => {
                      onLayoutChanged(next, meta)
                    }}
                  >
                    <Panel id="editor" defaultSize="50%" minSize="28%" className="flex min-h-0 min-w-0 flex-col">
                      {kindSwitch}
                      {leftPane}
                    </Panel>
                    <Separator className="studio-separator split-divider" aria-label="Kéo để thay đổi độ rộng hai khung">
                      <span className="split-jumps" onPointerDown={event => event.stopPropagation()}>
                        <button type="button" onClick={jumpToPdf} title="Xem đoạn đang soạn trong PDF" aria-label="Xem đoạn đang soạn trong PDF"><ArrowRight size={13} /></button>
                        <button type="button" onClick={jumpToDraft} title="Đưa bản thảo tới trang đang xem trong PDF" aria-label="Đưa bản thảo tới trang đang xem trong PDF"><ArrowLeft size={13} /></button>
                      </span>
                    </Separator>
                    <Panel id="preview" defaultSize="50%" minSize="28%" className="flex min-h-0 min-w-0">{pdfPane}</Panel>
                  </Group>
                : layout === 'preview' ? pdfPane : <div className="flex h-full min-h-0 w-full flex-col">{kindSwitch}{leftPane}</div>}
            </div>
            <SpellcheckTools key={activeTask.id} editor={editor} sourceView={spellingSourceView} source={effectiveLatex} sourceMode={sourceShown} title={title} onTitle={setTitle} settings={settings} onSettings={setSettings} readOnly={summaryMode} drawerOpen={toolDrawer === 'spell'} onCloseDrawer={() => setToolDrawer(null)} />
            <AiTools editor={editor} sourceView={spellingSourceView} sourceMode={sourceShown} compileError={compileError} source={effectiveLatex} onSettings={setSettings} readOnly={summaryMode} onOpenSettings={() => openManager({ tab: 'ai' })} open={toolDrawer === 'ai'} onOpenChange={value => setToolDrawer(value ? 'ai' : null)} onBusyChange={setAiBusy} />
        </main>
        {!focusMode && frameOpen && <DocumentFrame
          editor={editor} document={docData} title={title} settings={settings} onSettings={setSettings}
          templateName={activeDocumentTemplate?.name} sourceEdited={sourceEdited} readOnly={summaryMode}
          onClose={() => setFrameOpen(false)}
          onJump={index => { changeKind(false); setPendingBlock(index) }}
          onSource={() => { setFrameOpen(false); changeKind(true) }}
          onOpenManager={tab => { setFrameOpen(false); openManager({ tab }) }}
          onTemplates={() => { setFrameOpen(false); if (!summaryMode) setDocumentTemplatesOpen(true) }}
        />}
        {!focusMode && !isCompact && <nav className="tool-rail" aria-label="Công cụ">
          {railTools.map(({ id, label, Icon, active, run }) => <button type="button" key={id} onClick={run} disabled={aiBusy && id !== 'cite'} aria-pressed={active} aria-label={label} title={aiBusy && id !== 'cite' ? 'Đang chờ Gemini trả lời' : label}><Icon size={17} /></button>)}
        </nav>}
      </div>

      {!focusMode && <footer className="studio-statusbar" role="status">
        <span className="status-editor" ref={setStatusSlot} />
        <span><b>{wordCount.toLocaleString('vi-VN')}</b> từ · <b>{formulaCount}</b> công thức · <b>{imageSummary.count}</b> ảnh</span>
        <button type="button" className="status-pdf" data-tone={pdfStatusTone} onClick={onPdfStatus} title={compileState === 'error' ? 'Mở mã LaTeX tại dòng lỗi' : layout === 'write' ? 'Mở PDF bên cạnh' : 'Cập nhật PDF ngay'}><span className="status-dot" aria-hidden="true" />{pdfStatusLabel}</button>
        <span className="status-right">{window.desktopAPI?.exchangeSync && <button type="button" className="studio-lan-status" aria-label="Mở trạng thái đồng bộ" onClick={() => openManager({ tab: 'sync' })}>{lanSyncLabel(syncStatus)}</button>}</span>
      </footer>}
      </div>
      {commandOpen && <CommandPalette commands={commandItems} onClose={() => setCommandOpen(false)} />}
      {shortcutsOpen && <KeyboardShortcutsDialog onClose={() => setShortcutsOpen(false)} />}

      <FormulaDialog
        editing={editingFormulaPosition !== null || Boolean(noteFormulaTargetRef.current?.editing)}
        inlineOnly={Boolean(noteFormulaTargetRef.current)}
        open={formulaOpen}
        onClose={closeFormula}
        formula={formula}
        onFormulaChange={value => { setFormula(value); setFormulaInsertError('') }}
        insertError={formulaInsertError}
        formulaType={formulaType}
        onFormulaTypeChange={setFormulaType}
        inputMode={formulaInputMode}
        onInputModeChange={mode => {
          if (mode !== 'visual') blurMathField()
          if (mode === 'recognize') formulaPastedUntrustedRef.current = false
          setFormulaInputMode(mode)
        }}
        mathFieldRef={mathFieldRef}
        onUntrustedPaste={() => { formulaPastedUntrustedRef.current = true }}
        mathliveReady={mathliveReady}
        mathKeyboard={mathKeyboard}
        onHideKeyboard={() => window.mathVirtualKeyboard?.hide()}
        katexRenderer={katexRenderer}
        onInsert={insertFormula}
        normalizeFormula={normalizedFormula}
      />
      {tableLibraryOpen && editor && <TableLibrary editor={editor} onClose={() => setTableLibraryOpen(false)} />}
      {mathScanOpen && editor && <MathSuggestionDialog editor={editor} katexRenderer={katexRenderer} onClose={() => setMathScanOpen(false)} />}
      <FormulaLibraryDialog
        open={libraryOpen}
        onClose={closeFormulaLibrary}
        builtInTemplates={builtInTemplates}
        customTemplates={customTemplates}
        katexRenderer={katexRenderer}
        onInsert={(value, type, untrusted) => { insertMath(value, type, untrusted); closeFormulaLibrary() }}
        onRemove={removeTemplate}
        adding={newTemplateOpen}
        onAdd={setNewTemplateOpen}
        name={templateName}
        onNameChange={setTemplateName}
        latex={templateLatex}
        onLatexChange={setTemplateLatex}
        type={templateType}
        onTypeChange={setTemplateType}
        onSave={saveTemplate}
      />
      <DocumentTemplatesDialog
        open={documentTemplatesOpen}
        onClose={() => setDocumentTemplatesOpen(false)}
        templates={[...builtInDocumentTemplates, ...documentTemplates]}
        activeId={activeDocumentTemplateId}
        onApply={applyDocumentTemplate}
        onRemove={removeDocumentTemplate}
        adding={addingDocumentTemplate}
        onAdd={setAddingDocumentTemplate}
        name={documentTemplateName}
        onNameChange={setDocumentTemplateName}
        source={documentTemplateSource}
        onSourceChange={setDocumentTemplateSource}
        onSave={saveDocumentTemplate}
        defaultTemplate={defaultDocumentTemplate}
      />
      {managerOpen && <StudioManager readOnly={summaryMode} open initialTab={managerContext?.tab || 'appearance'} onClose={() => { setManagerOpen(false); setManagerContext(null) }} workspace={workspace} title={title} editor={summaryMode ? null : editor}
        theme={theme} onTheme={setTheme} pdfMode={pdfMode} onPdfMode={setPdfMode} layoutMemory={layoutMemory} onLayoutMemory={setLayoutMemory}
        currentTask={summaryMode ? null : { ...activeTask, title, document: editor?.getJSON() || docData, sourceDraft, sourceEdited }}
        onRestoreDocument={async task => {
          const fresh = createTask(`${task.title || 'Chưa đặt tên'} (khôi phục)`, task.document)
          addImportedDocument({ ...structuredClone(task), id: fresh.id, title: fresh.title, document: fresh.document, updatedAt: Date.now(), sourceTrusted: false })
          setManagerOpen(false); setManagerContext(null)
          setWorkspaceNotice(`Đã khôi phục “${fresh.title}” thành tài liệu mới trong thư mục đang mở.`)
        }}
        settings={settings} onSettings={summaryMode ? () => {} : setSettings} assets={assets} onAssets={summaryMode ? () => {} : updateAssets}
        onSnapshot={snapshotWorkspace} onRestore={async id => { const backup = await window.desktopAPI.readBackup(id); const valid = sanitizeWorkspace(backup); if (!valid) throw new Error('Bản khôi phục không hợp lệ.'); await appendIncoming({ ...backup, ...valid }) }}
        onExport={exportBackupFile}
        onImport={importBackupFile}
        notice={workspaceNotice} updates={updates} syncStatus={syncStatus} onSyncAction={(action, value) => syncActionRef.current(action, value)} />}
      {referencesDialog && <ReferencesDialog open key={`${referencesDialog.tab}-${referencesDialog.editing?.pos ?? 'new'}`} initialTab={referencesDialog.tab} editing={referencesDialog.editing} insertionSelection={referencesDialog.insertionSelection} editor={editor}
        settings={settings} onSettings={setSettings} templateSource={activeDocumentTemplate?.source} sourceEdited={sourceEdited} onClose={closeReferencesDialog} />}
      <WorkspaceDialog
        type={workspaceDialogType}
        folderName={activeProject.name}
        frame={workspaceFrame}
        onFrameChange={setWorkspaceFrame}
        templates={[...builtInDocumentTemplates, ...documentTemplates]}
        value={workspaceItemName}
        onChange={setWorkspaceItemName}
        onClose={() => { setWorkspaceDialogType(null); setWorkspaceItemName('') }}
        onSave={createWorkspaceItem}
      />
    </div>
  )
}

// Keeps the last compiled PDF of each document on this computer (desktop only).
async function rememberPdf(blob, input) {
  const cache = window.desktopAPI?.pdfCache
  if (!cache || !input?.id || typeof input.source !== 'string') return
  try { await cache.put(input.id, await compileInputKey(input), new Uint8Array(await blob.arrayBuffer())) } catch (error) { console.error('Không lưu được PDF gần nhất:', error) }
}

const reactRoot = import.meta.hot?.data.reactRoot ?? createRoot(document.getElementById('root'))
if (import.meta.hot) import.meta.hot.data.reactRoot = reactRoot
async function startApp() {
  let initialWorkspace = null
  try {
    initialWorkspace = await window.desktopAPI?.loadWorkspace?.() ?? null
    if (initialWorkspace?.projects) {
      const valid = sanitizeWorkspace(initialWorkspace)
      if (!valid || valid.projects.length !== initialWorkspace.projects.length || valid.projects.some((project, index) => project.tasks.length !== initialWorkspace.projects[index].tasks.length)) throw new Error('Workspace có tài liệu không hợp lệ. Hãy giữ tệp hiện tại và khôi phục từ thư mục backups.')
    }
  }
  catch (error) { reactRoot.render(<div className="p-8"><h1>Không thể khôi phục dữ liệu</h1><p>{error.message}</p><p>Ứng dụng đã dừng ghi dữ liệu để giữ nguyên tệp hiện có. Kiểm tra thư mục dữ liệu và các tệp trong backups trước khi mở lại.</p><button type="button" onClick={() => window.location.reload()}>Thử mở lại</button></div>); return }
  reactRoot.render(<App initialWorkspace={initialWorkspace} />)
}
void startApp()
