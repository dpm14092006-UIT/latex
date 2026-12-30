# Nhập, xuất và công cụ học thuật · 0.11.0

Rà mã giao diện và đường xử lý trên Windows. Kiểm thử `tests/unit/{exchange,citations}` cùng `tests/electron/integrations/{zotero,gemini}.test.cjs` đạt 91/91. Hai tích hợp dùng mô phỏng. Chưa đo độ chính xác trên kho PDF quét, thư viện Zotero thật hay ảnh gửi tới Gemini.

| Luồng đã có | Giới hạn cần phân biệt |
|---|---|
| [Tệp](../../src/editor/FileActions.js) nhập DOCX, PDF, XLSX, Markdown, TEX, ZIP dự án và VLS. [Tải xuống](../../src/main.jsx) xuất PDF, DOCX, Markdown, ZIP LaTeX và VLS. | ZIP LaTeX dùng cho biên dịch, VLS dùng cho sao lưu cả workspace. Xuất XLSX hoặc TEX riêng là tùy chọn mở rộng. |
| [Nhập PDF](../../src/services/exchange/PdfImport.js) giới hạn 50 MiB và 1.000 trang. [Bộ đọc Rust](../../rust/app/src/pdf_reader.rs) có tiến độ, hủy và chuyển sang lớp chữ khi thiếu engine. | PDF scan thiếu lớp chữ cần engine. Khi chuyển sang chữ, không bảo đảm giữ công thức, ảnh và bảng. Cần kiểm các trang khổ lớn vì bước cắt hình dựng toàn trang ở tỷ lệ 3. |
| [Word nhập](../../src/services/exchange/WordImport.js) và [xuất](../../src/services/exchange/WordExport.js) dùng Pandoc trên desktop. Nhập có cảnh báo phần bỏ qua. | Không đảm bảo bố cục Word giữ nguyên. Tham chiếu chéo xuất dưới dạng tên nhãn. Kiểm thử AST khác kiểm DOCX thật trong `tests/integration/word-roundtrip-regressions.mjs`. |
| [Excel](../../src/services/exchange/ExcelDocument.js) lấy các sheet hiện, chuyển thành bảng, dùng kết quả công thức đã lưu. | Không tính lại công thức, ô gộp giữ giá trị đầu. Đã sửa giới hạn 256 cột và 10.000 ô để chỉ đếm các cột hiển thị. Kiểm thử Chromium 3/3 đạt trong `tests/integration/excel-document.test.mjs`. |
| [Trích dẫn](../../src/components/citations/ReferencesDialog.jsx) nhận BibTeX, RIS, CSL JSON, DOI và văn bản, có quét và sửa. [Zotero](../../src/components/citations/ZoteroPicker.jsx) có bộ sưu tập, nhãn và cache. | Cần thử Local API thật, mất kết nối và đối chiếu metadata trước khi đóng ACAD-08. |
| [Nhận diện ảnh công thức](../../src/components/math/FormulaImage.jsx) cho xem trước, gửi sau thao tác xác nhận, sửa rồi chèn kết quả. | Luồng Gemini gửi ảnh ra ngoài. Bộ đọc PDF và nhận diện công thức khi gõ là hai đường khác. ACAD-09 còn thiếu số đo nhiều công thức trên ảnh thực. |

**Trùng đường vào.** Tệp → Mới và Tệp → Nhập dùng chung `importMenuItems`. Đây là hai vị trí gọi cùng xử lý. Giữ nguyên giao diện. Dán bảng từ clipboard qua [SpreadsheetPaste](../../src/editor/SpreadsheetPaste.js) không thay thế việc đọc nhiều sheet XLSX.
