# Soạn và kiểm tra dự án nhiều chương

Trong bản thảo, mở bảng lệnh bằng Ctrl + K hoặc nút tìm lệnh. Gõ vài từ trong tên lệnh để lọc.

## Bắt đầu dự án

Gõ **Tạo dự án nhiều chương** rồi chọn Khóa luận tốt nghiệp, Đồ án chuyên ngành, Báo cáo thí nghiệm hoặc Giáo trình toán học. Ứng dụng tạo thư mục mới, mỗi chương nằm trong một tài liệu. Nếu trùng tên, thư mục mới được đánh số riêng. Các dàn ý dùng mẫu báo cáo nghiên cứu chung. Hãy đối chiếu quy định của trường trước khi nộp.

Chọn **Bản tổng hợp** để xem toàn bộ. Có thể đổi thứ tự chương hoặc loại một chương khỏi bản tổng hợp bằng chức năng sắp xếp tab. Khi có mã LaTeX chỉnh riêng, hãy kiểm tra bản thảo trước khi tổng hợp.

## Kiểm tra trước khi xuất

Gõ **Kiểm tra dự án**. Lệnh rà soát cấu trúc và hiển thị số từ ước tính, hình, bảng và công thức theo chương. Nhấn một dòng có tên chương để mở chương đó. Danh sách hiện tối đa 300 mục đầu.

- Kiểm tra trích dẫn thiếu nguồn, nguồn chưa được dùng trong bản thảo, nhãn tham chiếu, tiêu đề nhảy cấp và chú thích hình, bảng.
- Gợi ý một số cụm từ tiếng Việt dễ viết sai, từ lặp, khoảng trắng, dấu câu, viết hoa sau dấu câu và khoảng cách với đơn vị đo. Các quy tắc chạy trên máy và có thể báo nhầm. Chúng không tự sửa văn bản.
- Tìm các dấu TODO hoặc FIXME viết trực tiếp trong tài liệu. Bình luận riêng được quản lý ở lệnh TODO.
- Không tính chương bị loại hoặc mã LaTeX riêng vào thống kê bản thảo. Cần biên dịch PDF để kiểm tra hiển thị, lề và phân trang.

## Tìm và thay thế

Gõ **Tìm và thay thế toàn dự án**. Chọn một chương hoặc toàn dự án, nhập từ và nội dung thay thế, sau đó bấm **Xem trước**. Ô thay thế trống có nghĩa là xóa. Chỉ bấm áp dụng sau khi xem số kết quả. **Hoàn tác lần thay thế cuối** hoạt động trong khi hộp thoại còn mở và dữ liệu chưa thay đổi.

Phạm vi toàn dự án bao gồm chương ngoài bản tổng hợp. Tìm văn bản theo chuỗi nguyên văn trong từng đoạn cùng định dạng. Bỏ qua liên kết, mã và công thức. Tối đa 10.000 kết quả, hiện 150 vị trí đầu. Khi đang đồng bộ, dùng AI, xem bản tổng hợp hoặc chỉnh mã riêng, chỉ có thể tìm.

Bật **Tìm công thức và mã LaTeX** để tra cứu theo công thức hoặc theo dòng trong mã riêng, không thay thế hàng loạt.

## Bình luận và lịch sử

Chọn tối đa 1.000 ký tự văn bản trong cùng một đoạn rồi tìm **TODO** để ghi chú, đánh dấu việc đã giải quyết hoặc mở lại. Có thể thêm ghi chú không gắn với đoạn. Nếu vị trí gốc không còn rõ, ứng dụng tránh nhảy nhầm đến đoạn khác.

Ghi chú được lưu riêng theo tài liệu trên máy này. Chúng không đi theo bản sao lưu, thiết bị đồng bộ hoặc tệp xuất. Xóa các ghi chú không cần giữ trước khi xóa tài liệu.

Trong **Tệp → Lịch sử phiên bản** trên desktop, chọn một bản lưu, rồi chọn **So với** để đối chiếu với bản hiện tại hoặc một bản lưu khác. Khi khôi phục, kiểm tra bản đã chọn bên trái.

## Trao đổi dữ liệu

- **Zotero** — Xuất thư viện dạng CSL JSON. Trong phần nhập tài liệu tham khảo, chọn tệp .json hoặc dán nội dung. Nhập cục bộ các trường phổ biến, tạo khóa BibTeX, kiểm tra DOI trùng. Một số trường đặc thù có thể bị giản lược.
- **Excel** — Sao chép vùng ít nhất hai hàng và hai cột, dán vào đoạn văn. Dữ liệu phân cột bằng tab sẽ được chuyển thành bảng. Nếu ứng dụng bảng tính gửi bảng HTML, trình soạn thảo dùng luồng dán HTML hiện có. Không nhập trực tiếp tệp .xlsx.
- **Markdown** — Dùng menu Tệp trên desktop để nhập hoặc tải xuống .md. Pandoc chạy cục bộ. Tiêu đề, tác giả và ngày được ghi ở khối `---` đầu tệp và đọc lại khi nhập; khối có mục khác được giữ nguyên thành văn bản. Ảnh ngoài giữ phần mô tả và đường dẫn. Bố cục trang, kiểu chữ, cấp tiêu đề và ngắt trang có thể thay đổi. Giữ bản gốc hoặc sao lưu .vls.
- **Word** — Đợi chuyển đổi LaTeX hoàn tất trước khi xuất. Nếu xuất hiện cảnh báo giản lược, kiểm tra nội dung trong bản thảo. Khôi phục mã LaTeX dự phòng tạo một tài liệu riêng ngoài bản tổng hợp.
