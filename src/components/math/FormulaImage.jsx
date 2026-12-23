import { useRef, useState } from 'react'

async function prepareImage(file) {
  if (!file || !['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 8 * 1024 * 1024) throw new Error('Hãy chọn ảnh PNG, JPEG hoặc WebP tối đa 8 MB.')
  const bitmap = await createImageBitmap(file)
  try {
    const scale = Math.min(1, 2048 / Math.max(bitmap.width, bitmap.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(bitmap.width * scale))
    canvas.height = Math.max(1, Math.round(bitmap.height * scale))
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    const src = canvas.toDataURL('image/png')
    if (src.length > 4 * 1024 * 1024 * 4 / 3) throw new Error('Ảnh xem trước vượt 4 MB. Hãy cắt sát công thức.')
    return src
  } finally { bitmap.close() }
}

export default function FormulaImage({ onUse }) {
  const [image, setImage] = useState('')
  const [result, setResult] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const input = useRef(null)
  const choose = async file => {
    if (!file) return
    setImage('')
    setError('')
    setResult('')
    setBusy(true)
    try { setImage(await prepareImage(file)) }
    catch (e) { setError(e.message) }
    finally { setBusy(false) }
  }
  const recognize = async () => {
    setError('')
    setBusy(true)
    try {
      const value = await window.desktopAPI.ai.formulaImage({ consent: true, data: image.split(',')[1] })
      setResult(value)
    } catch (e) { setError(e.message) }
    finally { setBusy(false) }
  }
  return <details className="dialog-more">
    <summary>Nhận diện công thức từ ảnh</summary>
    <p className="studio-dialog-note">Ảnh chỉ rời máy khi bạn bấm “Gửi ảnh tới Gemini”: toàn bộ ảnh xem trước được gửi tới Google bằng API key của bạn và có thể mất phí. Hãy cắt bỏ thông tin nhạy cảm trước khi chọn ảnh.</p>
    <input ref={input} hidden type="file" accept="image/png,image/jpeg,image/webp" onChange={e => { void choose(e.target.files?.[0]); e.target.value = '' }} />
    {image && <img src={image} alt="Ảnh công thức sẽ gửi" />}
    <div className="dialog-actions">
      <button type="button" className="sheet-outline" disabled={busy} onClick={() => input.current.click()}>Chọn ảnh công thức</button>
      {image && <button type="button" className="sheet-outline" disabled={busy} onClick={recognize}>{busy ? 'Đang nhận diện…' : 'Gửi ảnh tới Gemini'}</button>}
    </div>
    {error && <p className="dialog-error" role="alert">{error}</p>}
    {result && <>
      <textarea className="field" aria-label="LaTeX từ ảnh" value={result} maxLength={12000} onChange={e => setResult(e.target.value)} />
      <div className="dialog-actions">
        <button type="button" className="sheet-outline" disabled={busy || !result.trim()} onClick={() => onUse(result.trim())}>Dùng kết quả trong ô công thức</button>
        <span className="studio-dialog-note">AI có thể nhận sai ký hiệu, hãy so lại với ảnh.</span>
      </div>
    </>}
  </details>
}
