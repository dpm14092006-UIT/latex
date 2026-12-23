import { useCallback, useEffect, useRef, useState } from 'react'
import { Activity, BarChart3, BookOpen, FileCode2, Moon, Palette, Settings, Sparkles, Sun, X } from 'lucide-react'
import ToggleChoice from '../shared/ToggleChoice.jsx'
import AbstractSettings from '../editor/AbstractSettings.jsx'
import UpdatePanel from './UpdatePanel.jsx'
import UsagePanel from './UsagePanel.jsx'
import { AiSettingsPanel } from '../editor/AiAssistant.jsx'
import VersionHistory from '../versions/VersionHistory.jsx'
import { PDF_MODE_OPTIONS } from '../../services/pdf/PdfCompileScheduler.js'

// Settings of the app and of the open document share one window; version history opens alone.
const GROUPS = [
  { label: 'Ứng dụng', tabs: [['appearance', 'Giao diện', Palette], ['ai', 'Trợ lý AI', Sparkles], ['system', 'Cập nhật & hệ thống', Activity], ['usage', 'Mức sử dụng', BarChart3]] },
  { label: 'Tài liệu này', document: true, tabs: [['settings', 'Trang & tác giả', Settings], ['academic', 'Nhãn & chú thích', BookOpen], ['assets', 'Tệp tài nguyên', FileCode2]] },
]
const LABEL = /^[A-Za-z0-9:._-]{1,100}$/

function Row({ label, hint, children }) {
  return <label className="setting-row"><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>
}

function CheckRow({ label, checked, onChange }) {
  return <label className="setting-row is-check"><input type="checkbox" checked={checked} onChange={event => onChange(event.target.checked)} />{label}</label>
}

function AppearanceTab({ theme, onTheme, pdfMode, onPdfMode, layoutMemory, onLayoutMemory }) {
  return <>
    <div className="setting-row"><span>Nền</span><ToggleChoice label="Nền" value={theme} options={[['light', 'Sáng', Sun], ['dark', 'Tối', Moon]]} onChange={onTheme} /></div>
    <Row label="Cập nhật PDF" hint={PDF_MODE_OPTIONS.find(([id]) => id === pdfMode)?.[2]}><select value={pdfMode} onChange={event => onPdfMode(event.target.value)}>{PDF_MODE_OPTIONS.map(([id, text]) => <option key={id} value={id}>{text}</option>)}</select></Row>
    <CheckRow label="Nhớ bố cục (chia đôi, chỉ soạn, LaTeX…) riêng cho từng tài liệu" checked={layoutMemory} onChange={onLayoutMemory} />
  </>
}

function PageTab({ settings, onSettings }) {
  const change = next => onSettings({ ...settings, ...next })
  return <>
    <Row label="Tác giả"><input maxLength={500} value={settings.author} onChange={event => change({ author: event.target.value })} /></Row>
    <Row label="Ngày hiển thị"><input maxLength={100} placeholder="Để trống nếu không in ngày" value={settings.date} onChange={event => change({ date: event.target.value })} /></Row>
    <Row label="Khổ giấy"><select value={settings.paper} onChange={event => change({ paper: event.target.value })}><option value="a4paper">A4</option><option value="letterpaper">Letter</option><option value="a5paper">A5</option></select></Row>
    <Row label="Cỡ chữ"><select value={settings.fontSize} onChange={event => change({ fontSize: Number(event.target.value) })}>{[10, 11, 12].map(size => <option key={size} value={size}>{size} pt</option>)}</select></Row>
    <Row label="Lề trang (mm)"><input type="number" min={10} max={50} step={0.5} value={settings.margin} onChange={event => change({ margin: Number(event.target.value) })} /></Row>
    <Row label="Giãn dòng"><input type="number" min={1} max={2} step={0.1} value={settings.lineSpacing} onChange={event => change({ lineSpacing: Number(event.target.value) })} /></Row>
    <CheckRow label="Đánh số công thức căn giữa" checked={settings.numberedEquations} onChange={numberedEquations => change({ numberedEquations })} />
    <CheckRow label="In mục lục trong PDF" checked={settings.tableOfContents} onChange={tableOfContents => change({ tableOfContents })} />
    <AbstractSettings settings={settings} onSettings={onSettings} />
    <p>Áp dụng cho mẫu bài viết mặc định. Mẫu riêng có thể dùng các biến tác giả, ngày, khổ giấy và lề.</p>
  </>
}

function LabelsTab({ editor, onDone, onMessage }) {
  const [label, setLabel] = useState(''), [reference, setReference] = useState(''), [footnote, setFootnote] = useState('')
  const insert = node => { editor?.chain().focus().insertContent(node).run(); onDone() }
  const attach = () => {
    const type = editor?.isActive('blockMath') ? 'blockMath' : editor?.isActive('heading') ? 'heading' : null
    if (!type) { onMessage('Chọn tiêu đề hoặc công thức căn giữa trong bản thảo trước khi gắn nhãn.'); return }
    editor.chain().focus().updateAttributes(type, { label }).run()
    onMessage(`Đã gắn nhãn ${label}.`)
  }
  return <>
    <Row label="Nhãn cho tiêu đề hoặc công thức đang chọn"><span className="setting-pair"><input value={label} onChange={event => setLabel(event.target.value)} placeholder="eq:result" /><button type="button" disabled={!LABEL.test(label)} onClick={attach}>Gắn nhãn</button></span></Row>
    <Row label="Tham chiếu tới nhãn"><span className="setting-pair"><input value={reference} onChange={event => setReference(event.target.value)} placeholder="eq:result" /><button type="button" disabled={!LABEL.test(reference)} onClick={() => insert({ type: 'crossReference', attrs: { target: reference } })}>Chèn tham chiếu</button></span></Row>
    <Row label="Chú thích chân trang"><span className="setting-pair"><input maxLength={5000} value={footnote} onChange={event => setFootnote(event.target.value)} /><button type="button" disabled={!footnote.trim()} onClick={() => insert({ type: 'footnote', attrs: { text: footnote } })}>Chèn chú thích</button></span></Row>
    <p>Trích dẫn nằm ở menu Chèn, mục Trích dẫn.</p>
  </>
}

function AssetsTab({ assets, onAssets, run }) {
  const input = useRef(null)
  return <>
    <p>Tài nguyên được lưu cùng tài liệu và đưa vào thư mục biên dịch. Dùng đúng tên trong lệnh LaTeX. Tối đa 100 tệp, 10 MB/tệp và 24 MB tổng.</p>
    <div className="studio-manager-actions"><button type="button" onClick={() => input.current.click()}>Thêm tệp tài nguyên</button></div>
    <input ref={input} hidden type="file" multiple accept=".tex,.bib,.bst,.sty,.cls,.png,.jpg,.jpeg,.pdf,.eps,.csv,.txt" onChange={event => { const files = [...event.target.files]; event.target.value = ''; void run(() => onAssets('add', files)) }} />
    {assets.map(asset => <div className="studio-manager-row" key={asset.filename}><code>{asset.filename}</code><button type="button" onClick={() => run(() => onAssets('remove', asset.filename))}>Gỡ tệp</button></div>)}
  </>
}

const PLATFORM_NOTES = {
  win32: 'Bản Windows có sẵn Pandoc; XeLaTeX dùng MiKTeX hoặc TeX Live đã cài trên máy.',
  darwin: 'Bộ cài Mac có sẵn XeLaTeX và Pandoc. Mẫu LaTeX tự thêm có thể cần gói từ MacTeX/TeX Live.',
}

function SystemTab({ updates, run }) {
  const [environment, setEnvironment] = useState(null)
  const [error, setError] = useState('')
  const [checking, setChecking] = useState(true)
  // Looks only: the rest of the window, its close button included, stays usable meanwhile.
  const refresh = useCallback(async () => {
    setChecking(true); setError('')
    try {
      if (window.desktopAPI?.environment) { setEnvironment(await window.desktopAPI.environment()); return }
      const response = await fetch('/api/environment')
      const result = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(result.error || `Không kiểm tra được môi trường (HTTP ${response.status}).`)
      setEnvironment(result)
    } catch (reason) { setError(reason.message || 'Không kiểm tra được môi trường.') } finally { setChecking(false) }
  }, [])
  useEffect(() => { void refresh() }, [refresh])
  const missing = window.desktopAPI?.openHelp ? [['compiler', 'tex', 'Mở trang cài XeLaTeX'], ['word', 'word', 'Mở trang cài Pandoc']].filter(([tool]) => environment?.[tool]?.available === false) : []
  return <>
    {updates?.supported && <UpdatePanel updates={updates} />}
    <section aria-label="Công cụ trên máy">
      <h4>Công cụ trên máy</h4>
      {environment && <dl className="setting-facts">
        <dt>VietLaTeX Studio</dt><dd>{environment.version || 'web'}</dd>
        <dt>XeLaTeX</dt><dd>{environment.compiler?.available ? environment.compiler.version : environment.compiler?.error}</dd>
        <dt>Pandoc</dt><dd>{environment.word?.available ? environment.word.version : environment.word?.error || 'Dùng tính năng Word trong bản desktop.'}</dd>
        <dt>Biên dịch</dt><dd>{environment.compiler?.sandbox === 'docker' ? 'Docker cách ly, không có mạng.' : 'XeLaTeX trên máy này. Chỉ biên dịch mã và mẫu bạn tin cậy.'}</dd>
      </dl>}
      {(checking || error) && <p role="status">{error || 'Đang kiểm tra công cụ trên máy…'}</p>}
      <div className="studio-manager-actions">
        <button type="button" disabled={checking} onClick={refresh}>Kiểm tra môi trường</button>
        {missing.map(([tool, topic, text]) => <button type="button" key={tool} onClick={() => run(() => window.desktopAPI.openHelp(topic))}>{text}</button>)}
      </div>
      <p>{PLATFORM_NOTES[window.desktopAPI?.platform] || 'Chế độ thử giao diện dùng XeLaTeX và Pandoc trên máy đang chạy backend.'}</p>
    </section>
  </>
}

export default function StudioManager({ readOnly = false, initialTab = 'appearance', onClose, onExport, onImport, theme, onTheme, pdfMode, onPdfMode, layoutMemory, onLayoutMemory, settings, onSettings, assets, onAssets, editor, onSnapshot, onRestore, onRestoreDocument, currentTask = null, notice, title, updates, initialVersion }) {
  const history = initialTab === 'backup'
  const [tab, setTab] = useState(initialTab), [busy, setBusy] = useState(false), [message, setMessage] = useState('')
  const run = useCallback(async task => { setBusy(true); setMessage(''); try { const result = await task(); if (typeof result === 'string') setMessage(result) } catch (error) { setMessage(error.message || 'Không thực hiện được thao tác.') } finally { setBusy(false) } }, [])
  const group = GROUPS.find(item => item.tabs.some(([id]) => id === tab))
  const locked = readOnly && Boolean(group?.document)
  const heading = history ? 'Lịch sử phiên bản & sao lưu' : group.tabs.find(([id]) => id === tab)[1]
  return <div className="modal-backdrop studio-manager-backdrop" onMouseDown={event => { if (event.target === event.currentTarget && !busy) onClose() }}>
    <section className="studio-manager" role="dialog" aria-modal="true" aria-labelledby="manager-title" data-single={history || undefined}>
      {!history && <nav aria-label="Cài đặt">
        <h2 id="manager-title">Cài đặt</h2>
        {GROUPS.map(({ label, tabs }) => <div key={label} role="group" aria-label={label}>
          <small aria-hidden="true">{label}</small>
          {tabs.map(([id, text, Icon]) => <button type="button" key={id} aria-pressed={tab === id} onClick={() => { setTab(id); setMessage('') }}><Icon size={16} />{text}</button>)}
        </div>)}
      </nav>}
      <div className="studio-manager-main">
        <header><div>{history ? <h2 id="manager-title">{heading}</h2> : <h3>{heading}</h3>}{group?.document && <p>{title}</p>}</div><button type="button" className="modal-close" aria-label="Đóng" disabled={busy} onClick={onClose}><X size={20} /></button></header>
        <div className="studio-manager-body" aria-busy={busy}>
          {(message || notice) && <p className="studio-notice" role="status">{message || notice}</p>}
          {busy && <p role="status">Đang xử lý…</p>}
          {locked && <p className="studio-notice">Mở tài liệu gốc để sửa thiết lập, tài nguyên hoặc nhãn. Bản tổng hợp dùng thiết lập của tài liệu đầu tiên được chọn.</p>}
          <fieldset disabled={busy || locked}>
            {tab === 'appearance' && <AppearanceTab {...{ theme, onTheme, pdfMode, onPdfMode, layoutMemory, onLayoutMemory }} />}
            {tab === 'ai' && <AiSettingsPanel />}
            {tab === 'system' && <SystemTab updates={updates} run={run} />}
            {tab === 'usage' && <UsagePanel />}
            {tab === 'settings' && <PageTab settings={settings} onSettings={onSettings} />}
            {tab === 'academic' && <LabelsTab editor={editor} onDone={onClose} onMessage={setMessage} />}
            {tab === 'assets' && <AssetsTab assets={assets} onAssets={onAssets} run={run} />}
            {history && <VersionHistory initialVersion={initialVersion} currentTask={readOnly ? null : currentTask} editor={readOnly ? null : editor} run={run} onRestore={onRestore} onRestoreDocument={onRestoreDocument} onExport={onExport} onImport={onImport} onSnapshot={onSnapshot} />}
          </fieldset>
        </div>
      </div>
    </section>
  </div>
}
