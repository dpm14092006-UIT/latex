import CommandPalette from './CommandPalette.jsx'
import KeyboardShortcutsDialog from './KeyboardShortcutsDialog.jsx'
import { DocumentTemplatesDialog, FormulaDialog, FormulaLibraryDialog, WorkspaceDialog } from './DocumentDialogs.jsx'
import MathSuggestionDialog from './MathSuggestionDialog.jsx'
import TableLibrary from './TableLibrary.jsx'
import StudioManager from './StudioManager.jsx'
import ReferencesDialog from './ReferencesDialog.jsx'

/** Dialogs that belong to the application shell, kept out of its workspace layout. */
export default function ApplicationDialogs({ command, shortcuts, formula, tableLibrary, mathScan, formulaLibrary, templates, manager, references, workspace }) {
  return <>
    {command.open && <CommandPalette commands={command.items} onClose={command.onClose}
      notesContext={command.notesContext}
      projectTools={command.projectTools} />}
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
      katexRenderer={formula.katexRenderer}
      onInsert={formula.onInsert}
      normalizeFormula={formula.normalize} />

    {tableLibrary.open && tableLibrary.editor && <TableLibrary editor={tableLibrary.editor} onClose={tableLibrary.onClose} />}
    {mathScan.open && mathScan.editor && <MathSuggestionDialog editor={mathScan.editor} katexRenderer={mathScan.katexRenderer} onClose={mathScan.onClose} />}
    <FormulaLibraryDialog
      open={formulaLibrary.open}
      onClose={formulaLibrary.onClose}
      builtInTemplates={formulaLibrary.builtIns}
      customTemplates={formulaLibrary.custom}
      katexRenderer={formulaLibrary.katexRenderer}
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

    {manager.open && <StudioManager {...manager.props} />}
    {references.open && <ReferencesDialog key={references.key} {...references.props} />}
    <WorkspaceDialog {...workspace.props} />
  </>
}
