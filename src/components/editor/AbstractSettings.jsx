import ToggleChoice from '../shared/ToggleChoice.jsx'
export default function AbstractSettings({ settings, onSettings }) {
  return <section className="studio-abstract-settings" aria-label="Thiết lập Abstract">
    <label className="studio-checkbox"><input type="checkbox" checked={settings.abstractEnabled === true} onChange={event => onSettings({ ...settings, abstractEnabled: event.target.checked })} />Thêm Abstract vào tài liệu</label>
    {settings.abstractEnabled && <>
      <div className="toggle-choice-row"><span>Tiêu đề phần tóm tắt</span><ToggleChoice label="Tiêu đề phần tóm tắt" value={settings.abstractTitle || 'Abstract'} options={[['Abstract', 'Abstract'], ['Tóm tắt', 'Tóm tắt']]} onChange={abstractTitle => onSettings({ ...settings, abstractTitle })} /></div>
      <label>Nội dung Abstract<textarea className="field" rows={7} maxLength={20000} value={settings.abstract || ''} onChange={event => onSettings({ ...settings, abstract: event.target.value })} placeholder="Mục tiêu, phương pháp, kết quả và đóng góp. Có thể bổ sung sau khi tạo tài liệu." /></label>
      <p className="studio-dialog-note">Tiêu đề luôn căn giữa, in đậm; nội dung căn đều hai bên. Abstract nằm sau tiêu đề, tác giả và ngày, trước mục lục và nội dung chính.</p>
    </>}
  </section>
}
