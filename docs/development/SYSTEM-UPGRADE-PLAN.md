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

Theo [BACKEND-UPGRADE-PLAN.md](BACKEND-UPGRADE-PLAN.md): tám lỗi (FIX-01 đến FIX-08), năm mục hiệu năng (PERF-A đến PERF-E, lớn nhất là biên dịch tăng dần), log xoay vòng, CI. Các mục đều xong. CI chạy lần đầu trên GitHub với commit `7269c17` và hỏng ở hai job; xem [phần 9](#9-đợt-d-rà-soát-lần-hai).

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
- Chưa chạy Docker sandbox thật, Biber thật và `go test -race`.
- Chưa đo lại độ trễ gõ với giao diện mới, chưa thử trình đọc màn hình.
- Xuất Word từ CV giữ nội dung, không giữ kiểu trình bày riêng của form.

## 9. Đợt D: rà soát lần hai

Làm sau khi đợt A, B, C và backend đã lên nhánh chính (`7269c17`).

| ID | Vấn đề | Đã làm | Kiểm tra |
| --- | --- | --- | --- |
| D-01 | Soi có thể không hiện trên máy chậm: lớp Soi đo trang trước khi bản thảo sẵn sàng rồi không đo lại. Đây cũng là lý do job `quality` hỏng | Lớp Soi chờ bản thảo | `sheet-ui` ghìm CPU 6 lần. Mã cũ hỏng 10/10 lần, mã mới đạt |
| D-02 | Job `windows` hỏng ở bài chính tả vì cửa sổ của máy GitHub hẹp hơn 1.240 px nên không có cột bên. App không sai | Bài kiểm tra mở Chính tả từ menu trạng thái khi không có cột bên | `spellcheck-desktop` |
| D-03 | Tìm chỉ nhảy từng chỗ, không đếm; nội dung thay thế bị đọc như HTML; emoji đứng trước làm lệch vị trí | Thanh tìm mới: tô mọi chỗ khớp, đếm, đi hai chiều, phân biệt hoa thường, nguyên từ | `find-ui`, `text-search.test` |
| D-04 | Mỗi hộp thoại một khung và một kiểu; cửa sổ trích dẫn khó tìm | Một khung chung (`Dialog.jsx`, `dialogs.css`); cửa sổ trích dẫn thành danh sách tìm được | `citation-linker-ui`, `review-fixes-ui` |
| D-05 | Tham chiếu chéo bắt gõ tên nhãn; bản thảo không hiện số | Chọn từ danh sách, tự tạo nhãn; bản thảo hiện số của mục, công thức, hình, bảng, chú thích | `references-ui`; số khớp PDF thật của lớp article, IEEE và report |
| D-06 | Khung tài liệu trùng chức năng với Thiết lập trang; CSS còn lớp của giao diện cũ | Bỏ ngăn Khung tài liệu, thuộc tính `data-ui`, 65 tiền tố bộ chọn và các khai báo bị ghi đè | Kiểu dáng tính được của 44 màn hình không đổi |
| D-07 | Cài bộ đọc PDF chờ mãi khi mạng im lặng | Có giới hạn thời gian và câu báo lỗi về mạng | `pdf-engine.test` |
| D-08 | 7 bài trong `tests/ui` không lệnh nào gọi | `npm run test:ui` chạy mọi tệp trong thư mục; bỏ 12 lệnh lẻ | 34/34 |
| D-09 | Ngăn Chính tả, Ghi chú và AI che cuối dòng khi cửa sổ rộng 860 đến 1.439 px | Trang thu lại và xuống dòng bên cạnh ngăn. Khi Đối chiếu, ngăn chỉ phủ lên PDF | `sheet-ui`, hỏng khi bỏ phần sửa |
| D-10 | Các gói cũ | Cập nhật npm trong phạm vi cho phép, MathLive 0.111 (không còn kéo theo compute-engine), GitHub Actions sang bản chạy Node 24, mã băm đã đối chiếu với thẻ phát hành | Các bộ kiểm tra bên dưới |

Kết quả ngày 23/12/2026 trên một máy Windows 11:

| Kiểm tra | Kết quả |
| --- | --- |
| `npm run test:unit` | 572 test: 569 đạt, 3 bỏ qua, 0 lỗi |
| `npm run test:ui` | 34/34, không bài nào phải chạy lại |
| `tests/ui` khi ghìm CPU 4 lần | 31/33 đạt. Hai bài còn lại do bài kiểm tra (chờ không đủ, câu chữ cũ), đã sửa và chạy lại ở tốc độ thường |
| `tests/desktop` trên Electron | 9/9 với giao diện đã đóng gói |
| Tích hợp: nâng cấp dữ liệu, Excel, Word, dự án nhiều chương, gộp PDF, XeLaTeX, công thức trong bảng | Đạt |
| ESLint, ngân sách kiến trúc, `go vet`, `go test`, kiểm tra lỗ hổng gói | Đạt |

Các bài tích hợp chạy trước D-09 và phần đổi nhãn. Hai phần đó chỉ đổi giao diện; bộ giao diện, kiểm thử đơn vị và `tests/desktop` đã chạy lại sau chúng.

### Giới hạn

- Chưa chạy trên máy Mac thật. CI của đợt này chưa chạy trên GitHub.
- KaTeX giữ ở 0.18 vì phần mở rộng toán của Tiptap yêu cầu. Chưa thử Electron 45.
- Cảnh báo `npm audit` còn lại nằm trong công cụ đóng gói (electron-builder), không đi theo app.
- Số trong bản thảo tính theo ba lớp tài liệu đã đối chiếu; mẫu riêng tự đổi cách đánh số vẫn có thể khác PDF.

## 10. Đợt E: CI chặn phát hành và rà soát toàn bộ tính năng (24/12/2026)

Làm trên bản 0.9.1 (`015c25f`). Mỗi lỗi dưới đây đều được tái hiện trước khi sửa.

| ID | Vấn đề | Đã làm | Kiểm tra |
| --- | --- | --- | --- |
| E-01 | CI thiếu nhiều bài tích hợp và desktop; phát hành không chờ kiểm tra | Job `documents`, thêm bài cho macOS; `release.yml` gọi `quality.yml` và chỉ phát hành khi đạt | `ci-coverage.test`. Chưa chạy trên GitHub |
| E-02 | Ký hiệu phông không có rơi khỏi PDF, biên dịch vẫn báo thành công | Định nghĩa dự phòng không cần gói mới ngoài `amsmath`, `amssymb`; ký tự còn thiếu được báo kèm dòng | 8 tổ hợp mẫu và kiểu trích dẫn với toàn bộ bảng ký hiệu; `upgrade.test`, `layout_test.go` |
| E-03 | Chữ Việt dạng dấu tách rời mất nguyên âm trong PDF | Chuẩn hóa NFC và bỏ ký tự vô hình khi xuất LaTeX | `upgrade.test`, `text-output.test` |
| E-04 | Sửa mã LaTeX làm vỡ bảng, mất định dạng trong bản thảo; IEEE có bảng thì báo lỗi | Giữ nguyên nút của khối không sửa; viết lại cấu trúc của app cho Pandoc đọc | `latex-readback.test` (8 bài, 5 kiểu bảng, 3 mẫu); thử sửa trong app đã đóng gói |
| E-05 | Nháy thẳng in thành hai dấu đóng; mục danh sách trống; `$…$` trong chú thích in thành chữ | Sửa ở bước xuất, Word dùng chung cách tách công thức | `text-output.test`, `upgrade.test`, `rich-text.test` |
| E-06 | Trợ lý AI đổi số tiền thành công thức, làm mất dạng trích dẫn | Quy tắc `$` như ở bảng; giữ nút gốc theo mã đã gửi | `ai-selection.test` |
| E-07 | Danh mục ký hiệu đếm dồn và trùng; Ctrl+H vào nhầm ô; Lịch sử gập hết bản hiện tại | Đã sửa | `math-symbol-catalog.test`, `keyboard-shortcuts-ui` |
| E-08 | Thanh cuộn, thanh tìm, danh sách trích dẫn, hộp quét công thức, trang thiết lập chưa đều; chữ lẫn tiếng Anh | Thống nhất cho cả hai nền | Chụp 43 màn ở 1440x900 và 940x660, không lỗi console |
| E-09 | Quét mã thừa | Không có tệp, gói, hàm hay lớp CSS nào không dùng; chỉ xóa một ngoại lệ cũ trong `scripts/audit.mjs` | `npm run audit:ci` |
| E-10 | Lịch sử phải kéo thanh trượt, chỉ hiện 3 dòng khác nhau; so sánh tô cả đoạn nên khó thấy chỗ sửa | Một cửa sổ thay cho thanh kéo: các lần sửa theo ngày, đối chiếu theo từ, nhóm theo mục, lấy lại từng mục (`DocumentHistory.js`, `useDocumentVersions.js`, `components/versions/`) | `document-history.test`, `version-history-ui`, `partial-restore-ui`, `desktop-smoke`. 41 bản có 4,8 MB ảnh mỗi bản: đọc 0,8 s, so sánh 0,2 s, chưa tính thời gian đọc đĩa |
| E-11 | Tiêu đề ở đầu trang bản thảo chỉ là chữ hiển thị, bấm vào không gõ được | Thành ô nhập dùng chung tên tài liệu với cột trái (`EditorPane.jsx`) | `page-title-ui`; chạy lại `spellcheck-ui`, `editor-pane-ui`, `sheet-ui`, `page-skipping-ui`. Tác giả, ngày và Abstract vẫn sửa trong Cài đặt |
| E-12 | Mã, định dạng và ghi chú cũ còn sót; nhánh chưa gộp | Gộp quy tắc CSS bị lớp sau lặp lại, bỏ thuộc tính, lớp và hàm trùng không ai dùng, gộp 13 ghi chú phiên bản cũ vào nhật ký; lấy hướng dẫn cài Mac từ nhánh `Ba`; Electron 45.8.2 | So kiểu hiển thị của 5.092 phần tử trên 32 trạng thái, không khác; `deadcode` cho Go trên ba hệ điều hành không báo gì. KaTeX 0.19 chưa nâng được vì `@tiptap/extension-mathematics` chỉ nhận đến 0.18 |

| Kiểm tra trên Windows 11 | Kết quả |
| --- | --- |
| `npm run test:unit` | 581 test: 578 đạt, 3 bỏ qua, 0 lỗi |
| `npm run test:ui` | 35/35 |
| `tests/desktop` với giao diện đã đóng gói | 9/9 |
| Tích hợp (nâng cấp dữ liệu, đọc ngược LaTeX, Excel, Word, dự án nhiều chương, gộp PDF, XeLaTeX, công thức trong bảng) | Đạt |
| ESLint, ngân sách kiến trúc, `go vet`, `go test`, `audit:ci` | Đạt |

### Giới hạn

- CI mới chưa chạy trên GitHub. Chưa chạy trên máy Mac thật, Docker sandbox và `go test -race`.
- Emoji và chữ Hán chỉ được báo, chưa in được vì phông không có. Ký hiệu gõ thẳng vào mã LaTeX riêng cũng chỉ được báo, vì app không tự sửa mã của người dùng.
- Sửa ngay trong một bảng ở mặt Mã thì bảng đó mất kiểu trình bày riêng (kẻ, màu, cỡ chữ) trong bản thảo; nội dung, gộp ô, tên, nhãn và ghi chú còn nguyên. Ô tiêu đề gộp dọc của kiểu tô nền có thể nằm lệch một hàng.
- Khối vừa sửa mất cỡ chữ riêng của từng chữ.
- Lịch sử chi tiết đến mức các bản lưu còn giữ: cách nhau ít nhất hai phút trong 15 bản mới nhất, xa hơn thì mỗi giờ hoặc mỗi ngày một bản. Đổi định dạng hoặc hình chỉ được ghi là có đổi, chưa chỉ ra từng chỗ.
- Sau E-10 đã chạy lại: `test:unit` 591 test (588 đạt, 3 bỏ qua), `test:ui` 35/35 (hai bài phải chạy lại vì trang tải quá giờ), `desktop-smoke`, `keyboard-shortcuts-desktop`, tích hợp nâng cấp dữ liệu và đọc ngược LaTeX, ESLint, ngân sách kiến trúc, `go vet`, `go test`. Các bài `tests/desktop` và tích hợp khác chưa chạy lại.
