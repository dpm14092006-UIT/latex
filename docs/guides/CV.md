# Quản lý CV

CV nằm ở khu riêng, tách khỏi tài liệu thường. Mở bằng nút **CV** ở màn hình chính hoặc **Tệp → Quản lý CV…**.

## Thêm CV gốc

Đặt tên, dán code LaTeX (đủ từ `\documentclass` đến `\end{document}`) rồi bấm **Tạo CV gốc**. Form có tệp `.cls` hoặc ảnh đi kèm thì chọn **Mở tệp .tex hoặc .zip** và đưa tệp ZIP, ví dụ tải từ Overleaf. Có thể có nhiều CV gốc, chẳng hạn một bản tiếng Việt và một bản tiếng Anh.

Lần đầu biên dịch, ứng dụng hỏi bạn có tin cậy code này không. Các bản tách ra sau đó dùng lại lựa chọn ấy.

## Bản theo vị trí

Bấm **Tạo bản theo vị trí** cạnh CV gốc, đặt tên (ví dụ “Công ty A, Backend”) và bỏ chọn những mục không cần. Bản mới là một bản sao riêng: sửa bản này không đổi CV gốc, và sửa CV gốc sau đó không đổi các bản đã tách.

Trong menu **⋯** của từng bản:

- **Chọn mục hiện hoặc ẩn**: mục bị ẩn vẫn nằm trong code, mỗi dòng có `%[ẩn]` ở đầu, nên bật lại được nguyên vẹn.
- **So với CV gốc**: liệt kê dòng thêm và bỏ.
- Đổi tên, tạo bản sao, xóa. Xóa CV gốc thì các bản tách từ nó được giữ lại thành CV riêng.

## Soạn CV

Form thêm CV giữ nội dung đang gõ khi bạn bấm Esc hoặc rời màn hình; bấm **Hủy** mới xóa.

CV mở thẳng ở mã LaTeX, PDF nằm bên cạnh. Không có chế độ bản thảo, nên thiết kế của form không bị ứng dụng viết lại. Khi cửa sổ đủ rộng, cột trái liệt kê các CV để chuyển nhanh.

## Xuất Word và Markdown

**Tệp → Tải xuống** đọc mã CV rồi chuyển sang Word hoặc Markdown. Nội dung được giữ, kiểu trình bày riêng của form thì không. Khổ giấy của PDF do mã LaTeX quyết định nên hộp Xuất PDF không cho chọn.

## Giới hạn

- Danh sách mục nhận các lệnh có tên kết thúc bằng `section` (`\section`, `\cvsection`…), môi trường như `rSection`, hoặc mỗi mục một tệp `\input`. Form dùng lệnh khác thì vẫn tách bản được, chỉ không có danh sách để ẩn.
