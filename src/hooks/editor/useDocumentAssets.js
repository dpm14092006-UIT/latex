import { useRef, useState } from 'react'
import { ImageEncoder } from '../../services/images/ImageEncoder.js'
import { base64ByteLength, bytesToBase64, validateAssetFileBatch, validateAssets } from '../../services/workspace/ProjectAssets.js'
import { imageSource, storeFiles } from '../../services/workspace/StoredFiles.js'
import { MAX_DOCUMENT_IMAGES, MAX_TOTAL_DOCUMENT_IMAGE_BYTES } from '../../services/document/DocumentLimits.js'
import { imageStats } from '../../services/document/DocumentHeadings.js'
import { editorSnapshot } from '../workspace/useWorkspacePersistence.js'

export function useDocumentAssets({
  initialAssets, editor, summaryModeRef, editorTaskIdRef, imageCountRef,
  compileAssetsRef, settings, setSourceTrusted, setImageError, setImageFocusVersion,
}) {
  const [assets, setAssets] = useState(() => initialAssets || [])
  const assetsRef = useRef(assets)
  assetsRef.current = assets
  const uploadInputRef = useRef(null)
  const imageInsertPositionRef = useRef(null)
  const imageEncoderRef = useRef(null)
  if (!imageEncoderRef.current) imageEncoderRef.current = new ImageEncoder()

  const requestImage = () => {
    imageInsertPositionRef.current = editor?.state.selection.to ?? null
    uploadInputRef.current?.click()
  }

  const insertImageFile = async event => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file || !editor) return
    setImageError('')
    if (!file.type.startsWith('image/')) { setImageError('Hãy chọn một tệp hình ảnh.'); return }
    if (file.size > 15 * 1024 * 1024) { setImageError('Ảnh gốc vượt quá 15 MB. Hãy chọn ảnh nhỏ hơn.'); return }
    if (imageCountRef.current >= MAX_DOCUMENT_IMAGES) { setImageError(`Mỗi tài liệu có thể lưu tối đa ${MAX_DOCUMENT_IMAGES} ảnh.`); return }
    const taskId = editorTaskIdRef.current
    try {
      const encoded = await imageEncoderRef.current.encode(file)
      const { src } = await storeFiles({ src: encoded })
      // Encoding is async: the saved position belongs to the document that was open when the image was chosen.
      if (editor.isDestroyed || summaryModeRef.current || editorTaskIdRef.current !== taskId) {
        imageInsertPositionRef.current = null
        setImageError('Ảnh chưa được chèn vì tài liệu đã thay đổi trong lúc xử lý ảnh. Hãy chọn lại ảnh.')
        return
      }
      const latest = imageStats(editorSnapshot(editor))
      if (latest.count >= MAX_DOCUMENT_IMAGES) { setImageError(`Mỗi tài liệu có thể lưu tối đa ${MAX_DOCUMENT_IMAGES} ảnh.`); return }
      const image = imageSource(src)
      if (!image) throw new Error('Định dạng ảnh sau khi chuyển đổi không được hỗ trợ.')
      if (latest.storedBytes + base64ByteLength(image.data) > MAX_TOTAL_DOCUMENT_IMAGE_BYTES) { setImageError('Ảnh vượt quá dung lượng lưu trên máy. Hãy xóa bớt ảnh trong tài liệu.'); return }
      const position = Math.min(imageInsertPositionRef.current ?? editor.state.selection.to, editor.state.doc.content.size)
      const inserted = editor.chain().focus().insertContentAt(position, { type: 'imageBlock', attrs: { src, alt: file.name, filename: file.name } }).run()
      if (!inserted) throw new Error('Không thể chèn ảnh vào vị trí hiện tại.')
      setImageFocusVersion(version => version + 1)
      imageInsertPositionRef.current = null
    } catch (error) { setImageError(error.message || 'Không thể chèn ảnh.') }
  }

  const updateAssets = async (action, value) => {
    if (action === 'remove') { setAssets(current => current.filter(asset => asset.filename !== value)); return }
    if (!value.length) return
    const budgetIncoming = settings.bibliography.trim()
      ? value.filter(file => file.name.toLowerCase() !== 'references.bib')
      : value
    validateAssetFileBatch(budgetIncoming, compileAssetsRef.current)
    const incoming = []
    for (const file of value) incoming.push({ filename: file.name, data: bytesToBase64(new Uint8Array(await file.arrayBuffer())) })
    const stored = await storeFiles(incoming)
    setAssets(validateAssets([...assetsRef.current, ...stored]))
    setSourceTrusted(false)
    return `Đã thêm ${incoming.length} tệp. Xác nhận tin cậy trước khi biên dịch tài nguyên mới.`
  }

  return { assets, setAssets, uploadInputRef, requestImage, insertImageFile, updateAssets }
}
