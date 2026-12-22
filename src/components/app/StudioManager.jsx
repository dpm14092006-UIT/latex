import ToggleChoice from '../shared/ToggleChoice.jsx'
import { PDF_MODE_OPTIONS } from '../../services/pdf/PdfCompileScheduler.js'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Activity, BarChart3, BookOpen, FileCode2, History, Moon, Palette, RefreshCw, Settings, Sparkles, Sun, X } from 'lucide-react'
import AbstractSettings from '../editor/AbstractSettings.jsx'
import ProjectSyncPanel from '../sync/ProjectSyncPanel.jsx'
import LanSyncPanel from '../sync/LanSyncPanel.jsx'
import UpdatePanel from './UpdatePanel.jsx'
import UsagePanel from './UsagePanel.jsx'
import { AiSettingsPanel } from '../editor/AiAssistant.jsx'
import VersionHistory from '../versions/VersionHistory.jsx'

// Three dialogs share this shell: app settings, the open document's setup, and version history.
// The sync tab shows only when the desktop app exposes sync (paused by default).
const GROUPS = {
  settings: { title: 'Cài đặt', tabs: [['appearance', 'Giao diện', Palette], ['ai', 'Trợ lý AI', Sparkles], ...(globalThis.window?.desktopAPI?.exchangeSync ? [['sync', 'Đồng bộ', RefreshCw]] : []), ['system', 'Cập nhật & hệ thống', Activity], ['usage', 'Mức sử dụng', BarChart3]] },
  document: { title: 'Thiết lập tài liệu', tabs: [['settings', 'Trang & tác giả', Settings], ['academic', 'Nhãn & chú thích', BookOpen], ['assets', 'Tệp tài nguyên', FileCode2]] },
  history: { title: 'Lịch sử phiên bản & sao lưu', tabs: [['backup', 'Phiên bản đã lưu', History]] },
}
const groupOf = tab => Object.keys(GROUPS).find(key => GROUPS[key].tabs.some(([id]) => id === tab)) || 'settings'
export default function StudioManager({ readOnly = false, open, initialTab = 'appearance', onClose, workspace, onExport, onImport, theme, onTheme, pdfMode, onPdfMode, layoutMemory, onLayoutMemory, settings, onSettings, assets, onAssets, editor, onSnapshot, onRestore, onRestoreDocument, currentTask = null, notice, title, syncStatus, onSyncAction, updates, ui, onUi, initialVersion }) {
  const unified = ui === 'sheet' && groupOf(initialTab) !== 'history'
  const group = unified ? { title: 'Cài đặt', tabs: [...GROUPS.settings.tabs, ...GROUPS.document.tabs] } : GROUPS[groupOf(initialTab)]
  const [tab, setTab] = useState(group.tabs.some(([id]) => id === initialTab) ? initialTab : group.tabs[0][0]), [busy, setBusy] = useState(false), [message, setMessage] = useState('')
  const [environment, setEnvironment] = useState(null)
  const [label, setLabel] = useState(''), [reference, setReference] = useState(''), [footnote, setFootnote] = useState('')
  const assetsInput = useRef(null)
  const run = useCallback(async task => { setBusy(true); setMessage(''); try { const result = await task(); if (typeof result === 'string') setMessage(result) } catch (error) { setMessage(error.message || 'Không thực hiện được thao tác.') } finally { setBusy(false) } }, [])
  const refreshEnvironment = useCallback(() => run(async () => {
    if (window.desktopAPI?.environment) {
      setEnvironment(await window.desktopAPI.environment())
      return
    }
    const response = await fetch('/api/environment')
    const result = await response.json().catch(() => ({}))
    if (!response.ok) throw new Error(result.error || `Không kiểm tra được môi trường (HTTP ${response.status}).`)
    setEnvironment(result)
  }), [run])
  useEffect(() => { if (open && tab === 'system') void refreshEnvironment() }, [open, tab, refreshEnvironment])
  if (!open) return null
  const insert = node => { editor?.chain().focus().insertContent(node).run(); onClose() }
  return <div className="modal-backdrop studio-manager-backdrop" onMouseDown={event => { if (event.target === event.currentTarget && !busy) onClose() }}>
    <section className="studio-manager" role="dialog" aria-modal="true" aria-labelledby="manager-title">
      <header><div><h2 id="manager-title">{group.title}</h2>{groupOf(tab) === 'document' && <p>{title}</p>}</div><button type="button" className="modal-close" aria-label="Đóng" disabled={busy} onClick={onClose}><X size={20} /></button></header>
      {group.tabs.length > 1 && <nav aria-label={group.title}>{group.tabs.map(([id, text, Icon]) => <button type="button" key={id} aria-pressed={tab === id} onClick={() => setTab(id)}><Icon size={15} />{text}</button>)}</nav>}
      <div className="studio-manager-body" aria-busy={busy}>
        {(message || notice) && <p className="studio-notice" role="status">{message || notice}</p>}
        {busy && <p role="status">Đang xử lý…</p>}
        {readOnly && ['settings', 'assets', 'academic'].includes(tab) && <p className="studio-notice">Mở tài liệu gốc để sửa thiết lập, tài nguyên hoặc nhãn. Bản tổng hợp dùng thiết lập của tài liệu đầu tiên được chọn.</p>}
        <fieldset disabled={busy || (readOnly && ['settings', 'assets', 'academic'].includes(tab))}>
        {tab === 'ai' && <AiSettingsPanel />}
        {tab === 'usage' && <UsagePanel />}
        {tab === 'sync' && <><ProjectSyncPanel status={syncStatus} workspace={workspace} onAction={onSyncAction} /><details open={Boolean(syncStatus?.mode && syncStatus.mode !== 'off')}><summary>Đồng bộ LAN toàn workspace</summary><LanSyncPanel status={syncStatus} onAction={onSyncAction} /></details></>}
        {tab === 'appearance' && <div className="studio-settings-grid">
          <div className="toggle-choice-row"><span>Giao diện</span><ToggleChoice label="Giao diện" value={ui} options={[['sheet', 'Mới'], ['classic', 'Bản cũ']]} onChange={onUi} /></div>
          <div className="toggle-choice-row"><span>Nền</span><ToggleChoice label="Nền" value={theme} options={[['light', 'Sáng', Sun], ['dark', 'Tối', Moon]]} onChange={onTheme} /></div>
          <label>Cập nhật PDF<select value={pdfMode} onChange={event => onPdfMode(event.target.value)}>{PDF_MODE_OPTIONS.map(([id, text]) => <option key={id} value={id}>{text}</option>)}</select></label>
          <label className="studio-checkbox"><input type="checkbox" checked={layoutMemory} onChange={event => onLayoutMemory(event.target.checked)} />Nhớ bố cục (chia đôi, chỉ soạn, LaTeX…) riêng cho từng tài liệu</label>
          <p>Mở app sẽ vào thẳng tài liệu bạn sửa gần nhất. {unified ? 'Bấm ← Tài liệu ở góc trên bên trái' : 'Bấm ← trên thanh tiêu đề'} để về danh sách tài liệu.</p>
        </div>}
        {tab === 'backup' && <VersionHistory initialVersion={initialVersion} currentTask={readOnly ? null : currentTask} editor={readOnly ? null : editor} run={run} onRestore={onRestore} onRestoreDocument={onRestoreDocument} onExport={onExport} onImport={onImport} onSnapshot={onSnapshot} />}
        {tab === 'settings' && <><p>Áp dụng thiết lập trang cho mẫu bài viết mặc định. Mẫu riêng có thể dùng các biến tác giả, ngày, khổ giấy và lề.</p><div className="studio-settings-grid">
          <label>Tác giả<input maxLength={500} value={settings.author} onChange={event => onSettings({ ...settings, author: event.target.value })} /></label>
          <label>Ngày hiển thị<input maxLength={100} placeholder="Để trống nếu không in ngày" value={settings.date} onChange={event => onSettings({ ...settings, date: event.target.value })} /></label>
          <label>Khổ giấy<select value={settings.paper} onChange={event => onSettings({ ...settings, paper: event.target.value })}><option value="a4paper">A4</option><option value="letterpaper">Letter</option><option value="a5paper">A5</option></select></label>
          <label>Cỡ chữ<select value={settings.fontSize} onChange={event => onSettings({ ...settings, fontSize: Number(event.target.value) })}>{[10, 11, 12].map(size => <option key={size} value={size}>{size} pt</option>)}</select></label>
          <label>Lề trang (mm)<input type="number" min={10} max={50} step={0.5} value={settings.margin} onChange={event => onSettings({ ...settings, margin: Number(event.target.value) })} /></label>
          <label>Giãn dòng<input type="number" min={1} max={2} step={0.1} value={settings.lineSpacing} onChange={event => onSettings({ ...settings, lineSpacing: Number(event.target.value) })} /></label>
          <label className="studio-checkbox"><input type="checkbox" checked={settings.numberedEquations} onChange={event => onSettings({ ...settings, numberedEquations: event.target.checked })} />Đánh số công thức căn giữa</label>
          <label className="studio-checkbox"><input type="checkbox" checked={settings.tableOfContents} onChange={event => onSettings({ ...settings, tableOfContents: event.target.checked })} />In mục lục trong PDF</label>
        </div><AbstractSettings settings={settings} onSettings={onSettings} /></>}
        {tab === 'assets' && <><p>Tài nguyên được lưu cùng tài liệu và đưa vào thư mục biên dịch. Dùng đúng tên trong lệnh LaTeX. Tối đa 100 tệp, 10 MB/tệp và 24 MB tổng.</p><button type="button" onClick={() => assetsInput.current.click()}>Thêm tệp tài nguyên</button><input ref={assetsInput} hidden type="file" multiple accept=".tex,.bib,.bst,.sty,.cls,.png,.jpg,.jpeg,.pdf,.eps,.csv,.txt" onChange={event => { const files = [...event.target.files]; event.target.value = ''; void run(() => onAssets('add', files)) }} />{assets.map(asset => <div className="studio-manager-row" key={asset.filename}><code>{asset.filename}</code><button type="button" onClick={() => run(() => onAssets('remove', asset.filename))}>Gỡ tệp</button></div>)}</>}
        {tab === 'academic' && <>
          <p>Đặt nhãn cho tiêu đề hoặc công thức đang chọn, rồi chèn tham chiếu tới nhãn đó. Trích dẫn nằm ở Chèn → Trích dẫn.</p>
          <div className="studio-settings-grid">
          <label>Nhãn tiêu đề hoặc công thức đang chọn<input value={label} onChange={event => setLabel(event.target.value)} placeholder="eq:result" /><button type="button" disabled={!/^[A-Za-z0-9:._-]{1,100}$/.test(label)} onClick={() => { const type = editor?.isActive('blockMath') ? 'blockMath' : editor?.isActive('heading') ? 'heading' : null; if (!type) { setMessage('Chọn tiêu đề hoặc công thức căn giữa trong bản thảo trước khi gắn nhãn.'); return } editor.chain().focus().updateAttributes(type, { label }).run(); setMessage(`Đã gắn nhãn ${label}.`) }}>Gắn nhãn</button></label>
          <label>Nhãn cần tham chiếu<input value={reference} onChange={event => setReference(event.target.value)} placeholder="eq:result" /><button type="button" disabled={!/^[A-Za-z0-9:._-]{1,100}$/.test(reference)} onClick={() => insert({ type: 'crossReference', attrs: { target: reference } })}>Chèn tham chiếu</button></label>
          <label>Chú thích chân trang<input maxLength={5000} value={footnote} onChange={event => setFootnote(event.target.value)} /><button type="button" disabled={!footnote.trim()} onClick={() => insert({ type: 'footnote', attrs: { text: footnote } })}>Chèn chú thích</button></label></div>
        </>}
        {tab === 'system' && <>{updates?.supported && <UpdatePanel updates={updates} />}<div className="studio-manager-actions"><button type="button" onClick={refreshEnvironment}>Kiểm tra môi trường</button></div>{environment && <><p>VietLaTeX Studio {environment.version || 'web'}</p><p>XeLaTeX: {environment.compiler?.available ? environment.compiler.version : environment.compiler?.error}</p><p>Pandoc / Word: {environment.word?.available ? environment.word.version : environment.word?.error || 'Dùng tính năng Word trong bản desktop.'}</p><p>Chế độ biên dịch: {environment.compiler?.sandbox === 'docker' ? 'Docker cách ly, không có mạng.' : 'XeLaTeX cục bộ — chỉ biên dịch source và template bạn tin cậy.'}</p></>}<p>{window.desktopAPI?.platform === 'win32' ? 'Bản Windows có sẵn Pandoc; XeLaTeX dùng MiKTeX hoặc TeX Live đã cài trên máy.' : window.desktopAPI?.platform === 'darwin' ? 'Bộ cài Mac có sẵn XeLaTeX và Pandoc. Mẫu LaTeX tự thêm có thể cần gói từ MacTeX/TeX Live.' : 'Bản trình duyệt dùng XeLaTeX và Pandoc trên máy đang chạy backend.'}</p>{window.desktopAPI?.openHelp && (environment?.compiler?.available === false || environment?.word?.available === false) && <div className="studio-manager-actions">{environment?.compiler?.available === false && <button type="button" onClick={() => run(() => window.desktopAPI.openHelp('tex'))}>Mở trang cài XeLaTeX</button>}{environment?.word?.available === false && <button type="button" onClick={() => run(() => window.desktopAPI.openHelp('word'))}>Mở trang cài Pandoc</button>}</div>}</>}
        </fieldset>
      </div>
    </section>
  </div>
}
