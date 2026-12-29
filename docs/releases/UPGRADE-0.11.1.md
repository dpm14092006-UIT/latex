# Viet LaTeX Studio 0.11.1

Bản này có bộ cài cho cả macOS và Windows. Nếu đã dùng 0.11.0 trên Windows thì app không có gì thay đổi.

Những điểm dưới đây dành cho máy đang dùng 0.10.0 trở về trước.

Phần lõi và vỏ của app được viết lại bằng Rust, thay cho Electron. Giao diện và cách dùng giữ nguyên. Tài liệu, lịch sử phiên bản và lựa chọn trên máy được giữ nguyên, không cần chuyển đổi.

## Cần biết trước khi nâng cấp

- **Nhập lại API key Gemini một lần** ở Cài đặt → Trợ lý AI. Khóa cũ do Electron mã hóa nên bản này không đọc được.
- **Windows:** app cần Microsoft WebView2. Windows 11 có sẵn; nếu máy chưa có, bộ cài tự tải.
- **macOS:** cần macOS 26 trở lên, như các bản trước.
- Muốn chắc chắn, hãy xuất gói sao lưu trước: Tệp → Tải xuống → Gói sao lưu toàn bộ.

## Thay đổi

- Bộ cài nhỏ hơn: Windows còn khoảng 36 MB thay vì 145 MB, macOS khoảng 513 MB thay vì 744 MB.
- Trên Windows, tạo PDF và lưu tài liệu không còn cần thư viện Visual C++ có sẵn trên máy.
- Lỗi bất ngờ khi xử lý một yêu cầu hiện thành thông báo thay vì làm trang chờ mãi.
- Cửa sổ PDF riêng quay về trang 1 sau mỗi lần PDF được cập nhật.

## Chưa kiểm trên máy thật

Gõ bằng UniKey, EVKey; trình đọc màn hình NVDA và VoiceOver; máy Mac Apple Silicon. Nếu gặp lỗi, có thể cài lại bản 0.10.0 đè lên: tài liệu vẫn đọc được.
