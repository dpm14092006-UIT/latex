import { useEffect, useRef, useState } from 'react'
import { builtInDocumentTemplates, textIn } from '../../services/latex/DocumentSerializer.js'
import { sanitizeDocumentTemplates, sanitizeFormulaTemplates } from '../../services/document/DocumentData.js'
import { normalizeFormulaInput } from '../../services/math/MathInput.js'
import { editorSnapshot } from '../workspace/useWorkspacePersistence.js'

export function useTemplateActions({
  store, restoredWorkspace, activeTask, editor, docData, setDocData,
  sourceEdited, sourceDraft, sourceEditedRef, setSourceEdited, setSourceDraftBackup,
  setSourceTrusted, assets, setImageError, docSnapshotVersionRef, docSnapshotTimerRef,
  createTemplateId,
}) {
  const [newTemplateOpen, setNewTemplateOpen] = useState(false)
  const [templateName, setTemplateName] = useState('')
  const [templateLatex, setTemplateLatex] = useState('')
  const [templateType, setTemplateType] = useState('block')
  const [documentTemplates, setDocumentTemplates] = useState(() => sanitizeDocumentTemplates(restoredWorkspace?.documentTemplates ?? store.readJson('latex-document-templates', [])))
  const [activeDocumentTemplateId, setActiveDocumentTemplateId] = useState(() => activeTask.activeDocumentTemplateId)
  const activeDocumentTemplateIdRef = useRef(activeDocumentTemplateId)
  activeDocumentTemplateIdRef.current = activeDocumentTemplateId
  const [documentTemplatesOpen, setDocumentTemplatesOpen] = useState(false)
  const [addingDocumentTemplate, setAddingDocumentTemplate] = useState(false)
  const [documentTemplateName, setDocumentTemplateName] = useState('')
  const [documentTemplateSource, setDocumentTemplateSource] = useState('')
  const [customTemplates, setCustomTemplates] = useState(() => sanitizeFormulaTemplates(restoredWorkspace?.customTemplates ?? store.readJson('latex-custom-templates', [])))

  const activeDocumentTemplate = builtInDocumentTemplates.find(item => item.id === activeDocumentTemplateId)
    || documentTemplates.find(item => item.id === activeDocumentTemplateId)

  useEffect(() => {
    if (activeDocumentTemplateId && ![...builtInDocumentTemplates, ...documentTemplates].some(item => item.id === activeDocumentTemplateId)) setActiveDocumentTemplateId('')
  }, [activeDocumentTemplateId, documentTemplates])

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

  const removeTemplate = id => {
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
      const currentDocument = editor ? editorSnapshot(editor) : docData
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

  return {
    newTemplateOpen, setNewTemplateOpen, templateName, setTemplateName, templateLatex, setTemplateLatex, templateType, setTemplateType,
    documentTemplates, setDocumentTemplates, activeDocumentTemplateId, setActiveDocumentTemplateId, activeDocumentTemplate,
    documentTemplatesOpen, setDocumentTemplatesOpen, addingDocumentTemplate, setAddingDocumentTemplate,
    documentTemplateName, setDocumentTemplateName, documentTemplateSource, setDocumentTemplateSource,
    customTemplates, setCustomTemplates,
    saveTemplate, removeTemplate, applyDocumentTemplate, saveDocumentTemplate, removeDocumentTemplate,
  }
}
