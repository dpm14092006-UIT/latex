import { useEditorNavigation } from './hooks/editor/useEditorNavigation.js'
import { useSourceConversion } from './hooks/editor/useSourceConversion.js'
import { useWorkspaceLayout } from './hooks/workspace/useWorkspaceLayout.js'
import { editorSnapshot, useWorkspacePersistence } from './hooks/workspace/useWorkspacePersistence.js'
import { useWorkspaceSync } from './hooks/workspace/useWorkspaceSync.js'
import { useApplicationDialogFocus } from './hooks/app/useApplicationDialogFocus.js'
import { useDocumentViewActions } from './hooks/app/useDocumentViewActions.js'
import { useWorkspaceSnapshotActions } from './hooks/workspace/useWorkspaceSnapshotActions.js'
import { useToolDrawerActions } from './hooks/app/useToolDrawerActions.js'
import { usePdfOutput } from './hooks/pdf/usePdfOutput.js'
import { createPdfNavigation } from './editor/PdfNavigation.js'
import { cloneElement, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { formatShortcut } from './services/editing/KeyboardShortcuts.js'
import { createRoot } from 'react-dom/client'
import { useEditor } from '@tiptap/react'
import { HIGHLIGHT_COLORS, TEXT_COLORS, normalizeDocumentContent } from './services/document/RichTextFormats.js'
import { lanSyncLabel, syncAttentionMessage } from './services/sync/LanSyncStatus.js'
import { sanitizeSettings } from './services/document/DocumentSettings.js'
import { createFileActions } from './editor/FileActions.js'
import { useCompileInput } from './hooks/pdf/useCompileInput.js'
import { documentMetrics } from './editor/DocumentMetrics.js'
import useAppUpdates from './hooks/app/useAppUpdates.js'
import { updateSummary } from './components/app/UpdatePanel.jsx'
import { BookOpen, Copy, Download, Eye, FileCode2, FileDown, FilePenLine, FilePlus2, FileUp, FileUser, Folder, FolderInput, FolderPlus, History, ListTree, PanelTopOpen, Pencil, Save, Settings2, Sigma, Sparkles, SpellCheck, Trash2 } from 'lucide-react'
import { normalizeFormulaInput } from './services/math/MathInput.js'
import { containsUntrustedLatex } from './services/latex/UntrustedLatex.js'
import {
  builtInDocumentTemplates,
  builtInTemplates,
  defaultDocumentTemplate,
  normalizeDocumentDelimiters,
  normalizeDocumentHeadings,
  starter,
} from './services/latex/DocumentSerializer.js'
import { isValidDocument } from './services/document/DocumentData.js'
import { LocalDocumentStore } from './services/workspace/LocalDocumentStore.js'
import { createTask, loadWorkspace, updateWorkspaceTask, updateWorkspaceProject, editWorkspace, sanitizeWorkspace } from './services/workspace/WorkspaceData.js'
import { editWorkspaceTasks } from './services/workspace/WorkspaceBulkEdit.js'
import { LatexCompiler } from './services/latex/LatexCompiler.js'
import { useDocumentAssets } from './hooks/editor/useDocumentAssets.js'
import { useSourceEditing } from './hooks/editor/useSourceEditing.js'
import { useFormulaActions } from './hooks/editor/useFormulaActions.js'
import { useWorkspaceImports } from './hooks/workspace/useWorkspaceImports.js'
import { useAppKeyboardActions } from './hooks/app/useAppKeyboardActions.js'
import { useUsageMeter } from './hooks/app/useUsageMeter.js'
import { useWorkspaceNavigation } from './hooks/workspace/useWorkspaceNavigation.js'
import DocumentHeader from './components/editor/DocumentHeader.jsx'
import StudioNavigation from './components/app/StudioNavigation.jsx'
import { ThemeToggle } from './components/shared/ToggleChoice.jsx'
import { convertDelimitedMath, loadEditorDocument } from './editor/EditorExtensions.js'
import { manuscriptExtensions } from './editor/ManuscriptExtensions.js'
import HomeScreen from './components/app/HomeScreen.jsx'
import DocumentFrame from './components/editor/DocumentFrame.jsx'
import ApplicationDialogs from './components/app/ApplicationDialogs.jsx'
import { useTemplateActions } from './hooks/editor/useTemplateActions.js'
import ProjectTabs from './components/app/ProjectTabs.jsx'
import { compileProject } from './services/workspace/ProjectCompilation.js'
import { academicOutlines, addAcademicProject } from './services/document/AcademicOutlines.js'
import { useSearchJump } from './hooks/editor/useSearchJump.js'
import EditorPane from './components/editor/EditorPane.jsx'
import PdfPreviewPane from './components/pdf/PdfPreviewPane.jsx'
import LatexSourcePane from './components/editor/LatexSourcePane.jsx'
import WorkspacePanes from './components/app/WorkspacePanes.jsx'
import SpellcheckTools from './components/review/SpellcheckTools.jsx'
import AiTools from './components/editor/AiAssistant.jsx'
import { useFormulaInput } from './hooks/editor/useFormulaInput.js'
import { usePdfPipeline } from './hooks/pdf/usePdfPipeline.js'
import { useTheme } from './hooks/app/useTheme.js'
import { useSheetUi } from './hooks/sheet/useSheetUi.js'
import { useBlockMap } from './hooks/sheet/useBlockMap.js'
import { useLayerPosition } from './hooks/sheet/useLayerPosition.js'
import { menuCommands } from './services/editing/MenuCommands.js'
import { blockAtLine } from './services/pdf/BlockPlaces.js'
import SheetHeader from './components/sheet/SheetHeader.jsx'
import SheetHome from './components/sheet/SheetHome.jsx'
import CvDesk from './components/cv/CvDesk.jsx'
import { useCvActions } from './hooks/workspace/useCvActions.js'
import { isCvProject } from './services/workspace/CvWorkspace.js'
import SheetSidebar from './components/sheet/SheetSidebar.jsx'
import SheetStatusLine from './components/sheet/SheetStatusLine.jsx'
import VersionTimeline from './components/sheet/VersionTimeline.jsx'
import ExportDialog from './components/sheet/ExportDialog.jsx'
import '@fontsource-variable/dm-sans'
import '@fontsource-variable/newsreader'
import '@fontsource-variable/newsreader/wght-italic.css'
import '@fontsource/be-vietnam-pro/300.css'
import '@fontsource/be-vietnam-pro/400.css'
import '@fontsource/be-vietnam-pro/500.css'
import '@fontsource/be-vietnam-pro/600.css'
import '@fontsource/ibm-plex-mono/400.css'
import '@fontsource-variable/stix-two-text'
import '@fontsource-variable/stix-two-text/wght-italic.css'
import 'katex/dist/katex.min.css'
import './styles/styles.css'
import './styles/monochrome.css'
import './styles/obsidian.css'
import './styles/noir.css'
import './styles/aurora.css'
import './styles/table-library.css'
import './styles/spellcheck.css'
import './styles/ai.css'
import './styles/keyboard-shortcuts.css'
import './styles/document-frame.css'
import './styles/workbench.css'
import './styles/sheet.css'

function createTemplateId(prefix) {
  return `${prefix}${crypto.randomUUID()}`
}

function App({ initialWorkspace }) {
  const storeRef = useRef(null)
  if (!storeRef.current) storeRef.current = new LocalDocumentStore(window.localStorage)
  const store = storeRef.current
  const restoredWorkspace = initialWorkspace?.version === 1 ? initialWorkspace : null
  const [workspace, setWorkspace] = useState(() => loadWorkspace(store, restoredWorkspace))
  const workspaceRef = useRef(workspace)
  const activeProject = workspace.projects.find(project => project.id === workspace.activeProjectId) || workspace.projects[0]
  // CVs are hand-written LaTeX: the draft never replaces or renames them.
  const cvMode = isCvProject(activeProject)
  const cvModeRef = useRef(cvMode)
  cvModeRef.current = cvMode
  const documentFolders = workspace.projects.filter(project => !isCvProject(project))
  const [summaryMode, setSummaryMode] = useState(false)
  const summaryModeRef = useRef(summaryMode)
  summaryModeRef.current = summaryMode
  const compilation = useMemo(() => summaryMode ? compileProject(activeProject) : null, [activeProject, summaryMode])
  const activeTask = summaryMode ? compilation : activeProject.tasks.find(task => task.id === activeProject.activeTaskId) || activeProject.tasks[0]
  const compilerRef = useRef(null)
  if (!compilerRef.current) compilerRef.current = new LatexCompiler()
  const compiler = compilerRef.current
  const [title, setTitle] = useState(() => activeTask.title)
  const [saved, setSaved] = useState(true)
  // Typing calls this on every keystroke. Setting a state that is already
  // false still schedules a render of the whole app (header, navigation,
  // ribbon) when React cannot bail out early, so only flip it once.
  const savedRef = useRef(saved)
  savedRef.current = saved
  const [lastSavedAt, setLastSavedAt] = useState(null)
  const sheetUi = useSheetUi(store)
  const { sheet, setExportOpen } = sheetUi
  const [mode, setMode] = useState(() => ['write', 'preview', 'split', 'source', 'source-split'].includes(restoredWorkspace?.mode) ? restoredWorkspace.mode : sheet ? 'write' : 'split')
  const [activeTab, setActiveTab] = useState(() => ['write', 'source', 'preview'].includes(restoredWorkspace?.activeTab) ? restoredWorkspace.activeTab : 'write')
  const { theme, setTheme, toggleTheme } = useTheme(store, restoredWorkspace?.theme)
  const [pdfDocument, setPdfDocument] = useState(null)
  const [focusMode, setFocusMode] = useState(false)
  const [homeOpen, setHomeOpen] = useState(false)
  const [layoutMemory, setLayoutMemoryState] = useState(() => store.readText('latex-layout-per-doc', '0') === '1')
  const setLayoutMemory = on => { setLayoutMemoryState(on); store.writeText('latex-layout-per-doc', on ? '1' : '0') }
  const readLayoutMap = () => { try { return JSON.parse(store.readText('latex-layout-map', '{}')) || {} } catch { return {} } }
  // A pending Gemini request keeps its drawer: closing it would detach the answer from its selection.
  const [aiBusy, setAiBusy] = useState(false)
  const { toolDrawer, setToolDrawer, frameOpen, setFrameOpen, openTool, toggleFrame } = useToolDrawerActions({ aiBusy })
  const [statusSlot, setStatusSlot] = useState(null)
  const [toolbarSlot, setToolbarSlot] = useState(null)
  const editorApiRef = useRef(null)
  const pdfApiRef = useRef(null)
  const { isCompact, navOpen, closeNavigation, toggleNavigation, defaultLayout, onLayoutChanged } = useWorkspaceLayout(store.storage)
  const [commandOpen, setCommandOpen] = useState(false)
  const [shortcutsOpen, setShortcutsOpen] = useState(false)
  const [managerContext, setManagerContext] = useState(null)
  const [formulaOpen, setFormulaOpen] = useState(false)
  const [formulaInsertError, setFormulaInsertError] = useState('')
  const [mathScanOpen, setMathScanOpen] = useState(false)
  const noteFormulaTargetRef = useRef(null)
  const pendingInsertionSelectionRef = useRef(null)
  const openReferencesDialogRef = useRef(null)
  const [libraryOpen, setLibraryOpen] = useState(false)
  const { formula, setFormula, formulaInputMode, setFormulaInputMode, mathliveReady, mathFieldRef, mathKeyboard, blurMathField, formulaPastedUntrustedRef, katexRenderer } = useFormulaInput(formulaOpen, libraryOpen)
  const [tableLibraryOpen, setTableLibraryOpen] = useState(false)
  const [formulaType, setFormulaType] = useState('inline')
  const [sourceTrusted, setSourceTrusted] = useState(() => activeTask.sourceTrusted !== false)
  const [settings, setSettings] = useState(() => sanitizeSettings(activeTask.settings))
  const [spellingSourceView, setSpellingSourceView] = useState(null)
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
  const [editingFormulaPosition, setEditingFormulaPosition] = useState(null)
  const [imageError, setImageError] = useState('')
  const [imageFocusVersion, setImageFocusVersion] = useState(0)
  const sourceActions = useSourceEditing({ initialTask: activeTask, store, summaryModeRef, setImageError })
  const {
    sourceDraft, setSourceDraft, sourceEdited, setSourceEdited, sourceDraftBackup, setSourceDraftBackup,
    sourceSyncStatus, setSourceSyncStatus, sourceEditedRef, sourceDraftRef, sourceSyncRequestRef,
    lastSourceSyncRef,
  } = sourceActions
  const imageCountRef = useRef(0)
  const compileAssetsRef = useRef([])
  const editorTaskIdRef = useRef(activeTask.id)
  const publishPdfRef = useRef(null), sharedPdfCaptureRef = useRef(null)
  const [sharedPdfRevision, setSharedPdfRevision] = useState(0)
  const [editorPageCount, setEditorPageCount] = useState(1)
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
    extensions: manuscriptExtensions(summaryModeRef, (latex, pos, type) => {
      if (summaryModeRef.current) return
      noteFormulaTargetRef.current = null
      pendingInsertionSelectionRef.current = null
      formulaPastedUntrustedRef.current = false
      setFormula(latex)
      setFormulaType(type)
      setFormulaInputMode(current => current === 'recognize' ? 'visual' : current)
      setEditingFormulaPosition(pos)
      setFormulaOpen(true)
    }),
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
      if (summaryModeRef.current || cvModeRef.current) return
      contentRevisionRef.current += 1
      const version = ++docSnapshotVersionRef.current
      window.clearTimeout(docSnapshotTimerRef.current)
      docSnapshotTimerRef.current = window.setTimeout(() => {
        if (version !== docSnapshotVersionRef.current) return
        docSnapshotTimerRef.current = 0
        setDocData(editorSnapshot(updatedEditor))
      }, 120)
      const wasSourceEdited = sourceEditedRef.current
      if (wasSourceEdited) {
        lastSourceSyncRef.current = null
        // Keep rich-text edits and the PDF in sync. The custom source remains
        // in sourceDraft so it can be restored if the user needs it again.
        sourceSyncRequestRef.current += 1
        sourceEditedRef.current = false
        setSourceDraftBackup(Boolean(sourceDraftRef.current.trim()))
        setSourceEdited(false)
        setSourceSyncStatus({ kind: 'idle', text: '' })
      }
      if (containsUntrustedLatex(transaction, appendedTransactions)) setSourceTrusted(false)
      if (savedRef.current) { savedRef.current = false; setSaved(false) }
    },
  })
  const { assets, setAssets, uploadInputRef, requestImage, insertImageFile, updateAssets } = useDocumentAssets({
    initialAssets: activeTask.assets, editor, summaryModeRef, editorTaskIdRef, imageCountRef,
    compileAssetsRef, settings, setSourceTrusted, setImageError, setImageFocusVersion,
  })
  const templateActions = useTemplateActions({
    store, restoredWorkspace, activeTask, editor, docData, setDocData,
    sourceEdited, sourceDraft, sourceEditedRef, setSourceEdited, setSourceDraftBackup,
    setSourceTrusted, assets, setImageError, docSnapshotVersionRef, docSnapshotTimerRef, createTemplateId,
  })
  const {
    newTemplateOpen, setNewTemplateOpen, templateName, setTemplateName, templateLatex, setTemplateLatex, templateType, setTemplateType,
    documentTemplates, setDocumentTemplates, activeDocumentTemplateId, setActiveDocumentTemplateId, activeDocumentTemplate,
    documentTemplatesOpen, setDocumentTemplatesOpen, addingDocumentTemplate, setAddingDocumentTemplate,
    documentTemplateName, setDocumentTemplateName, documentTemplateSource, setDocumentTemplateSource,
    customTemplates, setCustomTemplates, saveTemplate, removeTemplate, applyDocumentTemplate, saveDocumentTemplate, removeDocumentTemplate,
  } = templateActions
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
  }, [editor, formulaPastedUntrustedRef, setFormula, setFormulaInputMode])
  const rememberEditorSelection = () => {
    const state = editor?.state
    if (!state) return null
    const selection = { from: state.selection.from, to: state.selection.to, doc: state.doc, taskId: activeTask.id }
    pendingInsertionSelectionRef.current = selection
    return selection
  }
  const { insertMath, insertFormula, openFormula, closeFormula, openFormulaLibrary, closeFormulaLibrary } = useFormulaActions({
    editor, activeTaskId: activeTask.id, summaryModeRef, formula, formulaType, setFormula, setFormulaType, setFormulaInputMode,
    formulaPastedUntrustedRef, katexRenderer, noteFormulaTargetRef, pendingInsertionSelectionRef,
    editingFormulaPosition, setEditingFormulaPosition, setFormulaInsertError, setFormulaOpen, blurMathField,
    rememberEditorSelection, setLibraryOpen,
  })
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
  const { deferredDocData, serialization, compileAssets, compileAssetError, captureCompileInput } = useCompileInput({
    editor, docData, title, templateSource: activeDocumentTemplate?.source, settings, assets, compilation, taskId: activeTask.id, editorPageCount,
    sourceTrusted, sourceEdited, sourceEditedRef, sourceDraftRef, openReferencesDialogRef,
  })
  compileAssetsRef.current = compileAssets
  const { outline, wordCount, formulaCount, imageCount } = useMemo(() => documentMetrics(deferredDocData), [deferredDocData])
  imageCountRef.current = imageCount
  const latex = serialization.latex
  const effectiveLatex = sourceEdited ? sourceDraft : latex
  const updateSource = value => sourceActions.updateSource(value, effectiveLatex)
  const resetSource = () => sourceActions.resetSource(latex)
  const sourceDraftBackupAvailable = !sourceEdited && sourceDraftBackup
  const imageSourceWarning = useSourceConversion({
    taskId: activeTask.id, editor, sourceEdited: sourceEdited && !cvMode, sourceDraft, assets, images: serialization.images, imageAnchors: serialization.imageAnchors,
    sourceSyncRequestRef, sourceEditedRef, lastSourceSyncRef, docSnapshotVersionRef, docSnapshotTimerRef,
    setSourceSyncStatus, setSourceDraft, setDocData, setTitle, setSettings,
  })
  const normalizedFormula = normalizeFormulaInput
  const writeWorkspace = useCallback(next => {
    workspaceRef.current = next
    setWorkspace(next)
    setSaved(false)
    return true
  }, [])
  const setProjectSpellcheckWords = useCallback(words => {
    if (summaryModeRef.current) return
    writeWorkspace(updateWorkspaceProject(workspaceRef.current, activeProject.id, { spellcheckWords: words }))
  }, [activeProject.id, writeWorkspace])
  const saveCurrentTaskSnapshot = useCallback(() => {
    if (summaryModeRef.current) return true
    const current = workspaceRef.current
    const project = current.projects.find(item => item.id === activeProject.id)
    const task = project?.tasks.find(item => item.id === activeTask.id)
    if (!project || !task) return false
    const next = updateWorkspaceTask(current, project.id, task.id, {
      title,
      document: editor && editorTaskIdRef.current === task.id ? editorSnapshot(editor) : docData,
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
  const {
    workspaceDialogType, setWorkspaceDialogType, workspaceFrame, setWorkspaceFrame,
    workspaceItemName, setWorkspaceItemName, focusEditorAfterDialogRef,
    switchToTask, createItem, createTaskIn, createWorkspaceItem, createNamedTask, openSummary,
  } = useWorkspaceNavigation({
    workspaceRef, writeWorkspace, saveCurrentTaskSnapshot, loadTaskIntoEditor,
    summaryModeRef, setSummaryMode, layoutMemory, isCompact, readLayoutMap,
    mode, setMode, setActiveTab, documentTemplates, activeProjectId: activeProject.id,
  })
  const jumpToResult = useSearchJump(editor, activeTask.id, editorTaskIdRef, setWorkspaceNotice, spellingSourceView)
  useEffect(() => {
    const timer = window.setTimeout(() => saveCurrentTaskSnapshot(), 220)
    return () => window.clearTimeout(timer)
  }, [saveCurrentTaskSnapshot])
  const { latestWorkspaceRef, persistWorkspaceRef } = useWorkspacePersistence({
    store, workspace, workspaceRef, editor, editorTaskIdRef, activeTaskId: activeTask.id, contentStamp,
    title, docData, sourceDraft, sourceEdited, sourceDraftBackup, theme, customTemplates, documentTemplates,
    activeDocumentTemplateId, mode, activeTab, settings, assets, sourceTrusted, setSaved, setLastSavedAt, setImageError,
  })
  const { saveTaskNotes, captureWorkspace, snapshotWorkspace } = useWorkspaceSnapshotActions({
    workspaceRef, latestWorkspaceRef, persistWorkspaceRef, saveCurrentTaskSnapshot, writeWorkspace, activeTaskId: activeTask.id,
  })
  useUsageMeter()
  useAppKeyboardActions({ closeNavigation, persistWorkspaceRef, setCommandOpen, setShortcutsOpen })
  const dismissDialogsFromKeyboard = useCallback(() => {
    if (formulaOpen) blurMathField()
    pendingInsertionSelectionRef.current = null
    setFormulaOpen(false)
    setMathScanOpen(false)
    setLibraryOpen(false)
    setTableLibraryOpen(false)
    setDocumentTemplatesOpen(false)
    setWorkspaceDialogType(null)
    setManagerOpen(false)
    setManagerContext(null)
    setReferencesDialog(null)
    setExportOpen(false)
  }, [formulaOpen, blurMathField, setDocumentTemplatesOpen, setWorkspaceDialogType, setExportOpen])
  useApplicationDialogFocus({
    dialogs: { formulaOpen, mathScanOpen, libraryOpen, tableLibraryOpen, documentTemplatesOpen, workspaceDialogType, managerOpen, referencesDialog, exportOpen: sheetUi.exportOpen },
    onEscape: dismissDialogsFromKeyboard,
    focusEditorAfterDialogRef,
  })
  const syncActive = Boolean(syncStatus && ((syncStatus.mode && syncStatus.mode !== 'off') || syncStatus.projectSync?.length))
  const { pdfUrl, pdfBlob, pdfShared, pdfCached, pdfStale, pdfMode, setPdfMode, compileState, compileError, compileLog, compileErrorLine, pdfSchedulerRef, latestCompileCaptureRef } = usePdfPipeline({
    compiler, store, captureCompileInput, effectiveLatex, sourceEdited, syncActive, sharedPdfRevision, publishPdfRef, sharedPdfCaptureRef, activeTaskId: activeTask.id, summaryMode,
  })
  const { exporting, exportPdf, pdfWindowOpen, togglePdfWindow } = usePdfOutput({
    sourceTrusted, compileAssetError, pdfCached, pdfStale, pdfSchedulerRef, taskId: activeTask.id,
    title, latestCompileCaptureRef, pdfUrl, showTransientNotice, setWorkspaceNotice,
  })
  const restoreSourceDraft = () => {
    if (!sourceDraftBackup || !sourceDraft.trim()) return
    // Importing the old source replaces editor content. Preserve subsequent
    // draft edits in the original and keep the copy out of project exports.
    const copy = createTask(`${title.slice(0, 136)} (khôi phục LaTeX)`, editor ? editorSnapshot(editor) : docData)
    addImportedDocument({
      ...copy, sourceDraft, sourceEdited: true, sourceTrusted: false,
      assets, settings, activeDocumentTemplateId, includeInCompilation: false,
    })
    setWorkspaceNotice('Đã mở mã LaTeX trong bản sao riêng. Bản thảo gốc được giữ nguyên. Bản sao chưa được đưa vào bản tổng hợp.')
  }
  const format = (action, options) => { if (summaryModeRef.current) return; const chain = editor?.chain().focus(); if (!chain) return; (options ? chain[action](options) : chain[action]()).run() }
  const leaveLayerRef = useRef(null)
  const { currentView, sourceShown, layout, changeView, changeLayout, changeKind, withEditorPane } = useDocumentViewActions({
    sourceOnly: cvMode,
    isCompact, activeTab, mode, setActiveTab, setMode, layoutMemory, summaryMode, taskId: activeTask.id,
    readLayoutMap, store, editorApiRef, onLeave: () => leaveLayerRef.current?.(),
  })
  const blockMap = useBlockMap({ enabled: sheet, editor, serialization, sourceEdited, pdfBlob, pdfStale, compiler })
  useLayerPosition({ enabled: sheet, editor, layout, sourceShown, sourceView: spellingSourceView, errorLine: compileErrorLine, pdfApiRef, pdfDocument, map: blockMap, leaveRef: leaveLayerRef })
  const lens = sheet && sheetUi.lens && layout === 'write' && !sourceShown && !focusMode ? (blockMap.blockLines ? sheetUi.lens : 'print') : null
  const openLens = kind => { changeView('write'); sheetUi.setLens(kind) }
  const toggleNavigationPanel = () => sheet ? sheetUi.setLibraryOpen(value => !value) : toggleNavigation()
  const syncNotice = syncAttentionMessage(syncStatus)
  const toggleFocusMode = () => setFocusMode(value => !value)
  const { jumpToHeading, setPendingBlock } = useEditorNavigation({ editor, currentView, isCompact, mode, setMode, setActiveTab })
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
      const current = editorSnapshot(editor)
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
  const { captureForSync, syncActionRef } = useWorkspaceSync({
    latestWorkspaceRef, workspaceRef, summaryModeRef, editor, editorTaskIdRef, sharedPdfCaptureRef,
    publishPdfRef, latestCompileCaptureRef, pdfSchedulerRef, persistWorkspaceRef, activateWorkspace,
    setWorkspaceNotice, setSyncStatus, setDocumentTemplates, setCustomTemplates, setSharedPdfRevision,
    canApply: !formulaOpen && !mathScanOpen && !libraryOpen && !tableLibraryOpen && !documentTemplatesOpen && !workspaceDialogType && !referencesDialog,
  })
  const { appendIncoming, addImportedDocument, importLatex, importWord } = useWorkspaceImports({
    workspaceRef, saveCurrentTaskSnapshot, activateWorkspace, setDocumentTemplates, setCustomTemplates, createTemplateId,
  })
  const openHome = stream => { saveCurrentTaskSnapshot(); setHomeOpen(stream) }
  const goHome = () => openHome(cvMode ? 'cv' : 'documents')
  const { createCv, createCvVersion, changeCvSections } = useCvActions({ workspaceRef, saveCurrentTaskSnapshot, activateWorkspace, onOpened: () => setHomeOpen(false) })
  const workspaceAction = async (action, projectId, taskId, name) => {
    if (action.startsWith('delete-')) await snapshotWorkspace()
    saveCurrentTaskSnapshot()
    activateWorkspace(editWorkspace(workspaceRef.current, action, projectId, taskId, name), true)
  }
  const bulkWorkspaceAction = async (action, items, name) => {
    if (action.startsWith('delete-')) await snapshotWorkspace()
    saveCurrentTaskSnapshot()
    activateWorkspace(editWorkspaceTasks(workspaceRef.current, action, items, name), true)
  }
  const openNotes = () => { sheetUi.setCommandTool('notes'); setCommandOpen(true) }
  const resolveNote = note => {
    const notes = activeTask.notes || []
    try { void saveTaskNotes(notes, notes.map(item => item.id === note.id ? { ...item, done: true } : item)).catch(error => setWorkspaceNotice(error.message)) }
    catch (error) { setWorkspaceNotice(error.message) }
  }
  const compileIssue = useMemo(() => compileState === 'error' && compileErrorLine ? { line: compileErrorLine, text: compileError, block: blockAtLine(blockMap.blockLines, compileErrorLine) } : null, [compileState, compileErrorLine, compileError, blockMap.blockLines])
  const ieeeNumbers = effectiveLatex.slice(0, 2000).includes('IEEEtran')
  const blockCard = sheet ? {
    ieee: ieeeNumbers, margin: sheetUi.margin, notes: activeTask.notes, document: docData, issue: compileIssue, onResolveNote: resolveNote, onOpenNotes: openNotes,
    onShowIssue: () => changeKind(true), onAi: window.desktopAPI?.ai ? () => openTool('ai') : null,
  } : null
  const editorPane = <EditorPane
    card={blockCard}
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
  // Compile failures reach the PDF pane through the scheduler state; the promise only matters to export.
  const requestPdf = input => { void pdfSchedulerRef.current?.request(input, { fresh: true }).catch(() => {}) }
  const updatePdf = () => requestPdf(captureCompileInput())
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
    imageFocusKey={`${activeTask.id}:${imageFocusVersion}:${imageCount}`}
    imageSyncWarning={imageSourceWarning}
    compileLog={compileLog}
  />
  const sourcePane = <LatexSourcePane
    sourceOnly={cvMode}
    wrap={sheet}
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
  const modalOpen = Boolean(formulaOpen || mathScanOpen || libraryOpen || tableLibraryOpen || documentTemplatesOpen || workspaceDialogType || managerOpen || referencesDialog || sheetUi.exportOpen)
  const openManager = (context = null) => { setManagerContext(context); setManagerOpen(true) }
  const { importMenuItems, runFileAction, importBackupFile, exportBackupFile, exportWordFile, exportLatexFile } = createFileActions({
    editor, editorTaskIdRef, activeTask, sourceEditedRef, sourceDraftRef, lastSourceSyncRef,
    summaryMode, compilation, sourceSyncStatus, assets, title, settings, activeDocumentTemplate,
    latestCompileCaptureRef, setWorkspaceNotice, appendIncoming, captureWorkspace,
    addImportedDocument, importWord, importLatex,
  })
  const newMenu = [
    { label: 'Tài liệu mới', Icon: FilePlus2, hint: activeProject.name, run: () => createTaskIn(activeProject.id) },
    { label: 'Thư mục mới', command: 'new-project', Icon: FolderPlus, run: () => createItem('project') },
    'separator',
    ...importMenuItems,
  ]
  const otherFolders = cvMode ? [] : documentFolders.filter(item => item.id !== activeProject.id)
  const fileMenu = [
    { label: 'Mới', Icon: FilePlus2, items: newMenu },
    { label: 'Quản lý CV…', Icon: FileUser, run: () => openHome('cv') },
    { label: 'Mở thư mục', Icon: Folder, items: documentFolders.map(project => ({ label: project.name, Icon: Folder, current: project.id === activeProject.id, run: () => switchToTask(project.id, project.activeTaskId) })) },
    'separator',
    { label: 'Đổi tên', Icon: Pencil, disabled: summaryMode, run: () => { const input = document.getElementById('document-title-input'); input?.focus(); input?.select() } },
    { label: 'Tạo bản sao', Icon: Copy, disabled: summaryMode, run: () => runFileAction(() => workspaceAction('duplicate-task', activeProject.id, activeTask.id)) },
    { label: 'Chuyển đến thư mục', Icon: FolderInput, disabled: summaryMode || !otherFolders.length, items: otherFolders.map(target => ({ label: target.name, Icon: Folder, run: () => runFileAction(() => workspaceAction('move-task', activeProject.id, activeTask.id, target.id)) })) },
    'separator',
    { label: 'Nhập', Icon: FileUp, items: importMenuItems },
    { label: 'Tải xuống', Icon: Download, items: [
      { label: 'PDF (.pdf)', Icon: FileDown, disabled: exporting || !((sourceTrusted && !compileAssetError) || (pdfCached && !pdfStale)), run: () => { void exportPdf() } },
      { label: 'Word (.docx)', Icon: FileDown, run: () => runFileAction(exportWordFile) },
      { label: 'Markdown (.md)', Icon: FileDown, run: () => runFileAction(() => exportWordFile('Markdown')) },
      { label: 'LaTeX kèm ảnh (.zip)', Icon: FileDown, disabled: summaryMode && Boolean(compileAssetError), run: () => runFileAction(exportLatexFile) },
      { label: 'Gói sao lưu toàn bộ (.vls)', Icon: FileDown, run: () => runFileAction(exportBackupFile) },
    ] },
    'separator',
    { label: 'Lưu ngay', command: 'save', Icon: Save, hint: formatShortcut('Ctrl S'), run: () => { void persistWorkspaceRef.current?.(true) } },
    { label: 'Lịch sử phiên bản', Icon: History, run: () => openManager({ tab: 'backup' }) },
    { label: 'Thiết lập trang và tác giả…', command: 'page-settings', Icon: Settings2, run: () => openManager({ tab: 'settings' }) },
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
    ...academicOutlines.map(outline => ({
      id: 'outline-' + outline[0], label: 'Tạo dự án nhiều chương · ' + outline[0], Icon: FolderPlus, disabled: aiBusy,
      run: () => {
        if (!saveCurrentTaskSnapshot()) return
        activateWorkspace(addAcademicProject(workspaceRef.current, outline))
        setMode('write')
        setActiveTab('write')
      },
    })),
    ...workspace.projects.flatMap(project => project.tasks.map(task => ({
      id: `open-${project.id}-${task.id}`,
      label: `Mở ${task.title || 'Chưa đặt tên'} · ${project.name}`,
      Icon: FilePenLine,
      run: () => switchToTask(project.id, task.id),
    }))),
    { id: 'formula', label: 'Chèn công thức', Icon: Sigma, run: openFormula },
    { id: 'templates', label: 'Mẫu tài liệu', Icon: BookOpen, disabled: summaryMode || cvMode, run: () => setDocumentTemplatesOpen(true) },
    { id: 'document-frame', label: 'Khung tài liệu: cấu trúc, trang và lề', Icon: BookOpen, run: () => { setFocusMode(false); setFrameOpen(true) } },
    { id: 'write', label: 'Soạn thảo', Icon: FilePenLine, run: () => changeView('write') },
    { id: 'source', label: 'Mã LaTeX', Icon: FileCode2, run: () => changeView('source') },
    { id: 'preview', label: 'Xem bản in PDF', Icon: Eye, run: () => changeView('preview') },
    { id: 'export', label: 'Xuất PDF', Icon: FileDown, disabled: exporting || !sourceTrusted || Boolean(compileAssetError), run: exportPdf },
    { id: 'scan-math', label: 'Quét công thức và gợi ý LaTeX', Icon: Sigma, disabled: summaryMode || cvMode || !editor, run: () => editor && setMathScanOpen(true) },
    ...(window.desktopAPI?.enableProjectSync ? [{ id: 'project-sync', label: 'Đồng bộ thư mục giữa các thiết bị', Icon: Settings2, run: () => openManager({ tab: 'sync' }) }] : []),
    { id: 'manager', label: 'Cài đặt, sao lưu và tài liệu', Icon: Settings2, run: () => openManager() }, { id: 'home', label: 'Về màn hình chính', Icon: Folder, run: goHome },
    { id: 'focus', label: focusMode ? 'Thoát chế độ tập trung' : 'Chế độ tập trung', Icon: PanelTopOpen, run: toggleFocusMode },
    { id: 'shortcuts', label: 'Phím tắt bàn phím (F1)', Icon: BookOpen, run: () => setShortcutsOpen(true) },
    { id: 'save', label: formatShortcut('Lưu ngay trên máy (Ctrl+S)'), Icon: FileDown, run: () => { void persistWorkspaceRef.current?.(true) } },
  ]
  // Text near the caret, used to find the same passage in the PDF (no SyncTeX needed).
  const { jumpToPdf, jumpFromPdf, jumpToDraft, jumpToSourceLine } = createPdfNavigation({
    editor, editorApiRef, pdfApiRef, sourceShown, spellingSourceView, layout, changeLayout, changeKind, setWorkspaceNotice,
    taskId: activeTask.id, effectiveLatex, jumpToResult,
  })
  const draftOnly = summaryMode || cvMode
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
    { label: 'Chỉ PDF', command: 'preview', hint: mark(layout === 'preview'), run: () => changeLayout('preview') },
    { label: window.desktopAPI?.pdfWindow ? 'PDF ở cửa sổ riêng' : 'Mở PDF ở thẻ mới', hint: mark(pdfWindowOpen), run: togglePdfWindow },
    'separator',
    { label: sourceShown ? 'Chuyển sang bản thảo' : 'Chuyển sang mã LaTeX', disabled: layout === 'preview', run: () => changeKind(!sourceShown) },
    ...(sheet ? [
      { label: 'Soi mã LaTeX', hint: mark(lens === 'code'), disabled: !blockMap.blockLines, run: () => openLens('code') },
      { label: 'Soi bản in', hint: mark(lens === 'print'), run: () => openLens('print') },
    ] : []),
    { label: 'Bảng thư mục và mục lục', hint: mark(sheet ? sheetUi.libraryOpen : navOpen), run: toggleNavigationPanel },
    'separator',
    { label: 'Chế độ tập trung', command: 'focus', run: toggleFocusMode },
    { label: theme === 'dark' ? 'Nền sáng' : 'Nền tối', run: toggleTheme },
  ]
  const insertMenu = [
    { label: 'Công thức', command: 'formula', hint: formatShortcut('Ctrl Shift M'), disabled: draftOnly, run: openFormula },
    { label: 'Bảng', disabled: draftOnly, items: [
      ...[[2, 2], [3, 3], [4, 4], [5, 3]].map(([rows, cols]) => ({ label: `${rows} hàng × ${cols} cột`, run: () => withEditorPane(api => api.insertTable(rows, cols)) })),
      'separator',
      { label: 'Từ thư viện bảng…', run: () => setTableLibraryOpen(true) },
    ] },
    { label: 'Hình ảnh…', disabled: draftOnly, run: requestImage },
    'separator',
    { label: 'Trích dẫn', command: 'insert-citation', hint: formatShortcut('Ctrl Shift C'), disabled: draftOnly, run: () => openReferencesDialog('cite') },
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
    { label: 'Mẫu tài liệu…', command: 'templates', disabled: draftOnly, run: () => setDocumentTemplatesOpen(true) },
    { label: 'Khung tài liệu', command: 'document-frame', hint: mark(frameOpen), run: toggleFrame },
    { label: 'Thiết lập trang và tác giả…', command: 'page-settings', run: () => openManager({ tab: 'settings' }) },
  ]
  const aiAvailable = Boolean(window.desktopAPI?.ai)
  const toolsMenu = [
    { label: 'Tài liệu tham khảo', command: 'references', run: () => openReferencesDialog('library') },
    { label: 'Quét trích dẫn chưa liên kết', command: 'scan-citations', disabled: draftOnly, run: () => openReferencesDialog('scan') },
    { label: 'Chính tả', hint: mark(toolDrawer === 'spell'), run: () => openTool('spell') },
    ...(aiAvailable ? [{ label: 'Trợ lý AI', hint: mark(toolDrawer === 'ai'), run: () => openTool('ai') }] : []),
    ...(sheet ? [{ label: 'Bình luận và việc cần làm', disabled: draftOnly || sourceShown, run: openNotes }] : []),
    'separator',
    { label: 'Quét công thức và gợi ý LaTeX', command: 'scan-math', disabled: draftOnly || !editor, run: () => setMathScanOpen(true) },
    { label: 'Thư viện công thức', disabled: draftOnly, run: openFormulaLibrary },
    'separator',
    ...(window.desktopAPI?.enableProjectSync ? [{ label: 'Đồng bộ thư mục…', command: 'project-sync', run: () => openManager({ tab: 'sync' }) }] : []),
    { label: 'Cài đặt…', command: 'manager', run: () => openManager() },
  ]
  const helpMenu = [
    { label: 'Phím tắt', command: 'shortcuts', hint: 'F1', run: () => setShortcutsOpen(true) },
    { label: 'Phiên bản và cập nhật', run: () => openManager({ tab: 'system' }) },
    { label: 'Mức sử dụng tính năng', run: () => openManager({ tab: 'usage' }) },
    ...(window.desktopAPI?.toggleAccessibility ? [{ label: 'Hỗ trợ trình đọc màn hình', testId: 'toggle-accessibility', hint: window.desktopAPI.accessibilityEnabled ? '✓' : '', run: () => { void window.desktopAPI.toggleAccessibility().catch(error => setWorkspaceNotice(`Không đổi được hỗ trợ trình đọc màn hình: ${error.message}`)) } }] : []),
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
    if (sheet && compileState !== 'error') { if (pdfUrl && !pdfStale) openLens('print'); else updatePdf(); return }
    if (compileState === 'error') { if (layout === 'preview') changeLayout('split'); changeKind(true); return }
    if (layout === 'write') { changeLayout('split'); return }
    updatePdf()
  }
  const homeNewMenu = newMenu.map(item => item === 'separator' || !item.run ? item : { ...item, run: () => { setHomeOpen(false); item.run() } })
  const pdfPane = cloneElement(previewPane, { onPdfPick: jumpFromPdf, onLayoutWarning: jumpToSourceLine, ...(sheet ? { mark: blockMap.mark, onDocument: setPdfDocument, fitted: lens === 'print' } : {}) })
  // The draft editor stays mounted (hidden) while the LaTeX source is shown:
  // unmounting it rebuilt the whole manuscript on every switch.
  const leftPane = <>
    <div style={{ display: sourceShown ? 'none' : 'contents' }}>{sourceShown ? cloneElement(editorPane, { statusSlot: null, toolbarSlot: null, sourceEdited: false, sourceDraftBackupAvailable: false }) : editorPane}</div>
    {sourceShown && sourcePane}
  </>
  const kindSwitch = !sheet && !cvMode && !isCompact && layout !== 'preview' && <div className="pane-kind" role="group" aria-label="Kiểu soạn">
    <button type="button" data-testid="kind-draft" aria-pressed={!sourceShown} onClick={() => changeKind(false)}>Bản thảo</button>
    <button type="button" data-testid="kind-source" aria-pressed={sourceShown} onClick={() => changeKind(true)}>Mã LaTeX</button>
  </div>
  const hasColumn = sheet && !focusMode && (layout === 'split' ? sheetUi.roomy : sheetUi.wide)
  const canExport = (sourceTrusted && !compileAssetError) || (pdfCached && !pdfStale)
  const openNoteCount = (activeTask.notes || []).filter(note => !note.done).length
  const changeTitle = event => { if (!summaryMode) setTitle(event.target.value) }
  const openHomeDocument = (projectId, taskId) => { switchToTask(projectId, taskId); setHomeOpen(false) }
  const runHomeAction = (action, projectId, taskId, name) => runFileAction(() => workspaceAction(action, projectId, taskId, name))
  const openSyncSettings = window.desktopAPI?.enableProjectSync ? () => openManager({ tab: 'sync' }) : undefined
  const restoreDocumentCopy = async task => {
    const fresh = createTask(`${task.title || 'Chưa đặt tên'} (khôi phục)`, task.document)
    addImportedDocument({ ...structuredClone(task), id: fresh.id, title: fresh.title, document: fresh.document, updatedAt: Date.now(), sourceTrusted: false }, cvMode)
    setManagerOpen(false); setManagerContext(null); sheetUi.setTimelineOpen(false)
    setWorkspaceNotice(`Đã khôi phục “${fresh.title}” thành tài liệu mới trong thư mục đang mở.`)
  }
  const sheetStatus = {
    margin: sheetUi.margin, openNotes: openNoteCount, tone: pdfStatusTone, words: wordCount, formulas: formulaCount, images: imageCount, theme, onToggleTheme: toggleTheme,
    label: compileState === 'error' && compileErrorLine ? `Lỗi ở dòng ${compileErrorLine}` : pdfStatusLabel, onPdf: onPdfStatus,
    tip: compileState === 'error' ? 'Mở mã LaTeX tại dòng lỗi' : pdfUrl && !pdfStale ? 'Soi bản in trên trang' : 'Tạo bản in mới nhất',
    onSuggestions: () => openTool('spell'), onHistory: () => sheetUi.setTimelineOpen(true), onSettings: () => openManager(),
    syncLabel: lanSyncLabel(syncStatus), onSync: window.desktopAPI?.exchangeSync ? openSyncSettings || (() => openManager({ tab: 'sync' })) : null,
  }
  return (
    <div className={`studio-app mono-root${focusMode ? ' mono-focus' : ''}${hasColumn ? ' has-column' : ''}${sheet ? ` is-${layout}` : ''}${!navOpen ? ' mono-nav-collapsed' : ''}${homeOpen ? ' is-home' : ''}`}>
      {homeOpen === 'cv' && <CvDesk
        theme={theme} onToggleTheme={toggleTheme} projects={workspace.projects} activeTaskId={activeTask.id}
        onOpen={openHomeDocument} onCreate={createCv} onCreateVersion={createCvVersion} onSections={changeCvSections}
        onAction={runHomeAction} onStream={openHome} onClose={() => setHomeOpen(false)}
      />}
      {homeOpen && homeOpen !== 'cv' && sheet && <SheetHome
        onStream={openHome}
        theme={theme} onToggleTheme={toggleTheme}
        projects={documentFolders} activeProjectId={activeProject.id} activeTaskId={summaryMode ? '' : activeTask.id}
        templates={[...builtInDocumentTemplates, ...documentTemplates]} newMenu={homeNewMenu} onOpen={openHomeDocument}
        onCreate={(name, templateId, projectId) => { setHomeOpen(false); createNamedTask(name, templateId, projectId); requestAnimationFrame(() => editor?.commands.focus('end')) }}
        onNewFolder={() => { setHomeOpen(false); createItem('project') }} onAction={runHomeAction} onBulk={(...change) => runFileAction(() => bulkWorkspaceAction(...change))}
        onOpenSettings={() => openManager()} onOpenSync={openSyncSettings} onClose={() => setHomeOpen(false)}
      />}
      {homeOpen && homeOpen !== 'cv' && !sheet && <HomeScreen
        onStream={openHome}
        theme={theme} onToggleTheme={toggleTheme}
        projects={documentFolders} activeProjectId={activeProject.id} activeTaskId={summaryMode ? '' : activeTask.id}
        templates={[...builtInDocumentTemplates, ...documentTemplates]} newMenu={homeNewMenu}
        onOpen={openHomeDocument}
        onNewFromTemplate={templateId => { setHomeOpen(false); createItem('task', templateId) }}
        onNewFolder={() => { setHomeOpen(false); createItem('project') }}
        onNewIn={projectId => { setHomeOpen(false); createTaskIn(projectId) }}
        onAction={runHomeAction}
        onOpenSettings={() => openManager()}
        onOpenSync={openSyncSettings}
        onClose={() => setHomeOpen(false)}
      />}
      <div className="mono-shell" hidden={homeOpen} inert={homeOpen || modalOpen}>
      {hasColumn && <SheetSidebar
        readOnly={summaryMode} title={title} onTitleChange={changeTitle} saved={saved} savedAt={lastSavedAt} menus={menus} onHome={goHome} onLibrary={toggleNavigationPanel}
        project={activeProject} activeTaskId={activeTask.id} summary={summaryMode} onSelect={switchToTask} onSummary={openSummary}
        pdf={pdfDocument} stale={pdfStale} page={blockMap.mark?.page || (editorApiRef.current?.page ?? 0) + 1}
        onOpenPage={page => { changeLayout('preview'); if (!blockMap.mark) requestAnimationFrame(() => pdfApiRef.current?.goToPage(page)) }}
        outline={outline} ieee={ieeeNumbers} document={docData} selected={blockMap.selected} onJump={jumpToHeading} status={sheetStatus}
      />}
      {!focusMode && sheet ? <SheetHeader
        sourceOnly={cvMode}
        column={hasColumn} readOnly={summaryMode} title={title} menus={menus} onTitleChange={changeTitle}
        onHome={goHome} onLibrary={toggleNavigationPanel} libraryOpen={sheetUi.libraryOpen} toolbarRef={setToolbarSlot} onCommand={() => setCommandOpen(true)}
        layout={layout} sourceShown={sourceShown} isCompact={isCompact} onLayoutChange={changeLayout}
        onLayer={id => { sheetUi.setLens(null); if (id === 'print') changeLayout('preview'); else changeKind(id === 'source') }}
        lens={lens} onLens={() => lens ? sheetUi.setLens(null) : openLens(blockMap.blockLines ? 'code' : 'print')}
        onExport={() => sheetUi.setExportOpen(true)} exporting={exporting} canExport={canExport} status={sheetStatus}
      /> : !focusMode ? <DocumentHeader
        readOnly={summaryMode}
        title={title} projectName={activeProject.name} menus={menus} savedAt={lastSavedAt}
        onTitleChange={changeTitle} saved={saved}
        exporting={exporting} canExport={canExport} onExport={exportPdf}
        layout={layout} onLayoutChange={changeLayout} isCompact={isCompact}
        onHome={goHome} onToggleNav={toggleNavigation} navOpen={navOpen}
        onCommand={() => setCommandOpen(true)}
        theme={theme} onToggleTheme={toggleTheme}
        onOpenSync={openSyncSettings}
      /> : <div className="studio-focus-strip">
        <button type="button" className="studio-focus-exit" onClick={toggleFocusMode} title="Mở lại thanh trên và thanh trạng thái" aria-label="Mở lại giao diện"><PanelTopOpen size={14} /><span>Mở lại giao diện</span></button>
        <strong className="studio-focus-title" title={title}>{title}</strong>
        <span className="studio-save studio-focus-save" role="status" data-saving={!saved}>{saved ? 'Đã lưu' : 'Đang lưu…'}</span>
        <ThemeToggle className="studio-focus-theme" theme={theme} onToggle={toggleTheme} />
      </div>}

      {!focusMode && !sheet && <div className="doc-toolbar-slot" ref={setToolbarSlot} />}
      <div className="notice-strip">
      {!sourceTrusted && <div className="studio-trust-banner" role="status"><span>Tài liệu, source hoặc tài nguyên nhập từ ngoài chưa được xác nhận để biên dịch trên máy này. XeLaTeX cục bộ có thể đọc tệp trên máy; chỉ tiếp tục khi bạn tin cậy tài liệu.</span><button type="button" onClick={() => { setSourceTrusted(true); void requestPdf(captureCompileInput({ trusted: true })) }}>Tin cậy và biên dịch</button></div>}
      {workspaceNotice && <div className="studio-trust-banner" role="status"><span>{workspaceNotice}</span><button type="button" onClick={() => setWorkspaceNotice('')}>Đã hiểu</button></div>}
      {syncNotice && <div className="studio-trust-banner" role="status"><span>{syncNotice}</span><button type="button" onClick={() => openManager({ tab: 'sync' })}>Mở Đồng bộ</button></div>}
      {['available', 'ready'].includes(updates.status?.status) && <div className="studio-trust-banner" role="status"><span>{updateSummary(updates.status)}</span><button type="button" onClick={() => openManager({ tab: 'system' })}>Xem bản cập nhật</button></div>}
      </div>

      <div className="flex min-h-0 flex-1 overflow-hidden workbench-row">
        {!focusMode && !homeOpen && <StudioNavigation
          summary={summaryMode}
          projects={cvMode ? workspace.projects.filter(isCvProject) : documentFolders} activeProject={activeProject} activeTaskId={activeTask.id} currentTitle={title}
          outline={outline} open={sheet ? sheetUi.libraryOpen : navOpen} onToggle={toggleNavigationPanel} onClose={sheet ? () => sheetUi.setLibraryOpen(false) : closeNavigation} isCompact={sheet || isCompact}
          onSelect={switchToTask} onCreateProject={() => createItem('project')} onCreateTaskIn={cvMode ? () => openHome('cv') : createTaskIn}
          onAction={(action, projectId, taskId, name) => runFileAction(() => workspaceAction(action, projectId, taskId, name))}
          newMenu={newMenu} onJump={jumpToHeading} onSummary={openSummary} blocked={modalOpen}
        />}
        <main className="studio-workspace">
            {summaryMode && <ProjectTabs key={activeProject.id} project={activeProject} activeId={activeTask.id} currentTitle={title} summary={summaryMode}
              onSelect={switchToTask} onCreate={() => createItem('task')} onAction={workspaceAction} onSummary={openSummary} />}
            {summaryMode && compilation.errors.length > 0 && <div className="studio-trust-banner" role="alert">{compilation.errors.join(' ')}</div>}
            <WorkspacePanes
              isCompact={isCompact} layout={layout} defaultLayout={defaultLayout} onLayoutChanged={onLayoutChanged}
              jumpToPdf={jumpToPdf} jumpToDraft={jumpToDraft} draftPane={<>{kindSwitch}{leftPane}</>} pdfPane={pdfPane}
              lens={lens && editor && { kind: lens, onKind: sheetUi.setLens, onClose: () => sheetUi.setLens(null), editor, editorApiRef, pdfApiRef, source: effectiveLatex, ...blockMap, stale: pdfStale, codeBlocked: blockMap.blockLines ? '' : 'Mã LaTeX đang được sửa riêng nên không còn khớp từng đoạn với bản thảo.' }}
            />
            <SpellcheckTools key={activeTask.id} margin={sheet ? sheetUi.margin : null} editor={editor} sourceView={spellingSourceView} source={effectiveLatex} sourceMode={sourceShown} title={title} onTitle={setTitle} settings={settings} onSettings={setSettings} projectWords={activeProject.spellcheckWords} onProjectWords={setProjectSpellcheckWords} readOnly={summaryMode} drawerOpen={toolDrawer === 'spell'} onCloseDrawer={() => setToolDrawer(null)} />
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
        {!focusMode && !sheet && !isCompact && <nav className="tool-rail" aria-label="Công cụ">
          {railTools.map(({ id, label, Icon, active, run }) => <button type="button" key={id} data-testid={`rail-${id}`} onClick={run} disabled={aiBusy && id !== 'cite'} aria-pressed={active} aria-label={label} title={aiBusy && id !== 'cite' ? 'Đang chờ Gemini trả lời' : label}><Icon size={17} /></button>)}
        </nav>}
      </div>

      {!focusMode && sheet && (sheetUi.timelineOpen
        ? <VersionTimeline key={activeTask.id} task={{ id: activeTask.id, title, document: docData }} onClose={() => sheetUi.setTimelineOpen(false)} onRestoreCopy={restoreDocumentCopy}
            onCompare={version => openManager({ tab: 'backup', version })} onOpenAll={() => openManager({ tab: 'backup' })} />
        : null)}
      {!focusMode && sheet && <SheetStatusLine sourceOnly={cvMode} map={blockMap} total={docData.content?.length || 1} status={sheetStatus} draft={!sourceShown && layout !== 'preview' && !summaryMode}
        onCode={() => openLens('code')} onPrint={() => openLens('print')} slotRef={setStatusSlot} />}
      {!focusMode && !sheet && <footer className="studio-statusbar" role="status">
        <span className="status-editor" ref={setStatusSlot} />
        <span><b>{wordCount.toLocaleString('vi-VN')}</b> từ · <b>{formulaCount}</b> công thức · <b>{imageCount}</b> ảnh</span>
        <button type="button" className="status-pdf" data-tone={pdfStatusTone} onClick={onPdfStatus} title={compileState === 'error' ? 'Mở mã LaTeX tại dòng lỗi' : layout === 'write' ? 'Mở PDF bên cạnh' : 'Cập nhật PDF ngay'}><span className="status-dot" aria-hidden="true" />{pdfStatusLabel}</button>
        <span className="status-right">{window.desktopAPI?.exchangeSync && <button type="button" className="studio-lan-status" aria-label="Mở trạng thái đồng bộ" onClick={() => openManager({ tab: 'sync' })}>{lanSyncLabel(syncStatus)}</button>}</span>
      </footer>}
      </div>
      {sheetUi.exportOpen && <ExportDialog paper={settings.paper} onPaper={paper => setSettings(previous => ({ ...previous, paper }))} readOnly={summaryMode}
        issue={compileState === 'error' && !pdfStale ? 'Bản in gần nhất có lỗi. Sửa lỗi trước, hoặc bấm Xuất PDF để thử lại.' : ''}
        suggestions={sheetUi.margin.get().spelling.length + openNoteCount} canExport={canExport && !exporting} onClose={() => sheetUi.setExportOpen(false)}
        onExport={async withSource => { await exportPdf(); if (withSource) runFileAction(exportLatexFile) }} />}
      <ApplicationDialogs
        command={{
          open: commandOpen,
          items: sheet && commandOpen ? [...commandItems, ...menuCommands(menus, FilePenLine, commandItems)] : commandItems,
          initialTool: sheetUi.commandTool,
          onClose: () => { setCommandOpen(false); sheetUi.setCommandTool(null) },
          notesContext: !summaryMode && !sourceShown && editor ? { editor, taskId: activeTask.id, notes: activeTask.notes, onSave: saveTaskNotes } : null,
          projectTools: {
            read: captureForSync,
            open: (projectId, row) => {
              switchToTask(projectId, row.id)
              if (row.block != null) { setActiveTab('write'); setMode(mode === 'split' ? 'split' : 'write'); setPendingBlock(row.block) }
              else if (row.path || row.mathPath) { setActiveTab('write'); setMode(mode === 'split' ? 'split' : 'write'); jumpToResult(row) }
              else if (row.sourceLine) { setActiveTab('source'); setMode('source'); jumpToResult(row) }
            },
            locked: aiBusy || syncActive || summaryMode || sourceEdited,
            apply: project => activateWorkspace({ ...workspaceRef.current, projects: workspaceRef.current.projects.map(item => item.id === project.id ? project : item) }),
          },
        }}
        shortcuts={{ open: shortcutsOpen, onClose: () => setShortcutsOpen(false) }}
        formula={{
          editing: editingFormulaPosition !== null || Boolean(noteFormulaTargetRef.current?.editing),
          inlineOnly: Boolean(noteFormulaTargetRef.current),
          open: formulaOpen,
          onClose: closeFormula,
          value: formula,
          onChange: value => { setFormula(value); setFormulaInsertError('') },
          insertError: formulaInsertError,
          type: formulaType,
          onTypeChange: setFormulaType,
          inputMode: formulaInputMode,
          onInputModeChange: mode => {
            if (mode !== 'visual') blurMathField()
            if (mode === 'recognize') formulaPastedUntrustedRef.current = false
            setFormulaInputMode(mode)
          },
          mathFieldRef,
          onUntrustedPaste: () => { formulaPastedUntrustedRef.current = true },
          mathliveReady,
          mathKeyboard,
          onHideKeyboard: () => window.mathVirtualKeyboard?.hide(),
          katexRenderer,
          onInsert: insertFormula,
          normalize: normalizedFormula,
        }}
        tableLibrary={{ open: tableLibraryOpen, editor, onClose: () => setTableLibraryOpen(false) }}
        mathScan={{ open: mathScanOpen, editor, katexRenderer, onClose: () => setMathScanOpen(false) }}
        formulaLibrary={{
          open: libraryOpen,
          onClose: closeFormulaLibrary,
          builtIns: builtInTemplates,
          custom: customTemplates,
          katexRenderer,
          onInsert: (value, type, untrusted) => { insertMath(value, type, untrusted); closeFormulaLibrary() },
          onRemove: removeTemplate,
          adding: newTemplateOpen,
          onAdd: setNewTemplateOpen,
          name: templateName,
          onNameChange: setTemplateName,
          latex: templateLatex,
          onLatexChange: setTemplateLatex,
          type: templateType,
          onTypeChange: setTemplateType,
          onSave: saveTemplate,
        }}
        templates={{
          open: documentTemplatesOpen,
          onClose: () => setDocumentTemplatesOpen(false),
          items: [...builtInDocumentTemplates, ...documentTemplates],
          activeId: activeDocumentTemplateId,
          onApply: applyDocumentTemplate,
          onRemove: removeDocumentTemplate,
          adding: addingDocumentTemplate,
          onAdd: setAddingDocumentTemplate,
          name: documentTemplateName,
          onNameChange: setDocumentTemplateName,
          source: documentTemplateSource,
          onSourceChange: setDocumentTemplateSource,
          onSave: saveDocumentTemplate,
          defaultTemplate: defaultDocumentTemplate,
        }}
        manager={{
          open: managerOpen,
          props: {
            readOnly: summaryMode,
            open: true,
            initialTab: managerContext?.tab || 'appearance',
            initialVersion: managerContext?.version,
            ui: sheetUi.ui,
            onUi: sheetUi.setUi,
            onClose: () => { setManagerOpen(false); setManagerContext(null) },
            workspace,
            title,
            editor: summaryMode ? null : editor,
            theme,
            onTheme: setTheme,
            pdfMode,
            onPdfMode: setPdfMode,
            layoutMemory,
            onLayoutMemory: setLayoutMemory,
            currentTask: summaryMode ? null : { ...activeTask, title, document: editor ? editorSnapshot(editor) : docData, sourceDraft, sourceEdited },
            onRestoreDocument: restoreDocumentCopy,
            settings,
            onSettings: summaryMode ? () => {} : setSettings,
            assets,
            onAssets: summaryMode ? () => {} : updateAssets,
            onSnapshot: snapshotWorkspace,
            onRestore: async id => {
              const backup = await window.desktopAPI.readBackup(id)
              const valid = sanitizeWorkspace(backup)
              if (!valid) throw new Error('Bản khôi phục không hợp lệ.')
              await appendIncoming({ ...backup, ...valid })
            },
            onExport: exportBackupFile,
            onImport: importBackupFile,
            notice: workspaceNotice,
            updates,
            syncStatus,
            onSyncAction: (action, value) => syncActionRef.current(action, value),
          },
        }}
        references={{
          key: referencesDialog ? referencesDialog.tab + '-' + (referencesDialog.editing?.pos ?? 'new') : 'references',
          open: referencesDialog,
          props: {
            open: true,
            initialTab: referencesDialog?.tab,
            editing: referencesDialog?.editing,
            insertionSelection: referencesDialog?.insertionSelection,
            editor,
            settings,
            onSettings: setSettings,
            templateSource: activeDocumentTemplate?.source,
            sourceEdited,
            onClose: closeReferencesDialog,
          },
        }}
        workspace={{
          props: {
            type: workspaceDialogType,
            folderName: activeProject.name,
            frame: workspaceFrame,
            onFrameChange: setWorkspaceFrame,
            templates: [...builtInDocumentTemplates, ...documentTemplates],
            value: workspaceItemName,
            onChange: setWorkspaceItemName,
            onClose: () => { setWorkspaceDialogType(null); setWorkspaceItemName('') },
            onSave: createWorkspaceItem,
          },
        }} />
    </div>
  )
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
