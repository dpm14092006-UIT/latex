import { useRef, useState } from 'react'
import { formatSize, historyTime } from '../../services/workspace/HistoryTime.js'
import { VersionName } from './VersionTools.jsx'

/** Backups of the whole workspace: every folder and document, not only the open one. */
export default function WorkspaceBackups({ desktop, backups, labels, run, onLabel, onPin, onRestore, onExport, onImport, onSnapshot }) {
  const [opened, setOpened] = useState('')
  const input = useRef(null)
  return <section className="history-backups" aria-labelledby="version-backup-title">
    <h3 id="version-backup-title">Sao lưu toàn bộ</h3>
    <p>Gói .vls chứa toàn bộ thư mục, tài liệu, ghi chú, công thức, mẫu và tài nguyên. Nhập hoặc khôi phục sẽ thêm bản sao thành thư mục mới.</p>
    <div className="studio-manager-actions">
      <button type="button" onClick={() => run(onExport)}>Tải gói sao lưu .vls</button>
      <button type="button" onClick={() => input.current.click()}>Nhập gói sao lưu</button>
      {desktop && <button type="button" onClick={onSnapshot}>Tạo bản lưu ngay</button>}
    </div>
    <input ref={input} hidden type="file" accept=".vls,.zip" onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (file) void run(() => onImport(file)) }} />
    {!desktop ? <p>Lịch sử phiên bản chỉ có trong app trên máy, không có ở chế độ thử giao diện này. Gói .vls vẫn dùng được.</p> : <>
      <h3>Bản lưu trên máy này</h3>
      <p>App tự lưu trước khi ghi đè, cách nhau ít nhất hai phút, và giữ 15 bản mới nhất, thêm bản cuối của 12 giờ và 14 ngày làm việc gần nhất. Bản ghim nằm ngoài giới hạn đó và chiếm dung lượng đến khi bỏ ghim.</p>
      {!backups.length && <p>Chưa có bản lưu nào.</p>}
      <ul aria-label="Bản lưu trên máy">
        {backups.map(backup => <li key={backup.id}>
          <button type="button" className="history-backup" aria-expanded={opened === backup.id} onClick={() => setOpened(opened === backup.id ? '' : backup.id)}>
            <strong>{labels[backup.id] || historyTime(backup.createdAt)}</strong>
            <small>{[labels[backup.id] && historyTime(backup.createdAt), backup.pinned && 'Đã ghim', backup.size > 0 && formatSize(backup.size)].filter(Boolean).join(' · ')}</small>
          </button>
          {opened === backup.id && <div className="history-backup-tools">
            <VersionName label={labels[backup.id] || ''} onSave={value => onLabel(backup.id, value)} />
            <div className="studio-manager-actions">
              <button type="button" onClick={() => run(async () => { await onRestore(backup.id); return 'Đã mở bản khôi phục thành thư mục mới.' })}>Khôi phục toàn bộ không gian làm việc</button>
              {onPin && <button type="button" onClick={() => onPin(backup)}>{backup.pinned ? 'Bỏ ghim bản lưu' : 'Ghim bản lưu'}</button>}
            </div>
          </div>}
        </li>)}
      </ul>
    </>}
  </section>
}
