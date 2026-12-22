# Viet LaTeX Studio 0.8.0

Bản thử nghiệm cục bộ. Bố cục làm việc hiện tại được giữ nguyên.

## Dữ liệu cần lưu ý khi nâng cấp

Ghi chú mới và đoạn trích được lưu cùng tài liệu trong gói .vls và đi theo đồng bộ nếu dự án đã ghép máy. Nếu có ghi chú riêng từ bản cũ, chỉ chọn gộp trong TODO khi bạn đồng ý đưa chúng vào dự án. Giữ cả hai thiết bị ở phiên bản mới khi dùng tính năng này.

Trong lịch sử phiên bản, chọn Ghim bản lưu để giữ một mốc ngoài 15 bản gần nhất. Hãy kiểm tra dung lượng ổ đĩa nếu ghim nhiều tài liệu có ảnh.

## Công cụ soạn thảo

- Ctrl + K mở tìm và thay thế. Chế độ regex hỗ trợ biểu thức JavaScript cho phần văn bản, giới hạn 4 giây. Chuỗi thay thế là văn bản nguyên văn.
- Trong ngăn Chính tả, chọn Tiếng Việt để dùng từ điển ngoại tuyến. Tên riêng, thuật ngữ hoặc lỗi ngữ nghĩa vẫn cần người viết xác nhận.
- Khi cập nhật PDF, cảnh báo quá khổ từ XeLaTeX cho biết mức vượt theo pt và ước tính vị trí trong mã. Cần đối chiếu với PDF thực tế.
- Tệp → Nhập → Nhập Excel đọc các trang tính hiển thị của tệp .xlsx. Không tính lại công thức.
- Trên desktop, có thể nhập nguồn từ Zotero trên máy sau khi bật Local API.
- Trong hộp công thức, xem trước ảnh và chọn gửi tới Gemini khi muốn nhận diện LaTeX. Cần khóa API và kết nối mạng. Ảnh gửi ra bên ngoài có thể phát sinh phí.

Xem [hướng dẫn công cụ](../guides/PROJECT-TOOLS.md) để biết giới hạn và cách dùng.

## Khôi phục và rà soát

- Ứng dụng giữ thêm nhật ký chỉnh sửa trên máy để lấy lại nội dung sau bản lưu gần nhất khi tệp chính hỏng.
- Trong lịch sử phiên bản có thể khôi phục riêng một chương hoặc đoạn, xem trước và hoàn tác.
- Danh mục ký hiệu toán học cho phép gán ý nghĩa và xuất LaTeX.
- Bấm một cảnh báo tràn lề trong khung PDF để mở đúng dòng mã LaTeX. Cập nhật PDF trước nếu bản thảo đã đổi.
