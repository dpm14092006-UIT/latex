import { lazy, Suspense, useState } from 'react'
import { AlertCircle, CircleCheck, Copy, FileCode2, RotateCcw } from 'lucide-react'
import CompileIssue from '../pdf/CompileIssue.jsx'
const SourceEditor = lazy(() => import('./SourceEditor.jsx'))

export default function LatexSourcePane({ sourceOnly = false, readOnly = false, effectiveLatex, sourceEdited, sourceSyncStatus, onChange, onReset, identity, errorLine, issue, onIssue, onSourceReady }) {
  const [copyState, setCopyState] = useState('Sao chép')
  const [fileMessage, setFileMessage] = useState(null)
  const copy = async () => {
    try { await navigator.clipboard.writeText(effectiveLatex); setCopyState('Đã sao chép') }
    catch { setCopyState('Không thể sao chép') }
  }
  const lineCount = effectiveLatex.split(/\r?\n/).length

  return (
    <section className="flex h-full min-h-0 w-full flex-col overflow-hidden" aria-label="Chỉnh sửa mã LaTeX">
      <div className="studio-panel-head">
        <div className="studio-panel-title">
          <strong>LaTeX</strong>
          <span className="studio-panel-meta">{lineCount} dòng</span>
          <span className="studio-panel-status" data-tone={sourceEdited ? 'busy' : 'ready'} role="status">{sourceEdited ? 'Source riêng' : 'Đồng bộ bản thảo'}</span>
        </div>
        <div className="studio-panel-actions">
          <button type="button" className="btn btn--sm btn--icon" onClick={copy} title={copyState === 'Sao chép' ? 'Sao chép mã LaTeX' : copyState} aria-label="Sao chép mã LaTeX"><Copy size={13} /></button>
          {!sourceOnly && <button type="button" className="btn btn--sm btn--icon" onClick={() => { setFileMessage(null); setCopyState('Sao chép'); onReset() }} disabled={!sourceEdited} title="Khôi phục source tạo từ bản thảo" aria-label="Khôi phục source"><RotateCcw size={13} /></button>}
        </div>
      </div>

      {issue && <CompileIssue text={issue} line={errorLine} onOpen={onIssue} />}
      <Suspense fallback={<p className="studio-panel-bar" role="status">Đang tải trình sửa LaTeX…</p>}><SourceEditor onReady={onSourceReady} readOnly={readOnly} value={effectiveLatex} onChange={value => { setCopyState('Sao chép'); setFileMessage(null); onChange(value) }} onLimitError={text => setFileMessage({ kind: 'error', text })} identity={identity} errorLine={errorLine} /></Suspense>

      {(sourceSyncStatus?.kind !== 'idle' || fileMessage || copyState !== 'Sao chép') && <div className="studio-panel-foot">
        {sourceSyncStatus?.kind !== 'idle' && <span role={sourceSyncStatus.kind === 'error' ? 'alert' : 'status'} aria-live="polite" data-tone={sourceSyncStatus.kind === 'error' ? 'error' : sourceSyncStatus.kind === 'ready' ? 'ready' : 'busy'}>
          {sourceSyncStatus.kind === 'error' ? <AlertCircle size={12} /> : sourceSyncStatus.kind === 'pending' ? <FileCode2 size={12} /> : <CircleCheck size={12} />}
          {sourceSyncStatus.text}
        </span>}
        {(fileMessage || copyState !== 'Sao chép') && <span role={fileMessage?.kind === 'error' ? 'alert' : 'status'} aria-live="polite">
          {fileMessage?.kind === 'error' ? <AlertCircle size={12} /> : <CircleCheck size={12} />}
          {fileMessage?.text || copyState}
        </span>}
      </div>}
    </section>
  )
}
