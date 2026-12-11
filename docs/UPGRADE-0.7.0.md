# Viet Latex Studio 0.7.0 — giao diện làm lại toàn bộ

Đợt này dựng lại giao diện theo kiểu Google Docs / Word, gộp các nút trùng và giữ màn hình chia đôi Soạn | PDF làm mặc định. Dữ liệu (workspace v1, gói .vls, đồng bộ LAN) giữ nguyên, không cần chuyển đổi.

## Thanh tiêu đề và menu

- Một thanh duy nhất: nút ← về màn hình chính, tên tài liệu, thư mục, nhãn “✓ Đã lưu”.
- 7 menu: Tệp, Chỉnh sửa, Xem, Chèn, Định dạng, Công cụ, Trợ giúp. Mọi lệnh trước nằm rải rác ở ribbon, thanh bên và hộp Quản lý giờ nằm trong menu.
- Ô “Tìm lệnh, tài liệu… Ctrl K” ngay cạnh menu.
- Nút bố cục: Chỉ soạn · Chia đôi · Chỉ PDF. Trên khung trái có công tắc Bản thảo | Mã LaTeX, nên có cả LaTeX + PDF.
- Thanh công cụ một hàng thay cho ribbon 5 thẻ. Màu chữ và tô sáng chuyển vào Định dạng → Văn bản.

## Chia đôi Soạn | PDF

- Thanh chia kéo được, có nút → và ←. Nút → tìm đúng đoạn đang soạn trong PDF (theo nội dung chữ, không phân biệt dấu) và tô sáng chỗ đó; dùng được cả khi đang ở Mã LaTeX. Nút ← đưa bản thảo tới trang đang xem trong PDF.
- Nhấp đúp (hoặc Ctrl/⌘ + nhấp) vào một đoạn trong PDF để nhảy tới đúng đoạn đó trong bản thảo.
- Xem → PDF ở cửa sổ riêng (macOS và Windows): mở PDF trong cửa sổ thứ hai, ví dụ trên màn hình phụ; cửa sổ tự cập nhật mỗi khi PDF được tạo lại.
- Khung PDF chỉ còn một nút cập nhật và một menu chọn cách cập nhật.

## Gõ / để chèn nhanh

- Gõ “/” ở đầu dòng (hoặc sau dấu cách) để mở danh sách chèn nhanh: tiêu đề, danh sách, công thức, bảng, hình, trích dẫn, chú thích, ngắt trang, ngày… Gõ tiếp để lọc, không cần dấu (“bang” → Bảng). Enter để chèn, Esc để đóng.

## Màn hình chính

- Bấm ← để mở: tìm tài liệu, “Bắt đầu tài liệu mới” với các mẫu, danh sách Gần đây / Tất cả / theo thư mục, menu ⋯ cho từng tài liệu.
- Mở app vẫn vào thẳng tài liệu đang làm dở.

## Dải công cụ bên phải

- Tài liệu tham khảo, Trợ lý AI, Chính tả, Khung tài liệu. Chính tả và Trợ lý AI mở thành ngăn trượt, không còn thanh cố định phía trên bản thảo.

## Cài đặt tách thành ba hộp

- Công cụ → Cài đặt: giao diện, Trợ lý AI, đồng bộ, cập nhật & hệ thống.
- Tệp → Thiết lập trang và tác giả / Tệp tài nguyên: thiết lập của riêng tài liệu đang mở.
- Tệp → Lịch sử phiên bản: chọn một bản đã lưu để xem tài liệu đang mở khác gì so với bây giờ (dòng thêm/bớt được tô màu), rồi “Khôi phục thành bản sao” chỉ riêng tài liệu này hoặc khôi phục toàn bộ không gian làm việc. Gói sao lưu .vls nằm ở mục “Sao lưu toàn bộ”.
- Bỏ thẻ “Thư mục & tài liệu” (trùng với cây thư mục và màn hình chính).

## Gộp chỗ trùng

- Một thanh trạng thái (trang, thu phóng, số từ, trạng thái PDF) thay cho hai thanh; một nhãn “Đã lưu” thay cho ba.
- Bỏ logo, khẩu hiệu, dòng “Writing Studio”, thanh “Bản thảo → LaTeX → PDF”.
- Nhập .tex và tải gói LaTeX .zip chuyển vào Tệp → Nhập / Tải xuống.
- Thanh tab tài liệu chỉ hiện khi xem Bản tổng hợp; Bản tổng hợp mở từ cây thư mục.
- Tùy chọn mới: nhớ bố cục riêng cho từng tài liệu (Cài đặt → Giao diện).

## Sửa lỗi đi kèm

- Gõ liên tục rất nhanh (nhất là khi cửa sổ đang ẩn hoặc máy bận) có thể khiến React báo “Maximum update depth exceeded”. Lỗi có từ 0.6.x: bộ kiểm tra chính tả đặt lại bốn trạng thái sau mỗi phím. Nay nó bỏ qua khi không có gì thay đổi và gộp lần quét lại vào một nhịp hẹn giờ.
- Khi đang chờ Gemini trả lời, các nút ở dải công cụ bên phải bị khóa, để câu trả lời không bị tách khỏi vùng chọn đã gửi.
- Nhãn trạng thái trong khung PDF và ở thanh trạng thái dùng chung một logic: có thay đổi chưa đưa vào PDF thì cả hai đều báo.
- Khi một lần biên dịch kết thúc với lỗi, Mã LaTeX chỉ tự chọn dòng lỗi nếu bạn không đang bôi đen đoạn nào; trước đây vùng chọn bị thay bằng cả dòng lỗi.

## Nhẹ máy hơn: biên dịch khi bạn cần

Đo trên máy Windows (Ryzen 9 7940HS, tài liệu 400 đoạn có công thức), bằng `node scripts/startup-profile.mjs`:

| | 0.6.16 | 0.7.0 |
|---|---|---|
| Một lần biên dịch | 2,4–3 giây, cứ khoảng 3 lần lại có 1 lần 20–30 giây | ~1,9 giây, ổn định |
| CPU tiến trình chính khi biên dịch | tới 25 giây | ~1,5 giây |
| Trình soạn thảo dùng được sau khi mở | ~3 giây | ~2,2 giây |
| Biên dịch khi mở app | có, ngay lập tức | không |

- **Chế độ “Khi ngừng gõ” (mặc định).** Không biên dịch khi đang gõ hay khi mở tài liệu; tự cập nhật sau 20 giây ngừng gõ. Bấm ⟳ ở khung PDF, nhấn vào trạng thái PDF ở thanh dưới, hoặc Xuất PDF để cập nhật ngay. Người đã chọn “Chỉ khi bấm cập nhật” được giữ nguyên; các chế độ tự động (mỗi trang, mỗi 2 trang, gần như tức thì) vẫn chọn được trong menu PDF hoặc Cài đặt → Giao diện.
- **Windows: XeLaTeX không còn mở console ẩn.** Backend tạo tiến trình với cờ `CREATE_NO_WINDOW`. Các tiến trình XeLaTeX chờ sẵn (giúp lần biên dịch sau nhanh hơn) trước đây mỗi cái kèm một console ẩn, và đôi khi khiến tiến trình chính của ứng dụng tốn hàng chục giây CPU.
- **KaTeX vẽ mỗi công thức một lần.** Kết quả được lưu đệm theo nội dung công thức, nên mở tài liệu (TipTap dựng mỗi công thức hai lần) và sửa đoạn văn có công thức đều nhẹ hơn.
- Chẩn đoán: đặt biến môi trường `VIETLATEX_STARTUP_TRACE=1` để in thời gian từng bước khởi động và từng lần biên dịch ra console của tiến trình chính.
- **PDF lần trước hiện ngay khi mở.** Mỗi lần biên dịch xong, PDF được lưu trong thư mục dữ liệu của ứng dụng (`pdf-cache`, tối đa 40 tài liệu hoặc 300 MB, bản cũ nhất bị xóa trước). Khi mở lại, nếu nội dung biên dịch trùng khớp (so bằng SHA-256), PDF được coi là mới nhất, nên Xuất PDF dùng luôn mà không biên dịch lại. Nếu không khớp, PDF vẫn hiện để xem, kèm trạng thái “Có thay đổi chưa cập nhật”.

## Bớt menu thả xuống

- Nút mặt trăng/mặt trời có ở thanh tiêu đề, màn hình chính và chế độ tập trung; bấm một lần là đổi nền sáng/tối.
- Mọi tùy chọn chỉ có hai giá trị đều thành một nút hiện cả hai giá trị, giá trị đang dùng được tô nổi, bấm vào là chuyển sang giá trị kia: nền (Cài đặt), Anh Mỹ/Anh Anh (chính tả), Abstract/Tóm tắt, cách cite, chú thích trên/dưới bảng, kiểu chèn công thức.

