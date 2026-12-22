# Mức sử dụng tính năng

Ứng dụng đếm số lần bạn dùng từng tính năng để biết cái nào đáng giữ, cái nào nên bỏ. Mở ở **Trợ giúp → Mức sử dụng tính năng** hoặc **Cài đặt → Mức sử dụng**.

- **Đã dùng** xếp theo số lần, kèm ngày dùng gần nhất. Bấm **Chưa dùng** để xem các tính năng chưa đụng tới.
- **Sao chép số liệu** chép cả bảng dưới dạng văn bản, dán được vào Excel.
- **Đếm lại từ đầu** xóa số liệu cũ sau khi bạn xác nhận.

## Đếm những gì

Mỗi lần bấm nút, chọn mục trong menu, dùng phím tắt, chạy lệnh trong Ctrl + K hoặc chèn nhanh bằng dấu “/” được tính một lần, nếu thao tác đó có trong danh mục tính năng. Mở **Soi** hoặc **Đối chiếu** được tính, tắt đi thì không.

Máy chỉ lưu mã tính năng, số lần và thời điểm dùng gần nhất. Không lưu tên tài liệu, tên thư mục hay nội dung, và không gửi số liệu đi đâu. Số liệu không nằm trong gói sao lưu và không đồng bộ sang máy khác.

## Giới hạn

- Số liệu bắt đầu từ phiên bản có tính năng này. Vài ngày đầu chưa đủ để kết luận.
- Số lần là số lần bấm, kể cả khi bạn hủy ở bước sau.
- Tính năng chạy tự động, như tự lưu hoặc tự cập nhật PDF, không được đếm.

## Dành cho người sửa mã

Danh mục nằm ở `src/services/usage/UsageCatalog.js` và khớp theo tên nút. Khi đổi tên nút hoặc thêm tính năng, sửa danh mục cùng lúc; `tests/unit/usage/usage-meter.test.mjs` báo lỗi nếu một tên không còn trong mã nguồn.
