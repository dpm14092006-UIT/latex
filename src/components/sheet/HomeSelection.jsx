import { useState } from 'react'
import { ChevronDown, Folder } from 'lucide-react'
import PopoverMenu from '../shared/PopoverMenu.jsx'

/** Replaces the title row of the shelf while several documents are being chosen. */
export default function HomeSelection({ chosen, total, projects, onAll, onBulk, onClose }) {
  const [asking, setAsking] = useState(false)
  const none = !chosen.length
  const act = (action, target) => { onBulk(action, chosen.map(({ project, task }) => ({ projectId: project.id, taskId: task.id })), target); onClose() }
  const folders = projects.filter(project => chosen.some(row => row.project !== project))
  return <div className="home-filter home-selection" role="toolbar" aria-label="Thao tác với các tài liệu đã chọn">
    {asking && !none
      ? <><p role="alert"><strong>Xóa {chosen.length} tài liệu?</strong> Ứng dụng tự tạo bản sao lưu trước khi xóa.</p>
        <button type="button" className="sheet-outline" autoFocus onClick={() => setAsking(false)}>Hủy</button>
        <button type="button" className="sheet-outline is-danger" onClick={() => act('delete-task')}>Xóa {chosen.length} tài liệu</button></>
      : <><h1 role="status">{none ? 'Chọn tài liệu' : `Đã chọn ${chosen.length}`}</h1>
        <button type="button" className="sheet-action" onClick={() => onAll(chosen.length < total)}>{total && chosen.length === total ? 'Bỏ chọn tất cả' : 'Chọn tất cả'}</button>
        <span className="home-space" />
        <button type="button" className="sheet-action" disabled={none} onClick={() => act('duplicate-task')}>Tạo bản sao</button>
        {projects.length > 1 && !none && <PopoverMenu className="sheet-action" label="Chuyển các tài liệu đã chọn đến thư mục" title="Chuyển đến thư mục" align="end" items={folders.map(project => ({ label: project.name, Icon: Folder, run: () => act('move-task', project.id) }))}>Chuyển đến<ChevronDown size={14} /></PopoverMenu>}
        <button type="button" className="sheet-action is-danger" disabled={none} onClick={() => setAsking(true)}>Xóa</button>
        <button type="button" className="sheet-outline" onClick={onClose}>Xong</button></>}
  </div>
}
