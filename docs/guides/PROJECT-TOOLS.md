# Soạn và kiểm tra dự án nhiều chương

Các công cụ này nằm trong menu **Công cụ**. Cũng có thể mở bảng lệnh bằng Ctrl + K hoặc nút tìm lệnh rồi gõ vài từ trong tên lệnh, không cần dấu; phím mũi tên chọn dòng, Enter chạy.

## Bắt đầu dự án

Gõ **Tạo dự án nhiều chương** rồi chọn Khóa luận tốt nghiệp, Đồ án chuyên ngành, Báo cáo thí nghiệm hoặc Giáo trình toán học. Ứng dụng tạo thư mục mới, mỗi chương nằm trong một tài liệu. Nếu trùng tên, thư mục mới được đánh số riêng. Các dàn ý dùng mẫu báo cáo nghiên cứu chung. Hãy đối chiếu quy định của trường trước khi nộp.

Chọn **Bản tổng hợp** để xem toàn bộ. Có thể đổi thứ tự chương hoặc loại một chương khỏi bản tổng hợp bằng chức năng sắp xếp tab. Khi có mã LaTeX chỉnh riêng, hãy kiểm tra bản thảo trước khi tổng hợp.

## Kiểm tra trước khi xuất

Gõ **Kiểm tra dự án**. Lệnh rà soát cấu trúc và hiển thị số từ ước tính, hình, bảng và công thức theo chương. Nhấn một dòng có tên chương để đến đoạn, bảng hoặc khối chứa cảnh báo. Danh sách hiện tối đa 300 mục đầu.

- Kiểm tra trích dẫn thiếu nguồn, nguồn chưa được dùng trong bản thảo, nhãn tham chiếu, tiêu đề nhảy cấp và chú thích hình, bảng.
- Gợi ý một số cụm từ tiếng Việt dễ viết sai, từ lặp, khoảng trắng, dấu câu, viết hoa sau dấu câu và khoảng cách với đơn vị đo. Các quy tắc chạy trên máy và có thể báo nhầm. Chúng không tự sửa văn bản.
- Tìm các dấu TODO hoặc FIXME viết trực tiếp trong tài liệu. Ghi chú riêng nằm ở lệnh **Ghi chú và việc cần làm**.
- Không tính chương bị loại hoặc mã LaTeX riêng vào thống kê bản thảo. Cần biên dịch PDF để kiểm tra hiển thị, lề và phân trang.

## Tìm và thay thế

Gõ **Tìm và thay thế toàn dự án**. Chọn một chương hoặc toàn dự án, nhập từ và nội dung thay thế, sau đó bấm **Xem trước**. Ô thay thế trống có nghĩa là xóa. Chỉ bấm áp dụng sau khi xem số kết quả. **Hoàn tác lần thay thế cuối** hoạt động trong khi hộp thoại còn mở và dữ liệu chưa thay đổi.

Phạm vi toàn dự án bao gồm chương ngoài bản tổng hợp. Bấm kết quả để mở đúng vị trí và chọn cụm từ. Có thể tìm xuyên qua chữ đậm, nghiêng và chữ thường trong cùng đoạn. Nội dung thay thế kế thừa định dạng ký tự đầu của cụm. Bỏ qua liên kết, mã và công thức. Tối đa 10.000 kết quả, hiện 50 vị trí mỗi trang. Khi đang dùng AI, xem bản tổng hợp hoặc chỉnh mã riêng, chỉ có thể tìm.

Bật **Bỏ qua dấu tiếng Việt** để tìm cả “Đại học” khi gõ “dai hoc”. Có thể kết hợp với **Phân biệt hoa thường**. Chế độ **Biểu thức chính quy (regex)** luôn dùng mẫu bạn nhập và giữ nguyên văn bản thay thế, gồm cả ký tự như `$1`.

Bật **Tìm công thức và mã LaTeX** để tra cứu theo công thức hoặc theo dòng trong mã riêng, không thay thế hàng loạt. Bấm kết quả để chọn công thức hoặc phần khớp trên dòng mã.

## Ghi chú và lịch sử

Chọn tối đa 1.000 ký tự văn bản trong cùng một đoạn rồi mở **Công cụ → Ghi chú và việc cần làm** (hoặc tìm **TODO**). Ngăn bên phải cho ghi chú, đánh dấu việc đã giải quyết hoặc mở lại trong lúc vẫn soạn thảo. Có thể thêm ghi chú không gắn với đoạn. Nếu vị trí gốc không còn rõ, ứng dụng tránh nhảy nhầm đến đoạn khác.

Ghi chú mới và trích đoạn đi theo bản sao lưu .vls. Ghi chú cục bộ cũ chỉ được đưa vào dự án khi bạn chọn gộp trong ngăn này. PDF, Word và LaTeX không chứa ghi chú. Dùng **Sao lưu ghi chú** và **Nhập ghi chú** trong menu **⋯** của ngăn để chuyển riêng. Tệp JSON không mã hóa, có cả đoạn trích và ngữ cảnh, tối đa 16 MiB và 5.000 mục. Khi nhập, ứng dụng bỏ qua mã trùng và cảnh báo nếu khác tài liệu. Xóa các ghi chú không cần giữ trước khi xóa tài liệu.

Mở **Lịch sử** ở cột trái hoặc **Tệp → Lịch sử phiên bản** trên desktop. Cột trái liệt kê các lần sửa của tài liệu đang mở: giờ sửa, mục đã sửa, số từ thêm và bỏ, và một dải cho biết chỗ sửa nằm ở đâu trong tài liệu. Chọn một lần sửa để đối chiếu; bản cũ luôn ở bên trái, bản mới ở bên phải. **Đối chiếu với** đổi sang bản hiện tại hoặc bất kỳ bản nào khác. **Lấy lại mục này như trước** đưa riêng mục đó về bản bên trái, có xem trước và hoàn tác. Menu **⋯** có khôi phục hoặc sao chép một phần, đặt tên, ghim và đối chiếu mã LaTeX. **Sao lưu toàn bộ** ở cuối cột trái liệt kê bản lưu của cả không gian làm việc, kể cả bản không có tài liệu này. Dùng **Ghim bản lưu** để giữ lâu dài một bản quan trọng. Bản tự động gồm 15 bản gần nhất, thêm bản cuối của mỗi giờ (12 giờ) và mỗi ngày (14 ngày) có chỉnh sửa. Bản ghim chiếm dung lượng đến khi bỏ ghim. Đặt tên riêng không tự ghim. Chọn **Sao chép một phần…** để lấy lại văn bản thuần hoặc mã LaTeX mà không phải thay cả bản thảo.

## Trao đổi dữ liệu

- **Zotero** — Trên desktop, bật Local API trong phần Advanced của Zotero, mở **Nhập từ Zotero trên máy**, tìm và chọn tài liệu. Cũng có thể xuất thư viện dạng CSL JSON. Trong phần nhập tài liệu tham khảo, chọn tệp .json hoặc dán nội dung. Nhập cục bộ các trường phổ biến, tạo khóa BibTeX, kiểm tra DOI trùng. Một số trường đặc thù có thể bị giản lược.
- **Excel** — Sao chép vùng ít nhất hai hàng và hai cột, dán vào đoạn văn. Dữ liệu phân cột bằng tab sẽ được chuyển thành bảng. Nếu ứng dụng bảng tính gửi bảng HTML, trình soạn thảo dùng luồng dán HTML hiện có. Dùng **Tệp → Nhập → Nhập Excel (.xlsx)** để đọc trực tiếp các trang tính hiển thị. Bỏ qua hàng và cột ẩn. Ô gộp lấy giá trị đầu. Công thức dùng kết quả lưu sẵn hoặc văn bản, không tính lại.
- **Markdown** — Dùng menu Tệp trên desktop để nhập hoặc tải xuống .md. Pandoc chạy cục bộ. Tiêu đề, tác giả và ngày được ghi ở khối `---` đầu tệp và đọc lại khi nhập; khối có mục khác được giữ nguyên thành văn bản. Ảnh ngoài giữ phần mô tả và đường dẫn. Bố cục trang, kiểu chữ, cấp tiêu đề và ngắt trang có thể thay đổi. Giữ bản gốc hoặc sao lưu .vls.
- **Word** — Đợi chuyển đổi LaTeX hoàn tất trước khi xuất. Nếu xuất hiện cảnh báo giản lược, kiểm tra nội dung trong bản thảo. Khôi phục mã LaTeX dự phòng tạo một tài liệu riêng ngoài bản tổng hợp.

## Tìm nâng cao

Bật **Biểu thức chính quy (regex)** khi tìm văn bản. Ví dụ, dùng “Chương\s+\d+” để tìm chữ Chương và số thứ tự. Nội dung thay thế luôn là chuỗi nguyên văn. Biểu thức khớp chuỗi rỗng bị từ chối. Tác vụ chạy trong worker riêng có giới hạn 4 giây. Nếu hết thời gian, thu hẹp phạm vi hoặc đơn giản hóa biểu thức.

## Chính tả, ảnh và PDF

- Trong ngăn Chính tả, chuyển ngôn ngữ sang Tiếng Việt rồi bật kiểm tra. Từ điển Hunspell dictionary-vi 3.0.0 chạy tại máy, kết hợp từ cá nhân và gợi ý biến thể dấu. Tên riêng, thuật ngữ và từ đúng chính tả nhưng dùng sai nghĩa vẫn cần người viết kiểm tra.
- Trong hộp công thức, mở **Nhận diện công thức từ ảnh**. Chọn PNG, JPEG hoặc WebP tối đa 8 MB. Chỉ khi nhấn **Gửi ảnh tới Gemini**, ảnh xem trước mới được chuyển đến dịch vụ Gemini bằng khóa đã cấu hình. Có thể phát sinh phí. Kiểm tra LaTeX trước khi dùng. Không gửi ảnh chứa nội dung riêng tư.
- Sau khi cập nhật PDF, mở **Kiểm tra bố cục PDF** nếu XeLaTeX báo Overfull. Tối đa 64 cảnh báo, theo đơn vị pt. Phần mềm suy đoán loại bảng, ảnh hoặc công thức theo dòng mã nguồn. Khi dùng PDF lưu cũ, bấm cập nhật để lấy chẩn đoán mới. Cảnh báo không phát hiện mọi đối tượng vẽ ngoài trang và không khẳng định nội dung đã bị cắt.
