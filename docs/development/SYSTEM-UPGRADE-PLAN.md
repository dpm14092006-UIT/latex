# Kế hoạch nâng cấp tổng thể (23/12/2026)

Tài liệu này gộp việc của cả ba phía đang làm trên app. Một mục chỉ được ghi "Xong" khi phép kiểm tra ở cột cuối đã đạt.

| Phía | Phạm vi | Kế hoạch chi tiết |
| --- | --- | --- |
| Backend và hạ tầng | `backend/`, `electron/`, `tests/electron/`, `.github/` | [BACKEND-UPGRADE-PLAN.md](BACKEND-UPGRADE-PLAN.md) |
| Redesign giao diện | Khung chính: viết, mã, PDF, màn hình chính. Đã bàn giao `src/` ngày 23/12/2026 | [UI-REDESIGN-PLAN.md](UI-REDESIGN-PLAN.md) |
| Tổng hợp | `src/`, `tests/ui/`, `tests/unit/`: lỗi còn lại, các màn phụ, hiệu năng giao diện | Tài liệu này |

## 1. Kết luận rà soát

- Khung chính đúng hướng đã duyệt, không cần làm lại. Đã chụp 39 màn hình ở nền sáng, nền tối và các cỡ 420, 760, 1100, 1440 px; không cỡ nào tràn ngang. Cửa sổ app nhỏ nhất là 940 px.
- Phần chưa đạt là các màn phụ còn giữ khung cũ: Ghi chú (gần như không có định dạng), Cài đặt, bảng lệnh, CV, Chính tả, thanh trên của khung PDF.
- Có những lỗi hành vi làm mất nội dung đang gõ. Các lỗi này làm trước phần hình thức.

## 2. Giữ nguyên theo quyết định của người dùng

Nền trắng khi sáng, đen khi tối. Chữ app tự sinh trong PDF bằng tiếng Anh. Không có đồng bộ, không có "Bản cũ". Tính năng mới vào menu, không thêm nút. Soi chỉ nằm trong menu Xem. Thẻ khối không có kiểu đoạn, căn lề, danh sách. Nút thu cột bên là ô vuông chia đôi trơn. Hộp "Tin cậy và biên dịch" là lớp bảo vệ, giữ lại.

## 3. Đợt A: lỗi hành vi

| ID | Vấn đề | Việc làm | Tiêu chí | Trạng thái |
| --- | --- | --- | --- | --- |
| A-01 | Ở màn Mã, chèn hoặc định dạng từ menu sửa bản thảo đang ẩn và làm mất phần mã tự sửa (đã tái hiện) | Tắt các lệnh của bản thảo khi đang xem mã; Hoàn tác, Làm lại, Tìm, Chọn tất cả tác động lên mã | Test: mã tự sửa còn nguyên | Xong. `source-view-ui`, `menu-commands.test` |
| A-02 | Đang Đối chiếu, bấm trạng thái PDF hoặc "PDF trang" thì khung PDF đóng lại (đã tái hiện) | Giữ khung PDF và cuộn tới khối đang chọn | Test | Xong. `pdf-layout-warning-ui` |
| A-03 | Mở chỗ lỗi biên dịch nhưng không thấy nội dung lỗi (đã tái hiện) | Hiện lỗi ngay trên mã, kèm nút tới dòng lỗi | Test | Xong. `source-view-ui` |
| A-04 | Esc làm mất phần đang gõ ở form CV và hộp Tài liệu mới (đã tái hiện) | Giữ nội dung để mở lại còn nguyên | Test | Xong. `cv-ui`, `source-view-ui` |
| A-05 | CV xuất Word luôn báo "Đang cập nhật bản thảo" và không bao giờ xuất được | Chuyển mã CV sang bản thảo ngay khi xuất | Test | Xong. `cv-ui` (chuyển đổi được giả lập) |
| A-06 | Khổ giấy trong hộp Xuất PDF không có tác dụng với CV và mã tự sửa | Ẩn lựa chọn và nói lý do | Test | Xong. `source-view-ui` |
| A-07 | "1 gợi ý" thực ra là ghi chú nhưng mở bảng Chính tả đang tắt; viên "Ghi chú" tô đỏ như lỗi | Ghi đúng loại, mở đúng chỗ; đỏ chỉ dành cho lỗi | Test | Xong. `sheet-ui`, `draft-notes-ui` |
| A-08 | Lỗi lưu, vượt 800 KB, lỗi ảnh chỉ hiện ở màn Viết | Hiện ở dải thông báo chung | Test | Xong. `source-view-ui` (lỗi lưu). Lỗi vượt 800 KB khi gõ mã hiện ngay dưới khung mã |
| A-09 | Bảng lệnh cho bấm lệnh mà menu đang tắt, và ngược lại | Lấy trạng thái từ cùng một nguồn với menu | Test | Xong. `menu-commands.test` |
| A-10 | Mục lục nhảy sai khi có tiêu đề nằm trong trích dẫn hoặc bảng | Cuộn theo vị trí trong tài liệu, không đếm thẻ HTML | Test | Xong. `sheet-ui` |
| A-11 | Quét công thức đưa LaTeX chưa thoát ký tự vào HTML khi KaTeX chưa nạp | Nạp KaTeX cho hộp này, thoát ký tự khi chưa có | Test | Xong. `formula-html.test` |
| A-12 | Hộp rà soát dự án chạy lại từ đầu mỗi khi app vẽ lại | Giữ hàm đọc dữ liệu cố định | Test | Xong. `project-review-ui` |
| A-13 | Trong Cài đặt, lúc kiểm tra môi trường thì mọi thẻ và nút Đóng bị khóa | Trạng thái kiểm tra riêng, không khóa phần khác | Test | Xong. `source-view-ui` |
| A-14 | Ảnh dọc chụp bằng điện thoại (xoay bằng EXIF) lớn hơn 1.800 px có thể bị bóp méo | Chỉ yêu cầu một cạnh khi thu nhỏ | Test với ảnh JPEG xoay | Xong. `project-assets.test` |

## 4. Đợt B: dựng lại các màn phụ

Dùng chung ngôn ngữ với khung chính: chữ Be Vietnam Pro và STIX Two Text, đường kẻ mảnh, mục đang chọn đánh dấu bằng vạch, mỗi màn một nút đặc màu.

| ID | Màn | Thiết kế mới | Trạng thái |
| --- | --- | --- | --- |
| B-01 | Cài đặt | Cột trái chia "Ứng dụng" và "Tài liệu này"; bên phải là tên thẻ và các hàng nhãn bên trái, điều khiển bên phải. Kích thước cố định, đổi thẻ không giật | Xong |
| B-02 | Bảng lệnh (Ctrl K) | Nhóm theo loại, phím tắt ở cột phải, dòng đang chọn đổi bằng mũi tên trong lúc vẫn gõ; mở ra thấy tài liệu và lệnh hay dùng thay vì danh sách dài | Xong |
| B-03 | Ghi chú và việc cần làm | Dựng lại từ đầu: ô viết ở trên, danh sách chia đang mở và đã xong, sao lưu và nhập trong menu ⋯. Là ngăn bên phải nên vẫn soạn thảo được | Xong |
| B-04 | CV | Cùng khung với màn hình chính: cột trái, tiêu đề, cách mở và thao tác | Xong |
| B-05 | PDF | Hai thanh gộp còn một; không hiện công cụ soạn thảo và bộ đếm trang của bản thảo khi chỉ xem PDF | Xong |
| B-06 | Chính tả | Một công tắc chính, ngôn ngữ một hàng; danh sách lỗi và từ điển là hai thẻ | Xong |
| B-07 | Mã LaTeX | Bỏ gạch chân tham số, thanh lỗi của A-03 | Xong |
| B-08 | Menu | Dùng hết chiều cao cửa sổ, không giấu "Xóa tài liệu" dưới chỗ cuộn | Xong |

## 5. Đợt C: hiệu năng giao diện

| ID | Vấn đề | Việc làm | Tiêu chí | Trạng thái |
| --- | --- | --- | --- | --- |
| C-01 | Mở app làm sạch toàn bộ dữ liệu ba lần | Chỉ làm sạch bản sao trong trình duyệt khi nó mới hơn tệp trên máy | Đo trước và sau; giữ nguyên quy tắc khôi phục | Xong: 760 → 595 ms (64 MB) |
| C-02 | Mỗi lần sinh LaTeX (120 ms sau khi ngừng gõ) ghép lại chữ của cả tài liệu cho từng ảnh, và đọc lại BibTeX dù không có trích dẫn | Chỉ lấy phần chữ cần dùng; bỏ qua BibTeX khi không có trích dẫn | LaTeX sinh ra giống hệt; đo trước và sau | Xong: 379 → 149 ms (1.500 khối, 60 ảnh) |

## 6. Backend

Theo [BACKEND-UPGRADE-PLAN.md](BACKEND-UPGRADE-PLAN.md): tám lỗi (FIX-01 đến FIX-08), năm mục hiệu năng (PERF-A đến PERF-E, lớn nhất là biên dịch tăng dần), log xoay vòng, CI. Các mục đều xong; CI-01 và CI-02 mới kiểm tra trên máy, chưa chạy trên GitHub.

## 7. Cần người dùng quyết định

- ASK-01, ASK-02 trong kế hoạch backend: khóa ký bản cập nhật, chứng chỉ ký mã.
- Các mục ghi "Chưa làm" trong [IMPLEMENTATION-PLAN.md](IMPLEMENTATION-PLAN.md) (ACAD-10, REL-02, REL-03, REL-04) dành cho mô hình khác theo `AGENTS.md`.

## 8. Kết quả

Đo và kiểm tra ngày 23/12/2026 trên một máy Windows 11.

| Kiểm tra | Kết quả |
| --- | --- |
| ESLint, ngân sách kiến trúc | Đạt; `main.jsx` 1.037/1.450 dòng |
| `npm run test:unit` | 565 test: 562 đạt, 3 bỏ qua, 0 lỗi |
| `tests/ui` | 33/33. Khi chạy ba bài cùng lúc, 4 bài hỏng vì tranh bộ đệm Vite; chạy lại từng bài thì đạt |
| `tests/desktop` trên Electron | 9/9 với giao diện đã đóng gói |
| Tích hợp: gộp PDF, dự án nhiều chương, nâng cấp dữ liệu, Excel, Word, công thức trong bảng, XeLaTeX | Đạt cả 7 bài |
| `go vet`, `go test` | Đạt |
| Tràn ngang ở 420, 760, 1100 px | Không |

Test của A-02 và A-12 đã chạy thử với mã cũ và hỏng đúng chỗ, nên bắt được lỗi nếu nó quay lại.

| Phép đo | Trước | Sau |
| --- | --- | --- |
| Sinh LaTeX, 1.500 khối và 60 ảnh | 379 ms | 149 ms |
| Như trên, thêm 200 mục BibTeX | 413 ms | 156 ms |
| Tìm vị trí ảnh trong bản thảo đó | 168 ms | 38 ms |
| Nạp dữ liệu 64 MB khi mở app | 760 ms | 595 ms |

LaTeX sinh ra giống từng byte. Dữ liệu nạp lên giống bản cũ, trừ `settings.abstractTitle`: thiết lập này đã bỏ từ trước vì PDF luôn ghi "Abstract". Các số trên đo khi máy đang chạy test khác nên chỉ dùng để so trước với sau. Số đo backend ở [BACKEND-UPGRADE-PLAN.md](BACKEND-UPGRADE-PLAN.md#5-kết-quả).

### Giới hạn

- Chưa chạy trên máy Mac thật. Mã giao diện dùng chung cho hai nền tảng; bài kiểm tra bản cài macOS chỉ mới đọc lại.
- CI mới chưa chạy trên GitHub vì chưa commit và push.
- Chưa chạy Docker sandbox thật, Biber thật và `go test -race`.
- Chưa đo lại độ trễ gõ với giao diện mới, chưa thử trình đọc màn hình.
- Xuất Word từ CV giữ nội dung, không giữ kiểu trình bày riêng của form.
