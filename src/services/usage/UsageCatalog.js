// Features the usage meter counts. A control is matched by its fixed name, so
// titles, folder names and document text can never reach the stored numbers.
//   names      control names, without a trailing "…", "(…)" or " · …" part
//   shortcuts  ids from KeyboardShortcuts.js
//   selector   CSS selector for controls whose name varies or is shared
//              (aria-pressed="false" counts turning a view on, not off)
export const USAGE_FEATURES = [
  { id: 'heading', group: 'Viết', label: 'Tiêu đề và kiểu đoạn', names: ['Tiêu đề 1', 'Tiêu đề 2', 'Tiêu đề 3', 'Đoạn văn', 'Đoạn'], shortcuts: ['heading-1', 'heading-2', 'heading-3', 'paragraph'], selector: '#editor-paragraph-style' },
  { id: 'emphasis', group: 'Viết', label: 'In đậm, in nghiêng, gạch chân', names: ['In đậm', 'In nghiêng', 'Gạch chân'], shortcuts: ['bold', 'italic', 'underline'] },
  { id: 'strike', group: 'Viết', label: 'Gạch ngang', names: ['Gạch ngang'], shortcuts: ['strike'] },
  { id: 'script', group: 'Viết', label: 'Chỉ số trên, chỉ số dưới', names: ['Chỉ số trên', 'Chỉ số dưới'], shortcuts: ['superscript', 'subscript'] },
  { id: 'text-color', group: 'Viết', label: 'Màu chữ', names: ['Màu chữ'] },
  { id: 'highlight', group: 'Viết', label: 'Tô sáng', names: ['Tô sáng'] },
  { id: 'font-size', group: 'Viết', label: 'Cỡ chữ phần đang chọn', selector: '#editor-font-size, [aria-label="Cỡ chữ phần đang chọn"]' },
  { id: 'clear-format', group: 'Viết', label: 'Xóa định dạng', names: ['Xóa định dạng'], shortcuts: ['clear-format'] },
  { id: 'format-painter', group: 'Viết', label: 'Sao chép định dạng', names: ['Sao chép định dạng'] },
  { id: 'align', group: 'Viết', label: 'Căn lề đoạn', names: ['Căn trái', 'Căn giữa', 'Căn phải', 'Căn đều hai bên'], shortcuts: ['align-left', 'align-center', 'align-right', 'align-justify'] },
  { id: 'list', group: 'Viết', label: 'Danh sách', names: ['Danh sách', 'Danh sách đánh số'], shortcuts: ['bullet-list', 'ordered-list'] },
  { id: 'blockquote', group: 'Viết', label: 'Khối trích dẫn', names: ['Khối trích dẫn'] },
  { id: 'code-block', group: 'Viết', label: 'Khối mã', names: ['Khối mã'] },
  { id: 'link', group: 'Viết', label: 'Liên kết', names: ['Liên kết'], shortcuts: ['link'] },
  { id: 'page-break', group: 'Viết', label: 'Ngắt trang', names: ['Ngắt trang'], shortcuts: ['page-break'] },
  { id: 'horizontal-rule', group: 'Viết', label: 'Đường kẻ ngang', names: ['Đường kẻ ngang'] },
  { id: 'date', group: 'Viết', label: 'Chèn ngày hôm nay', names: ['Ngày hôm nay'] },
  { id: 'symbols', group: 'Viết', label: 'Ký tự đặc biệt', names: ['Chèn ký tự đặc biệt', 'Ký hiệu đặc biệt'] },
  { id: 'undo', group: 'Viết', label: 'Hoàn tác, làm lại', names: ['Hoàn tác', 'Làm lại'], shortcuts: ['undo', 'redo'] },
  { id: 'find', group: 'Viết', label: 'Tìm, thay thế trong tài liệu', names: ['Tìm', 'Tìm và thay thế'], shortcuts: ['find', 'replace'] },
  { id: 'slash', group: 'Viết', label: 'Gõ “/” để chèn nhanh' },

  { id: 'formula', group: 'Công thức', label: 'Chèn công thức', names: ['Chèn công thức toán học', 'Chèn công thức', 'Công thức'], shortcuts: ['formula'] },
  { id: 'formula-latex', group: 'Công thức', label: 'Nhập công thức bằng LaTeX', names: ['LaTeX'] },
  { id: 'formula-plain', group: 'Công thức', label: 'Nhập công thức kiểu gõ thường', names: ['Gõ thường'] },
  { id: 'formula-image', group: 'Công thức', label: 'Nhận diện công thức từ ảnh', names: ['Gửi ảnh tới Gemini'] },
  { id: 'formula-library', group: 'Công thức', label: 'Thư viện công thức', names: ['Thư viện công thức'] },
  { id: 'scan-math', group: 'Công thức', label: 'Quét công thức trong bản thảo', names: ['Quét công thức và gợi ý LaTeX'] },
  { id: 'symbol-catalog', group: 'Công thức', label: 'Tải danh mục ký hiệu toán', names: ['Tải danh mục ký hiệu'] },

  { id: 'table', group: 'Bảng và ảnh', label: 'Chèn bảng', names: ['Chèn bảng', 'Bảng 3 × 3', '2 hàng × 2 cột', '3 hàng × 3 cột', '4 hàng × 4 cột', '5 hàng × 3 cột'] },
  { id: 'table-library', group: 'Bảng và ảnh', label: 'Thư viện và kiểu bảng', names: ['Bảng từ thư viện mẫu', 'Từ thư viện bảng', 'Bảng từ thư viện', 'Kiểu bảng'] },
  { id: 'table-edit', group: 'Bảng và ảnh', label: 'Sửa hàng, cột, ô', names: ['Hàng tiêu đề', 'Thêm hàng phía trên', 'Thêm hàng phía dưới', 'Thêm cột bên trái', 'Thêm cột bên phải', 'Gộp ô', 'Tách ô', 'Xóa hàng', 'Xóa cột', 'Xóa bảng'] },
  { id: 'image', group: 'Bảng và ảnh', label: 'Chèn hình ảnh', names: ['Chèn hình ảnh', 'Hình ảnh'] },

  { id: 'citation', group: 'Trích dẫn', label: 'Chèn trích dẫn', names: ['Chèn trích dẫn', 'Trích dẫn'], shortcuts: ['citation'] },
  { id: 'references', group: 'Trích dẫn', label: 'Danh mục tài liệu tham khảo', names: ['Tài liệu tham khảo', 'Danh mục tài liệu tham khảo', 'Tài liệu tham khảo và trích dẫn'] },
  { id: 'reference-import', group: 'Trích dẫn', label: 'Thêm nguồn từ DOI, BibTeX hoặc tệp', names: ['Thêm vào danh mục', 'Nhập tệp .bib / .txt / .ris / .json'] },
  { id: 'zotero', group: 'Trích dẫn', label: 'Nhập từ Zotero', names: ['Nhập từ Zotero trên máy'] },
  { id: 'scan-citations', group: 'Trích dẫn', label: 'Quét trích dẫn chưa liên kết', names: ['Quét trích dẫn chưa liên kết', 'Quét trích dẫn chưa liên kết REF', 'Quét trích dẫn'] },
  { id: 'cross-reference', group: 'Trích dẫn', label: 'Nhãn và tham chiếu chéo', names: ['Gắn nhãn', 'Chèn tham chiếu'] },
  { id: 'footnote', group: 'Trích dẫn', label: 'Chú thích chân trang', names: ['Chèn chú thích', 'Chú thích chân trang'] },

  { id: 'new-document', group: 'Tệp', label: 'Tạo tài liệu', names: ['Tài liệu mới', 'Tạo tài liệu mới', 'Bắt đầu viết', 'Tài liệu mới trong thư mục'] },
  { id: 'new-folder', group: 'Tệp', label: 'Tạo thư mục', names: ['Thư mục mới', 'Tạo thư mục mới'] },
  { id: 'cv', group: 'Tệp', label: 'Mở khu quản lý CV', names: ['Quản lý CV'], selector: '[data-testid="stream-cv"]' },
  { id: 'cv-master', group: 'Tệp', label: 'Thêm CV gốc', names: ['Tạo CV gốc'] },
  { id: 'cv-version', group: 'Tệp', label: 'Tạo bản CV theo vị trí', names: ['Tạo bản'] },
  { id: 'outline-project', group: 'Tệp', label: 'Tạo dự án nhiều chương', names: ['Tạo dự án nhiều chương'] },
  { id: 'summary', group: 'Tệp', label: 'Bản tổng hợp nhiều chương', selector: '[data-testid="open-summary"], .mono-tree-summary' },
  { id: 'templates', group: 'Tệp', label: 'Mẫu tài liệu', names: ['Mẫu tài liệu', 'Thư viện mẫu'] },
  { id: 'page-settings', group: 'Tệp', label: 'Thiết lập trang và tác giả', names: ['Thiết lập trang và tác giả', 'Trang & tác giả', 'Trang & lề'] },
  { id: 'assets', group: 'Tệp', label: 'Tệp tài nguyên', names: ['Tệp tài nguyên'] },
  { id: 'import-word', group: 'Tệp', label: 'Nhập Word hoặc PDF', names: ['Nhập Word hoặc PDF'] },
  { id: 'import-excel', group: 'Tệp', label: 'Nhập Excel', names: ['Nhập Excel'] },
  { id: 'import-markdown', group: 'Tệp', label: 'Nhập Markdown', names: ['Nhập Markdown'] },
  { id: 'import-latex', group: 'Tệp', label: 'Nhập LaTeX', names: ['Nhập dự án LaTeX', 'Mở tệp LaTeX'] },
  { id: 'export-pdf', group: 'Tệp', label: 'Xuất PDF', names: ['Xuất PDF', 'PDF'] },
  { id: 'export-word', group: 'Tệp', label: 'Xuất Word', names: ['Word'] },
  { id: 'export-markdown', group: 'Tệp', label: 'Xuất Markdown', names: ['Markdown'] },
  { id: 'export-latex', group: 'Tệp', label: 'Xuất LaTeX kèm ảnh', names: ['LaTeX kèm ảnh'] },
  { id: 'backup', group: 'Tệp', label: 'Gói sao lưu và bản lưu thủ công', names: ['Gói sao lưu toàn bộ', 'Tải gói sao lưu .vls', 'Mở gói sao lưu', 'Nhập gói sao lưu', 'Tạo bản lưu ngay'] },
  { id: 'history', group: 'Tệp', label: 'Xem lịch sử phiên bản', names: ['Lịch sử phiên bản', 'Lịch sử'] },
  { id: 'restore', group: 'Tệp', label: 'Khôi phục từ phiên bản cũ', names: ['Khôi phục thành bản sao', 'Khôi phục phần này', 'Khôi phục toàn bộ không gian làm việc'] },
  { id: 'save', group: 'Tệp', label: 'Lưu ngay', names: ['Lưu ngay', 'Lưu ngay trên máy'], shortcuts: ['save'] },

  { id: 'view-source', group: 'Xem', label: 'Mở mã LaTeX', names: ['Mã LaTeX', 'Chuyển sang mã LaTeX'] },
  { id: 'view-pdf', group: 'Xem', label: 'Xem bản in PDF', names: ['Bản in PDF', 'Chỉ PDF', 'Xem bản in PDF', 'Mở bản in'] },
  { id: 'view-split', group: 'Xem', label: 'Chia đôi, đối chiếu với PDF', names: ['Chia đôi soạn | PDF'], selector: '[data-testid="layout-split"][aria-pressed="false"]' },
  { id: 'lens', group: 'Xem', label: 'Soi mã hoặc bản in trên trang', names: ['Soi mã LaTeX', 'Soi bản in', 'Soi mã LaTeX của khối này', 'Soi khối này trên bản in', 'Soi bản in trên trang'], selector: '[data-testid="lens"][aria-pressed="false"]' },
  { id: 'pdf-update', group: 'Xem', label: 'Cập nhật PDF bằng tay', names: ['Cập nhật PDF ngay'] },
  { id: 'pdf-jump', group: 'Xem', label: 'Nhảy giữa bản thảo và PDF', names: ['Xem đoạn đang soạn trong PDF', 'Đưa bản thảo tới trang đang xem trong PDF'] },
  { id: 'pdf-window', group: 'Xem', label: 'PDF ở cửa sổ riêng', names: ['PDF ở cửa sổ riêng', 'Mở PDF ở thẻ mới'] },
  { id: 'document-frame', group: 'Xem', label: 'Khung tài liệu', names: ['Khung tài liệu', 'Khung tài liệu: cấu trúc, trang và lề'] },
  { id: 'focus', group: 'Xem', label: 'Chế độ tập trung', names: ['Chế độ tập trung'] },
  { id: 'theme', group: 'Xem', label: 'Đổi nền sáng, tối', names: ['Nền sáng', 'Nền tối', 'Dùng nền sáng', 'Dùng nền tối', 'Chuyển sang nền sáng', 'Chuyển sang nền tối'] },
  { id: 'classic-ui', group: 'Xem', label: 'Đổi giữa giao diện mới và bản cũ', selector: '.toggle-choice[aria-label="Giao diện"]' },

  { id: 'spellcheck', group: 'Công cụ', label: 'Mở danh sách chính tả', names: ['Chính tả'], selector: '[data-testid="rail-spell"]' },
  { id: 'spelling-fix', group: 'Công cụ', label: 'Sửa theo gợi ý chính tả', selector: '.spellcheck-suggestions button' },
  { id: 'dictionary', group: 'Công cụ', label: 'Thêm từ vào từ điển', names: ['Thêm vào từ điển', 'Thêm từ'] },
  { id: 'ai', group: 'Công cụ', label: 'Mở trợ lý AI', names: ['Trợ lý AI', 'Nhờ AI'] },
  { id: 'ai-send', group: 'Công cụ', label: 'Gửi yêu cầu tới Gemini', names: ['Gửi tới Gemini'] },
  { id: 'notes', group: 'Công cụ', label: 'Bình luận và việc cần làm', names: ['Bình luận và việc cần làm', 'Ghi chú'] },
  { id: 'project-review', group: 'Công cụ', label: 'Kiểm tra dự án trước khi xuất', names: ['Kiểm tra dự án trước khi xuất'] },
  { id: 'project-search', group: 'Công cụ', label: 'Tìm và thay thế toàn dự án', names: ['Tìm và thay thế toàn dự án'] },
  { id: 'abbreviations', group: 'Công cụ', label: 'Tải danh mục từ viết tắt', names: ['Tải danh mục LaTeX'] },
  { id: 'commands', group: 'Công cụ', label: 'Tìm lệnh (Ctrl+K)', names: ['Mở tìm lệnh'], shortcuts: ['commands'] },
  { id: 'shortcuts', group: 'Công cụ', label: 'Bảng phím tắt', names: ['Phím tắt', 'Phím tắt bàn phím'], shortcuts: ['help'] },
  { id: 'settings', group: 'Công cụ', label: 'Cài đặt', names: ['Cài đặt', 'Cài đặt, sao lưu và tài liệu'] },
]

const byName = new Map(USAGE_FEATURES.flatMap(feature => (feature.names || []).map(name => [name, feature.id])))
const byShortcut = new Map(USAGE_FEATURES.flatMap(feature => (feature.shortcuts || []).map(id => [id, feature.id])))

/** Feature id for a control's visible name, or null when it is not in the catalogue. */
export function featureForName(name) {
  const text = String(name ?? '').replace(/\s+/gu, ' ').trim()
  const plain = text.split(' · ')[0].replace(/…$/u, '').replace(/ \([^()]*\)$/u, '')
  return byName.get(plain) ?? null
}

export const featureForShortcut = id => byShortcut.get(id) ?? null
