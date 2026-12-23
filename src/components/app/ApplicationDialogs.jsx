import { lazy, Suspense } from 'react'
import KeyboardShortcutsDialog from './KeyboardShortcutsDialog.jsx'
import { DocumentTemplatesDialog, FormulaDialog, FormulaLibraryDialog, WorkspaceDialog } from '../editor/DocumentDialogs.jsx'

// Rarely opened dialogs load on first open, keeping them out of the startup bundle.
const CommandPalette = lazy(() => import('./CommandPalette.jsx'))
const MathSuggestionDialog = lazy(() => import('../math/MathSuggestionDialog.jsx'))
const TableLibrary = lazy(() => import('../editor/TableLibrary.jsx'))
const StudioManager = lazy(() => import('./StudioManager.jsx'))
const ReferenceDialogs = lazy(() => import('../editor/ReferenceDialogs.jsx'))
const ReferencesDialog = lazy(() => import('../citations/ReferencesDialog.jsx'))

/** Dialogs that belong to the application shell, kept out of its workspace layout. */
export default function ApplicationDialogs({ command, shortcuts, formula, tableLibrary, mathScan, formulaLibrary, templates, manager, references, crossReference, workspace }) {
  return <>
    {command.open && <Suspense fallback={null}><CommandPalette commands={command.items} tool={command.tool} onClose={command.onClose} projectTools={command.projectTools} /></Suspense>}
    {shortcuts.open && <KeyboardShortcutsDialog onClose={shortcuts.onClose} />}

    <FormulaDialog
      editing={formula.editing}
      inlineOnly={formula.inlineOnly}
      open={formula.open}
      onClose={formula.onClose}
      formula={formula.value}
      onFormulaChange={formula.onChange}
      insertError={formula.insertError}
      formulaType={formula.type}
      onFormulaTypeChange={formula.onTypeChange}
      inputMode={formula.inputMode}
      onInputModeChange={formula.onInputModeChange}
      mathFieldRef={formula.mathFieldRef}
      onUntrustedPaste={formula.onUntrustedPaste}
      mathliveReady={formula.mathliveReady}
      mathKeyboard={formula.mathKeyboard}
      onHideKeyboard={formula.onHideKeyboard}
      onInsert={formula.onInsert}
      normalizeFormula={formula.normalize} />

    {tableLibrary.open && tableLibrary.editor && <Suspense fallback={null}><TableLibrary editor={tableLibrary.editor} onClose={tableLibrary.onClose} /></Suspense>}
    {mathScan.open && mathScan.editor && <Suspense fallback={null}><MathSuggestionDialog editor={mathScan.editor} onClose={mathScan.onClose} /></Suspense>}
    <FormulaLibraryDialog
      open={formulaLibrary.open}
      onClose={formulaLibrary.onClose}
      builtInTemplates={formulaLibrary.builtIns}
      customTemplates={formulaLibrary.custom}
      onInsert={formulaLibrary.onInsert}
      onRemove={formulaLibrary.onRemove}
      adding={formulaLibrary.adding}
      onAdd={formulaLibrary.onAdd}
      name={formulaLibrary.name}
      onNameChange={formulaLibrary.onNameChange}
      latex={formulaLibrary.latex}
      onLatexChange={formulaLibrary.onLatexChange}
      type={formulaLibrary.type}
      onTypeChange={formulaLibrary.onTypeChange}
      onSave={formulaLibrary.onSave} />
    <DocumentTemplatesDialog
      open={templates.open}
      onClose={templates.onClose}
      templates={templates.items}
      activeId={templates.activeId}
      onApply={templates.onApply}
      onRemove={templates.onRemove}
      adding={templates.adding}
      onAdd={templates.onAdd}
      name={templates.name}
      onNameChange={templates.onNameChange}
      source={templates.source}
      onSourceChange={templates.onSourceChange}
      onSave={templates.onSave}
      defaultTemplate={templates.defaultTemplate} />

    {manager.open && <Suspense fallback={null}><StudioManager {...manager.props} /></Suspense>}
    {references.open && <Suspense fallback={null}><ReferencesDialog key={references.key} {...references.props} /></Suspense>}
    {crossReference && <Suspense fallback={null}><ReferenceDialogs {...crossReference} /></Suspense>}
    <WorkspaceDialog {...workspace.props} />
  </>
}
