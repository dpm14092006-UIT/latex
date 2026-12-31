# Kế hoạch triển khai toàn diện

## Rà soát lại 0.11.5 và vá 0.11.6 (31/12/2026)

- **Bảo toàn nội dung khi chuyển thẻ.** Giữ tiêu đề trống có sẵn, nhãn và ngắt trang. Chỉ dọn phần tạm chưa sửa do thao tác mở thẻ tạo ra. Giới hạn vùng chọn trong phần đang hiện. Với thẻ toàn khối phi văn bản, thao tác chọn tất cả vẫn có thể chỉ chọn khối đầu.
- **Đổi vị trí con trỏ.** Dùng lại vùng ẩn trong cùng thẻ. Đo 200 lần đổi vùng chọn trong trạng thái ProseMirror 10.000 khối, sau một lượt làm nóng. Ba lượt trước 12.189,1 / 11.676,4 / 12.420,4 ms, sau 1,8 / 2,6 / 0,8 ms. Phép đo loại trừ DOM và thao tác gõ làm đổi tài liệu.
- **Công thức hai cột.** Đo lại khi phông tải xong. Công thức (5) từng rộng 443 px khi đánh số tay và 444 px khi tự đánh số, nay cả hai vừa cột 391 px. Kiểm tra cửa sổ 1440 → 900 → 1440 px. Công thức quá dài sau khi thu đến 50% vẫn cuộn ngang.
- **Bảng và mã nguồn.** Tính cả chữ đậm, toán tử và khoảng cách trong ô. Tách tên bảng gõ riêng khỏi tên tích hợp khi đọc lại bảng dài mới xuất. Mã cũ đã mất dấu phân biệt có thể không khôi phục đúng kiểu chữ gốc. Giữ chú thích chân trang ngoài bảng dài và liên kết số bảng. Phân biệt tên bảng với câu văn dẫn bảng.
- **Đối chiếu bản sao bài IEEE.** XeLaTeX hai lượt, cảnh báo tràn ngang từ 7 xuống 0 và nhãn bảng chưa xác định từ 6 xuống 0. Giữ dãy số tác giả đã nhập, thiếu số 5. Vẫn có cảnh báo thay phông.
- **Kiểm tra tại máy.** Kiến trúc và ESLint đạt. Unit 666 đạt, 3 bỏ qua. Hiệu năng 15/15, tích hợp 47/47 và 5 kịch bản UI đạt. Kiểm tra riêng 35/35 ca bảng và tham chiếu sau khi sửa chú thích chân trang.

## Bảng tại chỗ, khung soạn hai cột, thẻ Phụ lục và Tài liệu tham khảo trong 0.11.5 (31/12/2026)

- **Tự khớp cột:** với mẫu hai cột, `fitTwoColumnTable` thử giữ cỡ chữ, rồi 8 pt, rồi xuống dòng trong ô. Bảng chỉ trải hai cột khi cả ba cách không vừa 252 pt. Bảng đặt “Không xuống dòng trong ô” giữ nguyên dòng.
- **Bảng rộng tại chỗ:** `WideTables.js` thu lại phần trang đã xếp, chia đều hai cột, đặt bảng ngay dưới rồi chạy tiếp. Không thêm gói TeX. Bảng không còn vừa trang thì lên đầu trang sau.
- **Khung soạn thảo:** mẫu IEEE hiện hai cột 252 pt, dùng chung phép khớp bảng với PDF. Cửa sổ hẹp thì thu nhỏ trang, không đổi cách ngắt dòng. Bài 56 trang: lần chia lại trang lâu nhất 1.356 → 70 ms.
- **Ba thẻ:** Bài viết, Phụ lục, Tài liệu tham khảo là ba phần của cùng một tài liệu, nhận theo tiêu đề. Phụ lục mới tạo đứng trước danh mục. Mẫu hai cột chạy nối tiếp, mẫu một cột sang trang mới, đổi được trên thẻ. Mục trong phụ lục đánh số A, B.
- Trong mẫu hai cột, “Ngắt trang” nay sang trang mới thay vì chỉ sang cột kế tiếp.
- `audit:ci` hỏng vì hai cảnh báo mới; đã nâng `tar` 8.2.3 và `minimatch` 11.0.31 trong lockfile, nay đạt. `cargo audit` cũng hỏng; đã nâng `zbus` 5.19.2 và `zvariant` 5.15.2, hai gói không có trong bản dựng Windows và macOS.
- Kiểm thử: unit, electron và tooling 660 đạt, 3 bỏ qua; tích hợp với XeLaTeX và Pandoc thật 45/45, gồm phụ lục đứng trước danh mục gõ tay lẫn sinh từ BibTeX; giao diện 37/37; hai bài kiểm tra XeLaTeX riêng, lint, kiến trúc, build và `audit:ci` đạt. Không đổi mã Rust; `cargo check --locked` cả workspace và `cargo audit` đạt, không chạy lại test Rust.
- Thử riêng 80 tài liệu ngẫu nhiên bằng XeLaTeX: không mất, lặp hay sai thứ tự nội dung. Một tài liệu dày bảng (18 bảng) còn một cột trống; một tài liệu dư 3,2 pt chiều cao, mã LaTeX gốc cũng bị. Trong tài liệu thưa bảng, 78/171 bảng rộng nằm cùng trang với đầu đoạn liền trước, 87 ở trang kế, 6 xa hơn. Chín hạt giống được giữ làm test hồi quy.
- **Giới hạn:** số trang trong khung soạn chỉ gần đúng vì phông chữ và ngắt từ khác PDF; bảng không vừa trang thì khung soạn để trống phần còn lại, còn PDF cho chữ chạy tiếp. Bảng cao hơn một trang vẫn chiếm trang riêng. Sửa tiêu đề “Appendix” hay “References” thành tên khác thì phần đó trở về Bài viết. Chưa kiểm trên macOS, app Tauri thật và tài liệu thật của người dùng.

## Sửa bố cục bảng hai cột trong 0.11.4 (31/12/2026)

- **Lỗi do 0.11.2:** bảng rộng đặt bằng `\twocolumn[...]` nên luôn ngắt trang và bỏ trống cột phải. Nay dùng `table*` đầu trang kế tiếp, bảng hẹp dùng `table` tại chỗ nếu đủ chỗ; giới hạn float được nới và cột dùng `\raggedbottom` để không kéo giãn khoảng trống. Bảng rộng vì vậy có thể đứng sau vài đoạn tiếp theo, đúng thông lệ bài IEEE.
- Tên “Table N.” gõ riêng được căn giữa cùng bảng, cách đường kẻ 4 pt, và cấp số cho tham chiếu chéo (trước đây ra `??`). Đoạn “Note.”, “Source:”, “Ghi chú:”, “Nguồn:” ngay sau bảng đi cùng bảng. Áp dụng cả với bảng dài.
- Độ rộng bảng ước theo bề rộng chữ thay cho số ký tự, nên bảng vừa một cột ở lại trong cột. Bảng chỉ chuyển sang `longtable` toàn trang khi ước tính cao quá một trang.
- Mẫu dựng lại theo ảnh người dùng gửi: IEEE Conference 13 → 10 trang, không cảnh báo tràn khung ở cả hai mẫu IEEE.
- Rà toàn bộ thay đổi 0.11.1–0.11.3. Ngoài bảng, chỉ thấy thêm một lỗi: công thức dài có thể xuống dòng trong ngoặc `f(a,\quad b)`. Đã sửa trong `DisplayMath.js`.
- Kiểm thử: unit 655 đạt, 3 bỏ qua; nâng cấp với XeLaTeX thật 28/28 (chạy ba nhóm, một nhóm hỏng lúc khởi động khi chạy cùng lúc với các bài khác, chạy lại riêng đạt; chưa rõ nguyên nhân); đọc lại qua Pandoc và Excel 13/13; giao diện 36/36; Rust toàn workspace, lint, kiến trúc và build đạt.
- **Giới hạn:** bảng cao hơn một trang vẫn dùng `\onecolumn`, nên trang trước và sau nó có thể còn chỗ trống. Tên bảng dài có chú thích cuối trang vẫn là đoạn riêng. Chưa kiểm trên macOS, chưa chạy app Tauri thật và chưa thử trên chính tài liệu của người dùng.

## Bản vá công thức 0.11.3

- Kiểm tra trên bản sao tài liệu hai cột với 7 hình và 7 số công thức. Trước sửa hai công thức tràn 32,03 và 93,76 pt, một đường dẫn tràn 128,98 pt. Sau sửa XeLaTeX tạo 19 trang, không báo tràn khung, đủ 7 số. Khoảng cách nhỏ nhất từ công thức tới số là 13,7 pt.
- Trong bản thảo, số công thức dài từng chồng 95,08 px, sau sửa cách ký hiệu cuối 16,33 px và cuộn được. Chromium kiểm tra cả công thức ngắn và dài. Đạt kiểm thử tọa độ PDF, đối chiếu bộ sinh tăng dần và sửa công thức qua Pandoc. Giữ nguyên môi trường toán nhiều dòng, mã riêng và giao diện.
- Tag v0.11.2 đã đẩy và đang chờ máy chạy của GitHub tại thời điểm chuẩn bị v0.11.3. Phân biệt kết quả cục bộ với kết quả phát hành trên Actions.

## Bản vá PDF 0.11.2

- Đã sửa tiêu đề cấp 3 trong IEEE Conference và Journal, gồm lệnh có sao và không sao. Kiểm tọa độ XeLaTeX với đoạn văn, danh sách, công thức, bảng, tiêu đề kế tiếp và hình. Trong mẫu đối chiếu hai cột, 23/24 tiêu đề bị nối dòng trước vá, sau vá cả 24 đứng riêng.
- Đã giữ thứ tự bảng ngắn hai cột và ghép tên gõ riêng với bảng chưa có tên. Mẫu đối chiếu có 9/11 bảng tách tên hoặc bị vượt qua trước vá, sau vá 11/11 đúng thứ tự. Bảng rộng bắt đầu trang mới, có thể tăng số trang. Kiểm đọc lại qua Pandoc khi sửa tên hoặc đoạn kế tiếp. Không viết lại mã riêng.
- Kiểm thử cục bộ đạt 81 bài LaTeX và bảng, 36 bài tích hợp nâng cấp và đọc lại. Hai bài PDF chạy lại sau khi mở rộng các loại nội dung. Theo dõi bộ cài và CI trên tag v0.11.2.

Theo dõi từng bước, phép đo trước/sau và giới hạn trong [kế hoạch tối ưu 0.11.0](OPTIMIZATION-0.11.0.md).

**30/12/2026 · PERF-03, PERF-05, PERF-09 vẫn một phần.** [Vòng 2](OPTIMIZATION-0.11.0.md#kết-quả-vòng-2) trên Tauri Windows, 10.000 đoạn, ba lượt mỗi bản. Trung vị p95 đến khung hình 351,4 → 207,6 ms, heap sau gõ 412,6 → 118,4 MiB. Bộ nhớ riêng sau gõ 2.171 → 2.079 MiB nhưng trước gõ tăng 1.797 → 2.013 MiB. Cần đo tiếp bộ nhớ lúc mở và bố cục. Chưa giảm RAM ở 3.000 đoạn.

Tài liệu này theo dõi các mục trong bản đánh giá kỹ thuật được gửi ngày 13/12/2026. Trạng thái chỉ được chuyển sang hoàn thành khi có mã nguồn hoặc phép kiểm tra xác nhận. Giữ nguyên giao diện ứng dụng.

Xem [đánh giá hệ thống 0.11.0 ngày 29/12](SYSTEM-REVIEW-0.11.0.md) để đối chiếu các kế hoạch. [Rust và Tauri](RUST-MIGRATION-PLAN.md) đã tích hợp trên main, [kho dữ liệu](DATA-ARCHITECTURE-PLAN.md) có mã D1–D7. Phạm vi xác minh còn khác nhau giữa Windows, macOS Intel và Apple Silicon. Kế hoạch trước đó gồm [backend và CI](BACKEND-UPGRADE-PLAN.md) và [nâng cấp hệ thống](SYSTEM-UPGRADE-PLAN.md).

## Giai đoạn 1 — Hiệu năng và tài nguyên

| ID | Hạng mục | Trạng thái | Tiêu chí hoàn tất |
|---|---|---|---|
| PERF-01 | Dựng công thức nội dòng theo vùng nhìn | Hoàn thành | Gộp đo cho công thức lặp; UI cuộn, fallback accessibility và công thức đơn nhất đã qua. Benchmark 400 công thức sau hoàn nguyên nhánh thử nghiệm đạt |
| PERF-02 | Tối ưu công thức khối và công thức khác nhau | Chưa hoàn thành; thử nghiệm bị loại | Nhánh unique/block giảm DOM và độ trễ gõ nhưng tăng khởi động và RSS ở cả ba kịch bản; giữ render đầy đủ an toàn, thiết kế tiếp hướng ít chi phí hơn |
| PERF-03 | Xử lý tăng dần theo vùng tài liệu thay đổi | Một phần | Regression trên fixture 5.000 đoạn xác nhận delimiter/formula recognition chỉ truy vấn vùng sửa khi gõ ký tự thường (2 tests). 28/12/2026: thêm 5 test so nhận dạng theo vùng với nhận dạng cả tài liệu (dán nhiều chỗ, xóa ngược thứ tự, nối đoạn, hoàn tác/làm lại); sửa hai lỗi: nối hai đoạn `$x` và `y$` không thành công thức, hoàn tác tự đổi lại dấu `$` người dùng gõ. Chưa xác minh mọi transaction/editor plugin và tài liệu cực lớn bằng desktop. Đã tối ưu tra dấu phân trang và đếm từ theo khối, kiểm tra ngắt trang bằng Chromium đạt. Còn độ trễ ở tài liệu rất dài. |
| PERF-04 | Chuyển tác vụ CPU nặng sang Worker | Hoàn thành phần rà soát dự án | Regex/spellcheck và Project Review chạy Worker; snapshot chia lô có thể hủy, giữ ngữ nghĩa ảnh/tài nguyên, giới hạn 128 MiB; parity/cancel 19/19 và Project Review UI đạt |
| PERF-05 | Quản lý ngân sách cache và RAM | Một phần | Cache KaTeX 4 MiB/4.000 mục; HTML pool giới hạn 4 MiB/editor và 12 MiB toàn app. `npm run test:perf` 13/13 xác nhận eviction, giới hạn dùng chung giữa editor, và formula sau khi pool bị từ chối vẫn render đầy đủ. Inline math UI + fallback UI đạt sau sửa lỗi. Ngân sách chung cho PDF/Word/media và soak RAM vẫn còn thiếu. Tauri 10.000 đoạn dùng 2.171 MiB riêng ngay sau nhập, tăng 222 MiB. Cần đo thêm bộ nhớ lúc nghỉ và khi mở nhiều tài liệu. |
| PERF-06 | Tạo thumbnail và tải ảnh theo nhu cầu | Một phần | Preview chỉ bật từ 8 ảnh, source PNG/JPEG >1.800 px và data URL ≤650 KiB ký tự. Stage height parity, UI, lint và desktop build đạt. 5 cặp ảnh tổng hợp 2.400 px cho thấy Electron median/peak −30/−70 MiB, nhưng renderer peak +24 MiB và cuộn +15,6%; giữ gate >1.800 px. Ảnh thực >650 KiB và kích thước khác chưa đo |
| PERF-07 | Tối ưu phân trang và PDF Preview/canvas | Hoàn thành | Giới hạn 96 MiB bitmap cho 3 trang cùng bộ đệm, 2 cache văn bản và tọa độ ước tính 8 MiB mỗi loại. Zoom chỉ yêu cầu trang đang dựng. Tối đa 4 lượt đo khổ trang nền và 3 lượt đọc văn bản mỗi lần tìm. Kiểm tra Chromium và tìm trong PDF thật đạt. |
| PERF-08 | Tối ưu hàng đợi biên dịch PDF | Hoàn thành | Chỉ chạy một tác vụ và giữ yêu cầu mới nhất. Gộp yêu cầu làm mới trùng, giữ PDF đúng khi undo, chống khôi phục nhầm tab sau khi băm dữ liệu. Khi đang biên dịch tài liệu nhỏ, 22 phím đạt P95 3,1 ms tới lúc DOM đổi. |
| PERF-09 | Bộ benchmark hỗn hợp và độ bền | Một phần | Đã chạy desktop bảng 1.000 hàng, văn bản và tiếng Việt 3.000 đoạn, 1.000 công thức khác nhau (một lượt). 29/12 thêm một lượt 10.000 đoạn trên Electron, p95 gõ đến DOM 249,2 ms, tự lưu đủ. Ba lượt 400 đoạn tiếng Việt mỗi vỏ, p95 ước lượng đến khung hình Tauri/Electron 22,6/23,2 ms. Tauri 10.000 đoạn đã đo trước/sau, p95 đến khung hình 809,2 → 432,2 ms khi không ghi CPU. Còn ảnh, IME thật và đo dài hạn. |

## Giai đoạn 2 — Kiến trúc và bảo trì mã nguồn

| ID | Hạng mục | Trạng thái | Tiêu chí hoàn tất |
|---|---|---|---|
| ARCH-01 | Tiếp tục tách src/main.jsx | Đã làm một phần | Tách ApplicationDialogs và các hook template, assets, source, formula, workspace import/navigation, keyboard commands, dialog focus, view/layout và snapshot actions; main.jsx còn 1.014 dòng (từ 1.321), thêm useToolDrawerActions. Lượt này: ESLint, 11/11 unit, architecture budget 5/5, diff check và document-frame UI đạt; trước đó project-tabs/math-keyboard/workspace-snapshots UI cũng đạt. Còn menu/render composition và cross-feature handlers chưa có ranh giới nhỏ an toàn |
| ARCH-02 | Tách DocumentSerializer.js | Đã làm | Facade API tương thích 6 dòng; math normalization và template/citation rendering được tách theo chức năng; serializer/math tests 54/54, lint và 5 XeLaTeX mẫu đạt |
| ARCH-03 | Tách Bibliography.js | Đã làm | Facade 667 → 6 dòng, logic chia 6 module, API cũ giữ nguyên, 103 tests và lint đạt |
| ARCH-04 | Tách WordDocument.js | Đã làm | Facade 4 dòng, tách Pandoc AST, import, export và LaTeX source; rich-text/Word roundtrip/upgrade đạt |
| ARCH-05 | Tách PdfPreviewPane.jsx | Đã tách phần viewer/render | Tách pane, viewer, canvas, quản lý bitmap và trích xuất văn bản. Kiểm tra hủy render và giới hạn tài nguyên PDF. |
| ARCH-06 | Dọn code/dependency/CSS không dùng và trùng lặp | Rà soát tĩnh một phần | Không có module nguồn chưa dùng được xác nhận; một dependency dev là ứng viên cần kiểm tra packaging trước khi bỏ |
| ARCH-07 | Kiểm soát độ phức tạp và kích thước bundle | Đã làm bước đầu | `npm run check:architecture` báo top source và chặn vượt ngân sách 5 tệp trọng điểm; generic thresholds chỉ cảnh báo. `WorkspaceData.js` đã tách sanitizer 348 → 182 dòng, module mới 173 dòng, facade `sanitizeWorkspace` giữ nguyên; budget 5/5, 80/80 broad tests và lint đạt. 21/12/2026: hộp thoại ít dùng (bảng lệnh, quản lý, tài liệu tham khảo, thư viện bảng, gợi ý công thức) và `fflate` nạp khi cần; JS khởi động 1.636.733 → 1.451.303 byte. Gói Windows chỉ giữ locale Chromium `vi`, `en-US`: thư mục 607 → 560 MB. Chi tiết ở [DESKTOP-SIZE.md](DESKTOP-SIZE.md) |
| ARCH-08 | Sắp xếp lại thư mục mã nguồn | Hoàn thành trên Windows; macOS chưa build thử | Mã chia theo miền, kiểm thử tách khỏi mã nguồn, service không phụ thuộc giao diện; ứng dụng và dữ liệu người dùng không đổi. Chi tiết ở mục [18/12/2026](#tái-cấu-trúc-thư-mục-ngày-18122026) |

## Giai đoạn 3 — Toàn vẹn dữ liệu và khôi phục

| ID | Hạng mục | Trạng thái | Tiêu chí hoàn tất |
|---|---|---|---|
| DATA-01 | Nhật ký chỉnh sửa để khôi phục | Hoàn thành | Nhật ký checkpoint (`electron/storage/recovery-journal.cjs`) ghi nền sau lần lưu chính; nếu lần lưu chính lỗi thì ghi ngay. Lưu 40 MB: 1.878 → 221 ms. Chưa thử mất điện thật |
| DATA-02 | Mô phỏng crash, mất điện, hết dung lượng, tệp khóa | Đã thêm fault tests; môi trường thật còn thiếu | Mô phỏng ENOSPC sau ghi một phần và EBUSY lúc rename; workspace cũ còn nguyên, temp được dọn, queue hồi phục. Chưa thử ổ đĩa thật/mất điện/khóa tiến trình thật |
| DATA-03 | Phiên bản ghim, đặt tên và so sánh | Đã làm | Ghim snapshot trên máy, đặt tên, diff và khôi phục; kiểm thử ghim qua retention/restart đạt |
| DATA-04 | Hợp nhất xung đột đồng bộ | Đã gỡ cùng tính năng đồng bộ (23/12/2026) | Chi tiết cũ ở commit `0da9d6b` |
| DATA-05 | Xác minh gói .vls và di trú định dạng | Hoàn thành | CRC32 kiểm tra sau giải nén; test archive hỏng, CRC sai, encrypted, ZIP64/multi-disk, symlink, traversal, duplicate, >300 entry, size limit, MIME và legacy migration đạt 10/10 |
| DATA-06 | Khôi phục theo chương hoặc đoạn | Hoàn thành | Khôi phục theo chương hoặc đoạn, có xem trước và Undo. Ghép đoạn theo nội dung, đoạn đã xóa được chèn lại thay vì ghi đè đoạn bên cạnh |

## Giai đoạn 4 — Tính năng học thuật

| ID | Hạng mục | Trạng thái | Tiêu chí hoàn tất |
|---|---|---|---|
| ACAD-01 | Kiểm tra toàn bộ luận văn trước khi nộp | Hoàn thành phần trong ứng dụng | Nhảy từ kết quả rà soát bị từ chối nếu khối đã đổi. Bấm cảnh báo tràn lề PDF mở đúng dòng mã LaTeX, bị khóa khi PDF đã cũ (`tests/ui/pdf-layout-warning-ui.mjs`). Không phát hiện mọi đối tượng ngoài lề |
| ACAD-02 | Từ điển tiếng Việt chuyên sâu ngoại tuyến | Một phần | Worker dùng `dictionary-vi` 3.0.0 và nhận thuật ngữ cá nhân/dự án. `npm run test:spellcheck` đạt 16/16. Test Node với dữ liệu từ điển thật xác minh Worker yêu cầu đúng tài nguyên giả lập, tái sử dụng từ điển khi thuật ngữ không đổi, tách thuật ngữ giữa dự án, giữ vị trí dấu Unicode và bỏ qua công thức, khóa trích dẫn, đường dẫn LaTeX. 28/12/2026: `spellcheck-desktop.mjs` đạt với tiếng Việt trên app desktop (chưa đóng gói): vị trí chữ tách dấu, sửa lỗi, từ cá nhân/dự án, đóng và mở lại. Còn chạy bài đó trên bản đóng gói và đánh giá độ bao phủ thuật ngữ học thuật thực tế. |
| ACAD-03 | Danh mục từ viết tắt | Hoàn thành | Nhận diện định nghĩa, dùng trước định nghĩa, mục không dùng/không nhất quán, bỏ qua code/công thức, export LaTeX; unit 15/15 và Project Review UI đạt |
| ACAD-04 | Danh mục ký hiệu toán học | Hoàn thành | Gán ý nghĩa, nhảy tới công thức, xuất LaTeX; giữ nội dung đang gõ khi đóng bằng Escape |
| ACAD-05 | Tìm kiếm toàn dự án nâng cao | Hoàn thành | Có lọc định dạng, trích dẫn và phạm vi bản tổng hợp, regex Worker, bỏ dấu, xem trước, thay thế và hoàn tác; unit và Project Review UI đạt |
| ACAD-06 | Quản lý chương và biên dịch một phần | Một phần | Test biên dịch chương 7/7 bảo vệ thứ tự và nhãn khi di chuyển chương. Chọn một chương dùng cấu hình/mẫu của chương đó, bỏ tài nguyên và mã riêng của chương bị loại, không chèn ngắt trang đầu. Chọn lại toàn bộ khôi phục thứ tự, cấu hình và cảnh báo xung đột. 28/12/2026: `npm run test:chapters:desktop` đạt trên app desktop với giao diện đã dựng: PDF và gói LaTeX của một chương, toàn bộ, đổi thứ tự; đã vào CI macOS. Còn chạy trên bản đóng gói. |
| ACAD-07 | Word và Excel fidelity | Một phần | Báo cáo phần chuyển đổi, hỗ trợ cấu trúc học thuật và nhiều sheet. Đã sửa cách đếm cột Excel ẩn, 3/3 kiểm thử nhập đạt. Còn giới hạn như [báo cáo](FEATURE-EXCHANGE.md). |
| ACAD-08 | Zotero thật, collections và DOI | UI mock đạt; dịch vụ thật chưa xác nhận | Collections/tags/DOI/ISBN/cache offline và chọn metadata; UI smoke và mock IPC 5/5; Local API thật không chạy trên máy này |
| ACAD-09 | OCR công thức/tài liệu | Một phần | Xem trước, xác nhận trước khi gửi, sửa kết quả và thử nhiều công thức |
| ACAD-10 | Theo dõi thay đổi và nhận xét | Chưa làm | Thêm/xóa/nhận xét, chấp nhận/từ chối và xuất bản sạch |

## Giai đoạn 5 — Chất lượng phát hành

| ID | Hạng mục | Trạng thái | Tiêu chí hoàn tất |
|---|---|---|---|
| REL-01 | Benchmark trước/sau nhiều lượt | Hoàn thành cho công thức lặp | Chạy xen kẽ trên cùng máy: 0.8.0 năm lượt, 0.7.3 bốn lượt (một lượt hỏng), xem PERFORMANCE-0.8.0.md. Kịch bản khác mới có một lượt |
| REL-02 | Soak test 2–8 giờ và 100 chu kỳ tài liệu | Chưa làm | RAM ổn định, không rò rỉ tăng dần |
| REL-03 | Ma trận RAM 8/16 GB và Windows | Chưa làm | Không treo, giới hạn tài nguyên hợp lý |
| REL-04 | macOS Intel và Apple Silicon thực tế | Chưa làm | Cần máy macOS; đã cross-compile là chưa đủ |
| REL-05 | Nâng cấp/gỡ cài đặt và bảo toàn dữ liệu | Một phần | Cập nhật bản cũ, mở dữ liệu cũ, giữ workspace. Kiểm Electron → Tauri → Electron → Tauri trên hồ sơ tạm đạt, giữ nội dung, lịch sử và lựa chọn. Còn cài đặt, cập nhật và gỡ thực tế. |
| REL-06 | Báo cáo phát hành hoàn chỉnh | Đang làm | [Báo cáo 0.11.0](SYSTEM-REVIEW-0.11.0.md) có số liệu và giới hạn. Bổ sung kiểm thử toàn workspace vào cả hai job phát hành, còn xác minh trên CI sau thay đổi và kiểm bộ cài thực tế |

## Việc đã được xác nhận từ đợt trước

- Benchmark Electron với 10, 400, 1.000 và 3.000 đoạn, 43 phím gõ và 10 lần Enter. Độ trễ đo đến thay đổi DOM, chưa đo pixel đầu ra.
- Với 3.000 đoạn có công thức lặp: độ trễ gõ trung vị 111,1 → 28,7 ms; RAM khi gõ 1.279,7 → 819,4 MiB; CPU 6,12 → 3,64%. Đây là một lượt cho mỗi cỡ và một tập công thức lặp, chưa đại diện cho mọi tài liệu.
- Kiểm thử cuộn 500 công thức giữ chiều cao tài liệu và hiển thị đầy đủ công thức trong vùng nhìn.
- Tách hai tệp điều phối: main.jsx 1.941 → 1.375 dòng; EditorPane.jsx 684 → 364 dòng.
- Backend 329 đạt, 2 bỏ qua; kiểm thử nâng cấp 22/22; package Windows và khởi chạy exe đã qua.
- Giữ nguyên giao diện, không đưa redesign đã bị từ chối vào ứng dụng.

## Cách điều phối

Mỗi agent phải nêu ID backlog, file production/test được sửa, kết quả test và giới hạn còn lại. Các thay đổi được tích hợp theo giai đoạn. Chỉ chuyển trạng thái sang hoàn thành sau kiểm thử xác nhận. Hạng mục cần máy hoặc dịch vụ bên ngoài được ghi rõ là chưa xác nhận.

## Kế hoạch thực hiện DATA-01, DATA-06, ACAD-04 — 13/12/2026

Ba ID dưới đây được giao trực tiếp trong yêu cầu hiện tại. Giữ nguyên các thay đổi đang có trong worktree; chỉ thêm module riêng và nối vào điểm tích hợp cần thiết.

| ID | Thiết kế và phạm vi | Xác nhận hoàn tất |
|---|---|---|
| DATA-01 | Thêm nhật ký checkpoint workspace có giới hạn dung lượng, ghi nguyên tử trước lần lưu chính và chỉ dùng khi checkpoint mới hơn dữ liệu tải được. Giữ API renderer hiện có; không thay đổi retention snapshot ghim. | Kiểm thử journal hỏng/giới hạn/lỗi ghi; tải lại được checkpoint sau mốc snapshot gần nhất và giữ nguyên đường fallback hiện tại nếu journal cũ hơn hoặc không đọc được. |
| DATA-06 | Thêm helper khôi phục phần tài liệu từ snapshot đã chọn: chương/section theo heading và đoạn theo vị trí trong section. Hiển thị bản xem trước trước khi áp dụng; áp dụng qua transaction editor để hỗ trợ Undo. | Unit test ranh giới heading, tài liệu không heading, đoạn thiếu và không sửa snapshot; UI xác nhận preview, apply và Undo. |
| ACAD-04 | Thêm scanner ký hiệu cho công thức trong các chương được biên dịch, vị trí điều hướng theo math path, trường ý nghĩa do người dùng gán và export LaTeX có escape. Lưu định nghĩa cùng project qua sanitizer để đi theo backup/import/sync. | Unit test nhận diện/giới hạn/vị trí/escape; UI gán ý nghĩa, nhảy tới công thức, giữ định nghĩa sau sanitizer và xuất LaTeX. |

Tệp dự kiến: module mới `electron/storage/recovery-journal.cjs`, `src/services/workspace/PartialRestore.js`, `src/components/versions/PartialRestore.jsx`, `src/services/math/MathSymbolCatalog.js`, `src/components/math/MathSymbolCatalog.jsx`; test riêng cho các module. Các điểm tích hợp có thay đổi sẵn trong worktree (`electron/main.cjs`, `src/components/versions/VersionHistory.jsx`, `src/components/review/ProjectTools.jsx`, sanitizer và `docs/development/IMPLEMENTATION-PLAN.md`) chỉ nhận patch hẹp, sau khi đối chiếu diff hiện tại.

## Cập nhật triển khai ngày 13/12/2026

- **ACAD-01, một phần:** rà soát luận văn hiện phát hiện thêm nhãn trùng, tiêu đề rỗng, hình thiếu mô tả thay thế, khóa tài liệu tham khảo trùng và khóa sai định dạng. Kiểm thử `tests/ui/project-review-ui.mjs` và ESLint đạt. Chưa kiểm tra đầy đủ lỗi dàn trang hình/bảng/công thức trong PDF.
- **PERF-01, điều tra và tích hợp:** cùng lượt dựng tài liệu lớn từng xếp hàng hàng trăm phép đo lặp lại cho một nhóm KaTeX, làm thay khung giữ chỗ và tạo đỉnh RAM. Bản mở rộng mới qua UI harness với 400 công thức lặp + một công thức đơn nhất: 352 lần thay khung, chiều cao 20.650 px không đổi qua đầu/cuối/giữa/đầu; công thức đơn nhất có nhãn hỗ trợ khi ở xa và KaTeX đầy đủ khi nhìn thấy. Còn cần chạy lại kiểm tra fallback accessibility sau khi Vite ổn định.
- **PERF-01, sau hoàn nguyên:** giữ cơ chế nhóm công thức lặp, gộp phép đo và đo lại sau khi font tải xong. UI harness repeated/unique và fallback accessibility đều đạt; desktop build đạt. Một lượt 400 công thức: sẵn sàng 2.698 ms, RAM Electron/renderer khi gõ 575/226 MiB, độ trễ text P95 11 ms và Enter P95 18,7 ms. So với baseline 400 trước tối ưu (RAM 598/237 MiB, text/Enter P95 19,2/32 ms), RAM và độ trễ thấp hơn; cần năm lượt để kiểm soát nhiễu.
- **PERF-02, thử nghiệm bị loại:** prototypes unique-inline/block giảm DOM và gõ P95 ở ba ca, nhưng đều làm thời gian mở/RSS tăng. Với 3.000 unique inline: mở 9.856 → 13.655 ms, Electron/renderer nghỉ 1.580/1.233 → 1.626/1.283 MiB; 1.000 unique block: mở 4.675 → 5.467 ms, RAM nghỉ 909/544 → 918/570 MiB. Các JSON được giữ riêng với hậu tố `experimental-rejected`; mã sản phẩm đã hoàn nguyên về render đầy đủ cho unique/block. UI prototypes vẫn xác nhận layout/page markers/accessibility, nhưng chưa đạt tiêu chí hiệu năng.
- **PERF-02, giới hạn đã đo:** prototype unique 1.000 giảm typing P95 124,4 → 26,3 ms và DOM 97.057 → 56.998; unique block giảm P95 125,3 → 34,6 ms và DOM 97.002 → 55.352. Không đủ bù cho thời gian mở/RAM tăng; cần giải pháp khác trước khi bật lại.
- **ACAD-05** đã có tùy chọn bỏ dấu tiếng Việt cho tìm và thay thế văn bản. So khớp trên chuỗi gốc, giữ vị trí khi qua nhiều định dạng và dấu tổ hợp, tôn trọng hoa thường và tách riêng regex. `node --test tests/unit/review/prose-search.test.mjs tests/unit/review/project-review.test.mjs tests/unit/editing/text-search.test.mjs` đạt 27/27 và ESLint đạt. Đã thêm kịch bản trong `tests/ui/project-review-ui.mjs`, chờ lượt chạy giao diện sau PERF-05.
- **ACAD-07, Excel fidelity tests:** `npm run test:excel` đạt 2/2; kiểm tra thứ tự các sheet hiển thị, bỏ sheet/cột ẩn, giá trị công thức đã lưu, ngày theo epoch 1904, từ chối đường dẫn sheet traversal và địa chỉ ô lệch hàng. ESLint đạt. `test:excel` được đưa vào `test:project-tools` (on-demand; không chạy trong `check` mặc định). Đây là test fixture, chưa kiểm tra độ tương thích với mẫu workbook thực tế đa dạng.
- **DATA-05, kiểm thử và sửa lỗi toàn vẹn:** thêm xác minh CRC32 cho mọi entry sau giải nén trong `ArchiveService.js`; test phát hiện trước đây CRC sai vẫn được nhận. `tests/unit/workspace/archive-integrity.test.mjs` đạt 10/10, gồm CRC mismatch, encrypted flag, multi-disk, ZIP64 sentinel, symlink, traversal, duplicate case-insensitive, >300 entries, decompression limit, MIME mismatch và archive v1 cũ. Cả hai file test mới chạy trong `npm run test:unit`.
- **DATA-02, kiểm thử lỗi lưu:** `tests/electron/storage/workspace-store-failure.test.cjs` đạt 2/2, ESLint đạt. Mô phỏng ENOSPC sau khi ghi 32 byte và EBUSY transient/persistent ở rename; bản cũ vẫn đọc được, tệp tạm được dọn và lần ghi kế tiếp chạy bình thường. Chưa mô phỏng đầy ổ đĩa vật lý, mất điện hoặc khóa file từ process khác.
- **REL-01, công cụ tổng hợp:** thêm `npm run bench:typing` và `npm run bench:typing:summary`; script ghép theo kịch bản/kích thước, tính median và số mẫu cho từng metric, đồng thời bỏ qua metric bị thiếu. `tests/tooling/summarize-typing-bench.test.mjs` đạt 3/3. Cần thu đủ năm lượt sau cùng một desktop build để có so sánh đáng tin.
- **ACAD-03, danh mục từ viết tắt:** `AcronymCatalog.js` nhận định nghĩa dạng tên đầy đủ/ký hiệu, dùng trước định nghĩa, mục không dùng và định nghĩa không nhất quán; bỏ qua code, link, công thức, mã riêng và chương bị loại; xuất đoạn LaTeX. Unit 15/15 và Project Review UI/export đạt.
- **ACAD-08, mở rộng Zotero:** thêm bộ sưu tập, nhãn, tìm DOI/ISBN, chọn metadata, cache trang/kết quả offline và whitelist IPC hẹp; `npm run test:ai` 16/16, mock `zotero.test.cjs` 5/5, ESLint và UI smoke `academic-imports-ui.mjs` đạt sau khi selector BibTeX được làm rõ. Local API thật `127.0.0.1:23119` timeout, chưa xác nhận với Zotero cài thật.
- **PERF-04, rà soát dự án:** `ProjectTools` tạo snapshot theo lô, yield mỗi 1.200 node, hỗ trợ hủy và chặn payload 128 MiB trước khi gửi Worker; giữ ảnh/assets để kết quả đối chiếu bằng luồng chính. Unit test kiểm tra parity ảnh hợp lệ/hỏng, hủy và một mảng 5.000 block đạt 19/19; ESLint và `project-review-ui` đạt.
- **PERF-01, kiểm thử bổ sung:** test agent thêm `tests/ui/inline-math-viewport-fallbacks-ui.mjs`; đường dưới ngưỡng, bật accessibility và thiếu `IntersectionObserver` đều giữ MathML/KaTeX và LaTeX. Chạy cùng kiểm thử cuộn 500 công thức, snapshot và tài nguyên dự án.
- **DATA-03, đã xác nhận:** lịch sử phiên bản có ghim trên máy, đặt tên, diff và khôi phục. Kiểm thử ghim qua retention/khởi động lại đạt.
- **DATA-04, một phần:** đưa `project-sync.configure` vào hàng đợi độc quyền với các thao tác enable/join/disconnect, từ chối configure sau khi dịch vụ dừng. Agent dữ liệu harden đọc snapshot/backup để chỉ đọc file thường, bỏ qua entry thư mục/hỏng và serialize truy cập với retention. Workspace-store đạt 9/9, workspace-store cùng project-sync từng đạt 22/22 trước khi thêm hardening cuối. Regression test riêng cho race configure đang được viết.
- **ARCH-01, đang làm:** tách `ApplicationDialogs.jsx` cùng các hook `useTemplateActions.js`, `useDocumentAssets.js`, `useSourceEditing.js`, `useFormulaActions.js`, `useWorkspaceImports.js`, `useAppKeyboardActions.js` và `useWorkspaceNavigation.js`. Các hook mới sở hữu state/action của ảnh-tài nguyên, source, công thức, nhập workspace, phím tắt toàn cục và điều hướng/tạo tài liệu. `main.jsx` còn 1.074 dòng (trước lượt này 1.321). Giao diện giữ nguyên; ESLint, image preview mặc định/fallback, image captions, document-frame, spellcheck/source, formula recognition, math-keyboard, `test:project-tools`, keyboard shortcuts UI và `project-tabs-ui` đạt. Các nhóm action khác vẫn còn.
- **PERF-05, cập nhật:** agent giới hạn cache KaTeX ở 4 MiB/4.000 mục; mình bổ sung giới hạn 4 MiB cho HTML pool mỗi editor. Công thức đơn nhất không giữ thêm HTML trong pool. ESLint, kiểm thử đường dự phòng và cuộn 500 công thức đạt. Chưa có ngân sách chung cho PDF và ảnh.
- **PERF-07, phân trang và PDF.** `PageLayout.js` duyệt DOM tuần tự và bỏ qua widget ngắt trang. Kiểm thử 1.003 khối sau phân trang đo 0 lần gọi `nodeDOM`. Canvas giữ nguyên kích thước hiển thị, giảm mật độ điểm ảnh khi bitmap vượt trần. Cache giữ tối đa 12 trang tọa độ và 2.048 trang văn bản. Giới hạn bitmap và cache không bao gồm bộ nhớ nội bộ của pdf.js, GPU hoặc chuỗi văn bản tạm cho lần tìm hiện tại.
- **PERF-07, kết quả đo.** `tests/ui/pdf-viewer-cancel-ui.mjs` xác nhận zoom 200% với DPR 2 chỉ gọi lại 2/12 trang, cả 4 buffer bị hủy đều về 0 pixel và khi chuyển trang chỉ có 3 canvas. `tests/benchmarks/pdf-preview-bench.mjs` tìm đoạn lặp trong 250 trang đã chuẩn hóa (445.892 ký tự). Trung vị 5 lượt sau một lượt làm nóng giảm từ 186,52 xuống 1,07 ms, riêng phần tìm kiếm JavaScript. Xem `artifacts/pdf-preview-before.json` và `artifacts/pdf-preview-after.json`. Test 2.100 trang mô phỏng xác nhận khi tìm lại chỉ trích xuất 52 trang nằm ngoài cache.
- **PERF-08, kết quả đo.** 20 yêu cầu làm mới cùng nội dung đồng thời giảm từ 2 lần gọi biên dịch xuống 1. Với 2.000 lần sửa liên tiếp, số lần phát trạng thái xuống React giảm từ 2.000 còn 1. Kiểm thử scheduler, text sync và compiler đạt 46/46, ESLint đạt. `tests/integration/pdf-batching-smoke.mjs` kiểm tra Go/XeLaTeX, PDF thật, định vị đoạn, xuất, xếp hàng và giữ chế độ thủ công khi tải lại. Một lượt Chromium ghi nhận cả 22 phím ASCII trong lúc yêu cầu biên dịch kéo dài 1.430 ms, độ trễ từ keydown tới DOM đổi có trung vị 1,8 ms và P95 3,1 ms. Xem `artifacts/pdf-batching/typing.json`. Mẫu nhỏ này chưa đo thời gian vẽ, bộ gõ tiếng Việt hoặc tài liệu cực lớn.
- **DATA-04, phần serialize trạng thái đồng bộ:** `project-sync.configure` dùng chung hàng đợi độc quyền với enable/join/disconnect và bị từ chối sau shutdown. Test cạnh tranh configure/enable, configure/join ở cả hai thứ tự, stop/configure đạt.
- **DATA-04, regression hợp nhất:** `tests/electron/sync/lan-sync.test.cjs` kiểm tra ba peer sửa cùng task từ một snapshot, retry không nhân đôi xung đột, chọn giữ cả hai lưu đủ ba bản; kiểm tra ba chiều gộp ghi chú độc lập, từ chối sửa đồng thời cùng ghi chú và không để snapshot cũ ghi đè bản nhận mới. `npm run test:sync` đạt 52/52, ESLint và `git diff --check` đạt. Không phát hiện lỗi production; thử nghiệm nhiều peer vẫn chạy qua dịch vụ HTTP cục bộ, chưa đo độ tin cậy trên nhiều thiết bị vật lý.
- **DATA-02/DATA-05, backup:** `workspace-store` tuần tự hóa list/read với retention, dùng `lstat` và bỏ qua directory/junction không phải tệp thường. Snapshot directory/junction không được list/read/recover. Pin snapshot sống qua rotation/restart và có kiểm thử.
- **ACAD-01, kiểm tra luận văn:** bổ sung cảnh báo tiêu đề rỗng, ảnh thiếu alt, duplicate label/BibTeX key và key sai định dạng. `tests/unit/review/project-review.test.mjs` bao phủ các trường hợp này; UI Project Review đạt. Vẫn thiếu kiểm tra toàn bộ cảnh báo layout PDF và ảnh/bảng vượt lề.
- **PERF-06, tải ảnh và ngân sách xem trước:** HTML và editor dùng `loading="lazy"`/`decoding="async"`. Tài liệu từ 8 ảnh chỉ tạo thumbnail runtime khi ảnh PNG/JPEG có cạnh lớn hơn 1.800 px và data URL không vượt 650 KiB ký tự; ảnh nhỏ, định dạng/nguồn không hỗ trợ, ảnh vượt giới hạn và lỗi giải mã giữ đường dẫn ảnh gốc. Cache LRU giữ tối đa 8 MiB/48 mục, tối đa hai lần giải mã đồng thời; node tài liệu, `.vls`, Word/PDF/LaTeX vẫn giữ và xuất ảnh gốc. `image-preview-cache.test.mjs` đạt 2/2; preview UI với ảnh 2.400 px và kiểm tra ranh giới/fallback 1.800 px, original-fallback UI, captions UI và ESLint đạt. Sau khi đặt trước tỷ lệ khung hình gốc, UI kiểm tra cho stage cao 18.889 px ở cả chế độ thumbnail và ảnh gốc. Không đổi schema hoặc giao diện.
- **PERF-06, benchmark có kiểm soát 1.800 px:** `tests/benchmarks/results/perf06-image-preview-controlled-clean.json` ghi 5 cặp Electron foreground, đảo thứ tự original/thumbnail; cùng accessibility tắt, 30 ảnh JPEG 1.800×1.200, warmup 2.5 giây, 31 vị trí cuộn và chờ 350 ms mỗi vị trí. Median original → thumbnail: startup 1.55 → 2.31 giây; cuộn 12.10 → 13.88 giây; renderer median 143.3 → 160.0 MiB, peak 147.3 → 171.8 MiB; tổng Electron median 570.8 → 574.5 MiB, peak 627.4 → 610.4 MiB. Mức CPU peak trung vị mẫu là 9.8% → 8.31%. Thumbnail giảm ảnh đang decode sau sweep từ 30 xuống 1, cache tối đa 202.568 byte (~198 KiB). Với nguồn 1.800 px, overhead startup/cuộn và renderer RSS không đáng để bật mặc định.
- **PERF-06, benchmark có kiểm soát 2.400 px:** `tests/benchmarks/results/perf06-image-preview-large-controlled.json` ghi thêm 5 cặp cùng giao thức trên 30 JPEG tổng hợp 2.400×1.600 (mọi data URL dưới giới hạn 650 KiB). Median original → thumbnail: startup 1.29 → 1.88 giây; cuộn 12.08 → 13.97 giây (+15,6%); renderer median 151.3 → 164.9 MiB, peak 154.5 → 178.7 MiB; tổng Electron median 592.1 → 562.0 MiB, peak 664.2 → 593.9 MiB. CPU peak 7.92% → 7.75%; ảnh đang decode 30 → 1; cache 189.899 byte (~185 KiB). Tổng Electron giảm rõ với fixture lớn, nhưng renderer tăng và cuộn chậm hơn; giữ gate hiện tại. Đây là ảnh tổng hợp, nên lợi ích với ảnh chụp thực, ảnh trên giới hạn URL và các kích thước khác chưa xác minh; peak lấy mẫu mỗi 500 ms có thể bỏ lỡ spike ngắn.
- **PERF-06, giảm bitmap trung gian:** `ImageEncoder` đọc kích thước PNG/JPEG trong 64 KiB đầu và yêu cầu `createImageBitmap` thu nhỏ ảnh trên 1.800 px trước khi canvas nén. Fallback giữ nguyên cho WebP/GIF/SVG/AVIF, JPEG không có SOF trong 64 KiB và browser không hỗ trợ tùy chọn. Không đổi `.vls`/ảnh xuất. 26 rich-text/document-data tests và Word roundtrip đạt.
- **ARCH-05, đã tách component.** `PdfPreviewPane.jsx` dùng `PdfViewer.jsx` và `PdfPageCanvas.jsx`. `PdfCanvasBudget.js` tính tỷ lệ và điều phối đo khổ trang. `PdfPageText.js` quản lý trích xuất và cache chữ theo tài liệu.
- **ARCH-03, đã tách:** `Bibliography.js` còn 6 dòng re-export API cũ; parser, reference display, citation analysis, citation style, BibTeX edit và import nằm trong sáu module. 56 bibliography/citation tests và 47 cross-callsite tests đạt; ESLint đạt.
- **ARCH-04, đã tách:** `WordDocument.js` còn 4 dòng facade API; các module trong `src/services/exchange/` tách Pandoc AST, import, export và LaTeX source. Rich-text 16/16, Word roundtrip regression và upgrade 22/22 đạt; ESLint đạt.
- **Kiểm thử mới:** 5 tệp `tests/electron/sync/project-sync.test.cjs`, `tests/electron/storage/workspace-store.test.cjs`, `tests/unit/review/project-review.test.mjs`, `tests/unit/math/math-node-transforms.test.mjs`, `tests/unit/document/rich-text.test.mjs` đạt 63/63. Bao phủ race đồng bộ, backup junction, project review, vượt ngân sách KaTeX và lazy image. Sau thay đổi filter bibliography theo task, `tests/unit/review/project-review.test.mjs` chạy lại 10/10 và lint đạt.
- **ARCH-02, hoàn tất:** `LatexNodeSerializer.js` nhận phần kết xuất node, citation, chú thích bảng và xem trước bảng; `DocumentMathNormalizer.js` nhận các nhánh chuẩn hóa công thức; `DocumentLatex.js` nhận kết xuất template và citation. `DocumentSerializer.js` giữ facade API tương thích còn 6 dòng. Serializer/math tests 54/54, lint và 5 mẫu biên dịch XeLaTeX đạt.
- **PERF-09, mở rộng khả năng harness:** `typing-desktop-bench.mjs` hỗ trợ bốn kịch bản công thức, văn bản lớn, bảng 6 cột và tài liệu/nhập tiếng Việt. Kích thước tối đa là 10.000 công thức hoặc đoạn văn và 1.000 hàng dữ liệu; generator tạo fixture tại chỗ, không giữ bộ dữ liệu lớn. `tests/tooling/typing-desktop-bench.test.mjs` kiểm tra sinh 10.000 công thức, các fixture văn bản/bảng/tiếng Việt và giới hạn CLI/generator. `npm run test:perf` đạt 11/11. Đây là kiểm tra năng lực tạo fixture, chưa phải kết quả đo renderer; chỉ bốn kịch bản công thức từng chạy smoke ở cỡ 10 trên dist cũ. Còn phải benchmark desktop các cỡ lớn, bảng, tiếng Việt, ảnh và soak; bộ gõ tiếng Việt hiện đo `beforeinput` và không mô phỏng IME.
- **PERF-03/05, kiểm thử hồi quy unit:** `tests/unit/editor/performance-regressions.test.mjs` đạt 2/2 và ESLint đạt. Trên tài liệu 5.000 đoạn, FormulaDelimiters và nhận diện Unicode khi gõ ký tự thường chỉ truy vấn vùng thay đổi, không duyệt/tuần tự hóa toàn tài liệu. Cache KaTeX được xác nhận đẩy HTML cũ ra khi vượt 4 MiB và vẫn tái sử dụng công thức gần đây. Chưa kiểm thử tràn ngân sách HTML pool của inline math trong trình duyệt; benchmark desktop/soak 10k+, bảng, ảnh và bộ gõ tiếng Việt vẫn cần phần cứng/renderer đóng gói.
- **ARCH-06, rà soát tĩnh:** kiểm tra 161 module nguồn và xác minh module duy nhất bị đồ thị import tĩnh bỏ sót, `ProjectSyncData.js`, đang được Electron nạp động. Không xóa file/dependency/CSS vì chưa xác nhận mục nào không dùng. 33 dependency runtime có import trực tiếp; dependency dev không khớp import chủ yếu được gọi qua cấu hình hoặc npm scripts. `@electron/fuses` là ứng viên cần xác minh với packaging trước khi cân nhắc bỏ.
- **ARCH-07, có cổng kích thước:** thêm `scripts/check-architecture-budget.mjs` và `npm run check:architecture`, chạy đầu `npm run check`. Ngân sách byte+dòng bảo vệ `main.jsx`, `DocumentSerializer.js`, `Bibliography.js`, `PdfPreviewPane.jsx`, `EditorPane.jsx`; thiếu một tệp quan trọng cũng làm kiểm tra thất bại. Chạy hiện đạt cả 5. Sau khi tách `PdfPageCanvas`, báo cáo không còn cảnh báo generic.

## Rà soát và hoàn thiện ngày 15/12/2026

### Lỗi tìm thấy trong phần làm dở và cách sửa

- **DATA-01:** nhật ký từng chặn mọi lần lưu cho tới khi nén xong. Nay ghi nền, giãn nhịp theo chi phí đo được và dọn tệp tạm còn sót.
- **DATA-06:** ghép đoạn theo số thứ tự có thể ghi đè nhầm đoạn. Nay ghép theo nội dung. Test của mục này trước đó đang hỏng và chưa nằm trong lệnh npm nào.
- **Đóng gói:** `build.files` chỉ lấy `src/services/*.js`, thiếu thư mục con `bibliography/` (nay là `citations/`) mà tiến trình Electron cần khi đồng bộ. Đã sửa cho cả Windows và macOS; `tests/tooling/package-closure.test.mjs` chặn lỗi tái diễn.
- **Soạn thảo:** khi bảng đứng đầu tài liệu, nhảy về đầu bằng phím rồi gõ có thể mất chữ. Đã sửa trong `ManuscriptExtensions.js`, có test trong `editor-pane-ui.mjs`.
- **ACAD-03/04:** hai nút xuất trùng tên "Tải danh mục LaTeX"; nút ký hiệu đổi thành "Tải danh mục ký hiệu (LaTeX)".
- **Benchmark:** kịch bản tiếng Việt không đo được phím Enter và lỗi dọn hồ sơ tạm làm mất kết quả. Đã sửa cả hai.
- **CI:** `npm run audit:ci` chỉ bỏ qua ba cảnh báo của glob/minimatch trong electron-builder (không đi theo ứng dụng); cảnh báo mới vẫn làm CI đỏ. CI chạy thêm test:project-tools, test:perf và check:architecture.

### Phản biện các mục còn lại

- **PERF-02:** giữ quyết định loại. Nhánh thử làm mở tài liệu chậm hơn và tốn RAM hơn.
- **PERF-05 (ngân sách RAM chung), ARCH-01, ARCH-06:** không làm tiếp khi chưa có số liệu cho thấy vấn đề. PDF, ảnh và công thức đều đã có giới hạn riêng; main.jsx nằm trong ngân sách.
- **ACAD-10 (theo dõi thay đổi):** đụng tới mô hình tài liệu, Word, LaTeX và đồng bộ. Nên là một phiên bản riêng, không ghép vào 0.8.0.
- **ACAD-08, REL-03, REL-04, một phần DATA-02/DATA-04:** cần Zotero đang chạy, máy RAM thấp, máy macOS hoặc nhiều thiết bị. Chưa xác nhận.
- **REL-02:** chưa chạy soak 2–8 giờ.
- **ACAD-02:** `dictionary-vi` ghi giấy phép GPL. Cần quyết định trước khi phát hành công khai.

### Kiểm tra cuối

`npm run check` đạt: JS 419 đạt, 2 bỏ qua; đồng bộ 53; cập nhật 27 đạt, 1 bỏ qua; nâng cấp 23; Go và lint đạt. Các bộ giao diện, PDF thật, Electron desktop và `test:project-tools` đạt. Đóng gói Windows dạng thư mục đạt. Chưa đóng gói hay chạy trên macOS, chưa chạy CI cho các thay đổi này.

## Tái cấu trúc thư mục ngày 18/12/2026

**ARCH-08.** Chỉ đổi vị trí và tên tệp, sửa đường dẫn import và lệnh npm. Cây thư mục và quy tắc phân lớp: [ARCHITECTURE.md](ARCHITECTURE.md#cấu-trúc-thư-mục).

- `electron/`: các tệp chia vào `app/`, `documents/`, `storage/`, `sync/`, `integrations/` và `platform/{mac,win}/`.
- `src/`: component, hook và service chia theo miền. `math-input.js` và `unicode-scripts.js` chuyển vào `src/services/math/`; `services/bibliography/` thành `src/services/citations/`; `services/word/` thành `src/services/exchange/`.
- `mac/`, `win/`, `deploy/sync-relay/`, `sandbox/` và biểu tượng trong `build/` gom về `packaging/`. `build/` chỉ còn tệp sinh ra.
- Kiểm thử chuyển từ `scripts/`, `electron/` và `mac/` sang `tests/`. Hai tệp số liệu PERF-06 chuyển sang `tests/benchmarks/results/`.
- Tài liệu chia thành `docs/guides/`, `docs/development/`, `docs/releases/` và `docs/archive/`.
- Lệnh npm: `test:unit` thay `test:backend` và chạy mọi kiểm thử đơn vị, Electron, công cụ. Bỏ `backend:build:windows` vì trùng `backend:build`.
- `backend/internal/service` giữ một package, không đổi.

Kiểm tra ngày 19/12/2026, trên Windows:

- `test:unit` 559 bài: 556 đạt, 3 bỏ qua; `test:upgrade` 23/23; `test:excel` 2/2; Go, lint, kiểm tra kiến trúc và build đạt.
- 26/29 kịch bản `tests/ui` đạt. `draft-notes-ui`, `spellcheck-ui` và `table-note-math-ui` lỗi giống hệt ở mã trước khi chuyển.
- Kịch bản Electron đạt ở chế độ dev và bản build, trong đó `desktop-smoke` chế độ dev phải chạy lại lần hai. Gói Windows dạng thư mục đạt bước xác minh; chưa tạo bộ cài NSIS.
- Trên gói Windows, `dark-text-pdf-desktop` hết thời gian khi chụp cửa sổ ẩn, giống hệt gói dựng từ mã cũ. `desktop-smoke` không chạy được với gói vì fuse tắt cổng inspect.
- Lỗi do việc chuyển gây ra đã sửa: `@source` của Tailwind chỉ còn quét `src/styles/`. `tests/tooling/layers.test.mjs` kiểm tra điều này.

**Giảm giật khi bôi đen và gõ (19/12/2026).** Bỏ qua đoạn ngoài màn hình giữa các lượt chia trang (`PageMeasure.js`, `PageSpacers.js`). `tests/ui/page-skipping-ui.mjs` xác nhận lượt đo nhanh cho ngắt trang giống lượt đo đầy đủ. Sau thay đổi: `test:unit` 558/561 đạt, 3 bỏ qua; `tests/ui` 27/30, ba kịch bản lỗi như trên; `desktop-smoke` bản build và `heading-numbering-desktop` đạt. Số đo: [PERFORMANCE-0.8.0.md](PERFORMANCE-0.8.0.md#độ-mượt-khi-bôi-đen-gõ-và-cuộn).

Giới hạn: phần macOS, CI và Docker của relay mới được rà soát bằng cách đọc mã, chưa build trên macOS, chưa chạy CI và chưa dựng image.

## Đợt sửa lỗi và cải thiện giao diện từ 22/12/2026

Mỗi việc xong được cập nhật ngay tại đây: kết quả, cách kiểm tra, phần còn dở. Phần backend (Go, `electron/sync`, DATA-04) chạy ở một phiên riêng và ghi tiến độ vào mục của nó bên dưới; phiên giao diện không sửa các tệp đó.

| Việc | Trạng thái | Kết quả và kiểm tra |
| --- | --- | --- |
| BUG-01 Ghi chú bảng: chèn/sửa công thức làm lỗi `Cannot read properties of null (reading 'commands')` | Đã sửa | Gốc lỗi: `TableView.update` của TipTap trả `false` khi bất kỳ thuộc tính nào đổi, nên mỗi lần sửa ghi chú/tiêu đề khung bảng bị dựng lại và trình soạn ghi chú bị hủy giữa lúc chèn. `StyledTableView.update` (`src/services/document/AcademicNodes.js`) chỉ dựng lại khi đổi loại node hoặc `style`. `tests/ui/table-note-math-ui.mjs` đạt (trước đó lỗi ở dòng 61). |
| BUG-02 `tests/ui/draft-notes-ui.mjs` hết thời gian ở dòng 33 | Đã sửa (lỗi kiểm thử) | Không phải lỗi ứng dụng. ProseMirror bỏ qua việc con trỏ về đầu tài liệu trong 200 ms sau khi editor nhận focus (coi là trình duyệt tự đặt lại vùng chọn); kịch bản bấm Home ~10 ms sau cú click. Kịch bản đợi 250 ms sau click. `draft-notes-ui` đạt |
| BUG-03 `tests/ui/spellcheck-ui.mjs` hết thời gian ở dòng 101 | Đã sửa | Hai lỗi thật. (1) Thanh "Công cụ bảng" (cao 100–165 px, nằm trên khung giấy) biến mất giữa mousedown và mouseup khi click từ bảng ra đoạn văn: tài liệu nhảy lên, cú click rơi vào chỗ khác (ở đây: click vào từ sai không mở gợi ý). `src/hooks/editor/useSteadyToolbar.js` giữ trạng thái thanh tới khi nhả chuột và cuộn bù tức thời (khung giấy cuộn mượt; `PageMeasure.run` khôi phục vị trí cũ nếu dùng cuộn mượt). Ở đầu tài liệu không có chỗ để bù nên vẫn dịch, nhưng cú click không bị lạc. (2) `SpellcheckClient` chỉ chạy một việc: lượt quét nền hủy yêu cầu gợi ý và ngược lại, hộp gợi ý có thể kẹt ở "Đang tìm gợi ý…". Tách hai luồng `scan`/`suggest` trong client và `spellcheck.worker.js`; gợi ý giữ theo từ đang mở thay vì `revision`. Kiểm tra: `spellcheck-ui` đạt 2/2 lần, `tests/ui/table-toolbar-steady-ui.mjs` mới đạt, `tests/unit/spellcheck/spellcheck-client.test.mjs` mới 2/2 |
| UI-01 Rà soát giao diện bằng ảnh chụp, lập danh sách vấn đề | Đã làm (lượt 1) | Chụp sáng/tối 1440 px, trong bảng, bảng lệnh, 1024 px, 390 px. Tìm thấy: (a) ô cỡ chữ cắt thành "Cỡ mặc đị"; (b) biểu tượng dính chữ trong nút thanh công cụ bảng; (c) thanh công cụ và menu tràn ngang ở ≤1024 px — cuộn được nhưng không có dấu hiệu còn nội dung; (d) thanh trạng thái 390 px xuống dòng, ô zoom bị che; (e) nhãn trong bảng tiếng Anh ("Table No.", "Caption", "Table title…") trong khi thanh công cụ bảng dùng "Số", "Chú thích"; (f) thanh "Công cụ bảng" cao 100–165 px chiếm chỗ trên khung giấy (xem BUG-03) |
| UI-02 Sửa các vấn đề giao diện tìm được | Một phần | Đã sửa (a): `.studio-ribbon-select-narrow` 94 → 112 px (`monochrome.css`); (b): `gap: 5px` cho nút `.studio-inline-tools` (`styles.css`); (f) giảm giật bằng `useSteadyToolbar`. Kiểm tra bằng ảnh chụp lại, `monochrome-ui-smoke`, `editor-pane-ui`, `keyboard-shortcuts-ui` đạt. (e) làm ở UI-04, thu gọn thanh ở UI-05; (c), (d) chuyển sang UI-06 |
| UI-03 Redesign giao diện | Đã làm: là giao diện duy nhất từ 23/12/2026 | Nền trắng khi sáng, đen khi tối; chi tiết, kết quả kiểm tra và giới hạn ở [UI-REDESIGN-PLAN.md](UI-REDESIGN-PLAN.md). Chưa kiểm tra trên macOS |
| UI-04 Nhãn bảng tiếng Việt (người dùng duyệt 22/12) | Đã làm | Ô trên trang giấy: "Số bảng", "Tên bảng", gợi ý "Tên bảng…" (aria-label "… trong bản thảo" để phân biệt với hộp thoại); hộp thoại Kiểu bảng cùng tên; danh sách lỗi chính tả ghi "Tên hình"/"Tên bảng" thay "Caption" (trước đây trùng "Chú thích" với chú thích cuối trang). LaTeX/Word xuất ra không đổi ("Table 5.2.2. …"). Tệp: `AcademicNodes.js`, `TableLibrary.jsx`, `SpellcheckSegments.js`, các kịch bản UI liên quan |
| UI-05 Thanh công cụ bảng một hàng (người dùng duyệt 22/12) | Đã làm | Còn: Kiểu bảng, Nhãn, ba nút căn ô, menu "Thêm" (`PopoverMenu`) chứa Hàng tiêu đề / thêm hàng-cột / gộp-tách ô / xóa (Xóa bảng tô đỏ). Bỏ hai ô Số và Chú thích khỏi thanh vì trùng với ô "Số bảng", "Tên bảng" ngay trên trang giấy. Thanh cao một hàng ở 1200 px (kiểm tra trong `table-toolbar-steady-ui`, cả thao tác thêm hàng qua menu). Sửa thêm: quy tắc `.studio-inline-tools input { min-width: 110px }` đè độ rộng ô Nhãn |
| UI-06 Màn hẹp: dấu hiệu tràn thanh công cụ/menu, thanh trạng thái 390 px | Chưa bắt đầu | Mục (c), (d) của UI-01 |
| TEST-01 Kịch bản UI phụ thuộc thời gian focus | Đã sửa | `review-fixes-ui` cũng bấm Ctrl+Home ngay sau click (cùng nguyên nhân BUG-02); thêm chờ 250 ms. Lần chạy đầy đủ sau UI-04/UI-05 (gồm cả thay đổi của phiên backend): lint đạt, `test:unit` 590/593 (3 bỏ qua), `tests/ui` 30/31 — `formula-recognition-ui` (kịch bản mới của phiên backend) lỗi một lần vì `.tiptap .katex` khớp 3 phần tử, chạy lại 2/2 đạt: cần chờ đúng công thức thay vì bộ chọn chung; build đạt (JS khởi động 1.459.843 byte), kiến trúc 5/5 |
| CV-01 Khu quản lý CV (người dùng yêu cầu 22/12, chỉ quản lý: không gợi ý, không chấm, không AI) | Đã làm | Thư mục có `kind: 'cv'`, bản theo vị trí có `cvBase` trỏ tới CV gốc (`src/services/workspace/CvWorkspace.js`); ẩn mục bằng dòng `%[ẩn]` (`src/services/latex/CvSections.js`); màn hình `src/components/cv/CvDesk.jsx`, dùng cho cả hai giao diện. CV chỉ có mã LaTeX: không chuyển sang bản thảo, `\title` không đổi tên CV. Kiểm tra: `tests/unit/workspace/cv-workspace.test.mjs` 7/7, `tests/ui/cv-ui.mjs` đạt ở hai giao diện, sáng và tối; biên dịch thật bằng backend Go và XeLaTeX một bản có mục ẩn. Còn: danh sách mục chỉ nhận lệnh `…section`, môi trường `…section` hoặc `\input`; đồng bộ (đang ẩn) chưa mang `kind` và `cvBase`; chưa chạy trên macOS và bản đóng gói |
| CLEAN-01 Bỏ phần không có tác dụng (người dùng yêu cầu 22/12) | Đã làm | Bỏ hai mục "Bản thảo: cuộn liên tục/từng trang" trong menu Xem (trạng thái không được đọc ở đâu). Bảng lệnh lọc trùng theo mã lệnh hoặc cùng một thao tác; bộ lọc cũ so nhãn nên không bao giờ khớp. Gỡ `copyLimited`, `validateWordZip`, `findBestMatch` và 221 quy tắc CSS không còn phần tử nào dùng (khoảng 19 KB, bảy tệp; không gồm `sheet.css`). Giữ `/api/health` và `clearMathRenderCache` vì kiểm thử tải và hiệu năng cần. Kiểm tra: `test:go` đạt; 24 kịch bản `tests/ui` đều đạt, tám kịch bản phải chạy lại (tranh tệp `public/spellcheck`, Vite nạp lại trang giữa chừng). `spellcheck-ui` và `sheet-ui` được so với bản không có thay đổi này: kết quả như nhau |
| USAGE-01 Bộ đếm mức sử dụng tính năng (người dùng yêu cầu 22/12) | Đã làm | 81 tính năng trong `src/services/usage/UsageCatalog.js`; đếm từ nút, menu, phím tắt, Ctrl+K và "/". Lưu ở `latex-usage-v1` (localStorage): mã tính năng, số lần, lần cuối; không có tên hay nội dung tài liệu. Xem ở Trợ giúp → Mức sử dụng tính năng, [hướng dẫn](../guides/USAGE-METER.md). Kiểm tra: `usage-meter.test.mjs`, `tests/ui/usage-ui.mjs` (hai giao diện, sáng và tối). Giới hạn: khớp theo tên nút nên đổi tên phải sửa danh mục (có kiểm thử báo); chưa thử trong bản đóng gói |
| BUG-04 Tiến trình chính báo `EPIPE: broken pipe` khi nơi mở app đóng trước | Đã sửa | `backend-client.cjs` ghi nhật ký vào `stderr` đã đóng. `electron/app/log-output.cjs` bỏ qua đúng lỗi này cho cả macOS và Windows. `tests/electron/app/log-output.test.cjs` tái hiện lỗi khi thiếu bản sửa |
| TEST-02 `test:upgrade` khi nhiều phiên chạy cùng lúc | Cần theo dõi | Hai lần chạy với `build/backend` chung, backend dừng giữa chừng ở hai chỗ khác nhau (14/23 và 20/23 đạt). Chín bài từng trượt đạt 9/9 với một bản backend riêng (`VIETLATEX_TEST_BACKEND_EXE`), thoát mã 0. Chưa xác định được thứ đã dừng backend chung |
| BE-01 Phiên backend: DATA-04 và nâng cấp đồng bộ cho cả macOS lẫn Windows | Đã gỡ (23/12/2026) | Mục "Phiên backend" bên dưới chỉ còn là lịch sử |

Kiểm tra chung sau mỗi việc: `npm run lint`, `npm run test:unit`, kịch bản `tests/ui` liên quan.

### Phiên backend

Đợt 1–5 (DATA-04: gộp xung đột và nâng cấp đồng bộ) nói về mã đã xóa ngày 23/12/2026; bản ghi đầy đủ nằm trong tệp này ở commit `0da9d6b`. Các đợt còn lại bên dưới vẫn đang dùng.

#### Đợt 6 (22/12/2026): tạm dừng đồng bộ, nhập Word/PDF thành bản thảo

Người dùng yêu cầu gác đồng bộ, thay bằng tải Word/PDF lên thành bản soạn thảo, đặt trong menu Tệp, không thêm nút. Việc này sửa cả tệp giao diện ngoài phạm vi ban đầu của phiên backend, theo yêu cầu trực tiếp của người dùng.

- **Ẩn đồng bộ (Windows và macOS như nhau):** `electron/main.cjs` chỉ tạo dịch vụ đồng bộ, hẹn giờ 5 giây và theo dõi ngủ/thức khi có `VIETLATEX_ENABLE_SYNC=true`, và khi đó mới truyền `--vietlatex-sync` cho cửa sổ. `electron/preload.cjs` chỉ đưa API `sync*` vào `desktopAPI` khi có cờ này. Các nút đồng bộ ở màn hình chính, đầu tài liệu, thanh trạng thái, bảng lệnh và menu vốn đã ẩn khi thiếu API. Tab **Đồng bộ** trong Cài đặt (`StudioManager.jsx`) nay cũng ẩn. Mã và hồ sơ đồng bộ giữ nguyên; `tests/desktop/lan-sync-desktop.mjs` và `project-sync-desktop.mjs` tự bật biến môi trường.
- **Nhập PDF:** `src/services/exchange/PdfImport.js` đọc lớp chữ bằng `pdfjs-dist` (đã có sẵn). Bộ đọc dựng dòng từ tọa độ, ngắt đoạn theo khoảng trống hoặc dòng thụt đầu sau dấu chấm, và nối đoạn văn sang trang sau khi câu chưa hết. Tiêu đề 1 đến 3 nhận theo cỡ chữ, hoặc theo số mục ("3.1 …", "3.1.1 …"). Số mục được bỏ khỏi tiêu đề vì LaTeX tự đánh số. Bộ đọc bỏ số trang và tiêu đề/chân trang lặp ở nhiều trang. Giới hạn: 50 MB, 1.000 trang, 2 triệu ký tự. PDF không có lớp chữ (bản quét) bị từ chối, kèm lý do rõ ràng; PDF có mật khẩu hoặc bị hỏng cũng báo lỗi riêng.
- **Menu Tệp:** mục "Nhập tệp Word (.docx)…" đổi thành "Nhập Word hoặc PDF (.docx, .pdf)…" trong `src/editor/FileActions.js`, chọn bộ đọc theo đuôi tệp. Không thêm nút mới. Xuất Word đã có sẵn (**Tệp → Xuất**), không đổi.
- **Kiểm tra:** `tests/unit/exchange/pdf-import.test.mjs` (3 test) tạo PDF thật trong test rồi đọc bằng `pdfjs-dist` legacy. Đã thử trên 3 PDF do LaTeX tạo trong `artifacts/`. Trên giao diện web (localhost:5174), mục mới nằm trong **Tệp → Nhập**; nhập `heading-numbering-desktop/document.pdf` tạo tài liệu mới có tiêu đề 1/2/3, mục lục và thông báo nhắc rà soát, không có lỗi console. Đã thử preload ở cả hai trạng thái: mặc định không có `exchangeSync`; có `--vietlatex-sync` thì có. Lệnh đã chạy: `npm run lint` đạt; `npm run test:unit` 593 bài, 590 đạt, 3 bỏ qua; `npm run test:sync` 80/80; `node --check` cho main/preload.
- **Còn lại / giới hạn:** chưa chạy `desktop-smoke.mjs` (đã sửa nhãn menu trong test) vì không chạy app Electron thật từ Claude. PDF chỉ giữ chữ, đoạn và tiêu đề: công thức, bảng, hình, chữ đậm/nghiêng không được dựng lại, và bố cục hai cột có thể lệch thứ tự. Không có OCR cho bản quét. Phần còn dở của đợt 5 (tài liệu delta trong `LAN-SYNC.md`) để lại tới khi bật lại đồng bộ.

#### Đợt 7 (22/12/2026): nhập PDF giữ công thức và bảng

Người dùng yêu cầu nhập PDF giữ cả công thức và bảng, dùng dự án mã nguồn mở sẵn có. Đã so sánh MinerU, Docling, docling.rs, Marker và RapidLaTeXOCR; chọn MinerU 4.4.6 bậc `basic` (ONNX, chạy bằng CPU) vì có đủ công thức, bảng và OCR mà không cần GPU.

- **Bộ đọc tùy chọn:** `electron/documents/pdf-engine.cjs` hỏi trước khi cài, tải uv (khóa SHA-256), Python riêng, các gói khóa hash trong `electron/documents/pdf-engine/*.txt` và mô hình vào `userData/pdf-engine`. Mỗi PDF được đọc trong tiến trình riêng, ngoại tuyến, trên bản sao tạm. Hủy hoặc thoát app thì dừng cả cây tiến trình; tiến trình im lặng quá lâu cũng bị dừng. Bộ đọc lỗi thì quay về cách đọc lớp chữ của đợt 6, kèm lý do. Phần riêng cho từng hệ điều hành nằm ở `electron/platform/{win,mac}/pdf-engine.cjs`.
- **Dựng bản thảo:** `PdfStructure.js` đổi kết quả thành tiêu đề, đoạn, công thức, bảng có ô gộp, danh sách, hình và chú thích cuối trang. `PdfTextCheck.js` đối chiếu với lớp chữ của PDF: dựng lại bảng bị gộp hàng, trả lại chữ bị nhận nhầm thành công thức, chèn ảnh gốc khi bảng thiếu số.
- **Giao diện:** không thêm nút. Tiến độ hiện ở thanh thông báo có sẵn; khi đang đọc, menu **Tệp → Nhập** có thêm mục hủy. `useWorkspaceImports.js` lưu tài liệu đang mở tại lúc nhập xong thay vì lúc bắt đầu, để không ghi đè phần vừa gõ trong lúc chờ.
- **Đo trên máy này (Windows, 16 luồng):** cài từ đầu 106 giây; PDF 8 trang 92 giây bằng CPU, 85 giây khi để MinerU tự chọn thiết bị, nên cố định CPU. Ba PDF mẫu có lớp chữ (tiếng Việt, hai cột tiếng Anh, có hình): công thức và bảng khớp bản gốc, biên dịch lại bằng XeLaTeX được cả ba.
- **Kiểm tra:** `npm run lint` đạt; `npm run test:unit` 608 bài, 605 đạt, 3 bỏ qua (mới: `pdf-engine.test.cjs` 8 bài, `pdf-structure.test.mjs` 7 bài); `npm run test:sync` 80/80; `npm run test:word:roundtrip` đạt (Word giữ công thức và bảng qua Pandoc, không đổi); `npm run build` đạt. Trên giao diện web với lớp desktop giả lập: nhập ba PDF, gõ và chuyển tài liệu trong lúc chờ, hủy; đều đúng.
- **Còn lại / giới hạn:** chưa chạy trong app Electron thật (hộp thoại hỏi cài, IPC) và chưa chạy trên macOS; bản khóa cho Mac chip Apple mới được kiểm tra là giải được phụ thuộc. Mac Intel chỉ lấy được chữ. OCR bản quét tiếng Việt mất dấu nhiều. Mô hình tải từ Hugging Face chưa khóa phiên bản. Mẫu thử ít và do LaTeX tạo; chưa thử PDF xuất từ Word hay bài báo dài. Xem [hướng dẫn](../guides/PDF-IMPORT.md).

## Dọn dẹp toàn hệ thống — 23/12/2026

Người dùng yêu cầu rà toàn bộ mã và tệp để làm app nhẹ, và đã chọn: xóa hẳn Bản cũ, xóa toàn bộ đồng bộ LAN/Internet, giữ Pandoc trong bộ cài. Bản đầy đủ cuối trước khi xóa là commit `0da9d6b`.

- **Đã xóa:** mã, giao diện, test, benchmark, gói máy chủ trung chuyển và hướng dẫn của đồng bộ; giao diện Bản cũ; bốn lớp CSS đè nhau (gộp thành `src/styles/shell.css`); hơn 300 rule và khai báo CSS không còn tác dụng; `docs/archive/`; ba script đo một lần; phông MathLive trùng phông KaTeX; phông WOFF/TTF dự phòng; `dm-sans`, `newsreader`, `@electron/fuses`; dấu vết từng bước cuộn trong hai tệp kết quả đo ảnh.
- **Số đo:** 603 → 551 tệp do git quản lý (tính cả hai tệp mới); mã JS/JSX/CSS/Python 48.966 → 43.329 dòng; giao diện đã dựng 7,6 → 6,8 MB; CSS 173 → 144 KB. `app.asar` bản Windows mới 7,3 MB.
- **Kiểm tra trên Windows:** `npm run check:full` 36/37 đạt (unit 545 đạt, 3 bỏ qua); 32 test giao diện trình duyệt đạt; `test:preview-layout` và `test:pdf-restore` đạt; `desktop:build:win:dir` và `verify-win-package.mjs` đạt. So kiểu hiển thị 99 trạng thái trước và sau khi gộp CSS: khác biệt nhìn thấy chỉ do bỏ lựa chọn Bản cũ; phông khối mã bị lệch đã trả về như cũ, sau đó chưa chụp so lại.
- **Test phải chuyển sang giao diện mới:** các bài Electron còn bấm menu Bản cũ; bài gộp PDF cần bấm xác nhận xuất; bài desktop mở ngăn thư viện vì chế độ chia đôi dưới 1680 px không có cột bên.
- **Còn lại / giới hạn:** `test:go:race` không chạy được (máy này chưa bật cgo). Chưa dựng và chạy trên macOS; `mac-packaged-smoke.mjs` đã đổi bộ chọn nhưng chưa chạy. Dung lượng bộ cài gần như không đổi: khoảng 560 MB, trong đó Electron 237 MB và Pandoc 223 MB. Dữ liệu đồng bộ cũ trong hồ sơ người dùng được để nguyên, app không đọc nữa.

### Đợt hai: mở từng tệp — cùng ngày

Người dùng yêu cầu rà thêm một lượt, mở từng tệp. Cây mã được chia chín khu, đọc hết rồi mới sửa những phát hiện đã kiểm chứng.

- **Đã dọn:** mười nút thanh công cụ luôn bị ẩn và ô cỡ chữ đi kèm; thuộc tính, ref và export không còn ai dùng; các hàm chép lặp (tên tệp an toàn, tải Blob, bỏ trích dẫn, tiểu từ trong họ, bỏ dấu khi tìm); khoảng 850 dòng CSS bị lớp sau đè; một độ đậm phông không dùng; việc lặp trong backend; test trùng; liên kết hỏng và câu còn nhắc đồng bộ trong tài liệu.
- **Đổi nhỏ về hành vi:** bộ cài đã tải của bản đang dùng hoặc cũ hơn được xóa khi mở app; thư mục PDF tạm được dọn sau khi cửa sổ hiện; không xử lý lại bản lưu cũ khi tệp khôi phục đã mới nhất; câu báo lỗi trình cài đặt nêu đúng Windows hoặc macOS.
- **Kiểm tra trên Windows:** phần chạy lại dùng một bản sao cây mã chụp khoảng 11:45, có cả phần backend đang sửa dở của phiên khác. Lint, ngân sách kiến trúc, unit (545 đạt, 3 bỏ qua, 0 lỗi) và Go đạt; 32/32 test giao diện trình duyệt đạt (hai bài trượt ở cây chính lúc đang bị sửa song song, đạt trên bản sao); phục hồi PDF, bố cục bản in và `desktop:build:win:dir` đạt. `check:full` đạt 36/37 tính cả các mục chạy lại: `test:stress` trượt khi máy đang tải nặng và một lần 1/144 do biên dịch quá 30 giây, lượt cuối 0/144 lỗi; `test:go:race` không chạy được vì chưa bật cgo.
- **So giao diện:** chụp 99 trạng thái trước và sau khi xóa CSS. Hai rule còn sống bị xóa nhầm (viền tài liệu đang mở trong thư viện, góc bo thanh tab Khung tài liệu) đã trả lại; chụp lại không còn điểm ảnh khác mốc. Chưa chụp được ngăn AI, trạng thái rê chuột/tiêu điểm và bản in.
- **Còn lại / giới hạn:** chưa dựng trên macOS. Sau các lượt kiểm tra trên, cây mã còn được các phiên khác sửa tiếp, nên cần chạy lại trước khi commit.
- **Năm lỗi thấy khi đọc:** lỗi ảnh ở màn Mã/CV, lệnh Xuất PDF trong bảng lệnh, nhảy tiêu đề, xem trước công thức và kiểm tra dự án chạy lại đã được sửa trong đợt ghi ở [SYSTEM-UPGRADE-PLAN.md](SYSTEM-UPGRADE-PLAN.md) (A-08 đến A-12). Phần còn sót, danh mục ký hiệu toán quét lại mọi công thức mỗi lần app vẽ lại, sửa ở `ProjectTools.jsx`: đọc một lần cùng lượt rà soát; `project-review-ui` và `math-symbol-catalog-ui` đạt.

## Lược bớt giao diện và PDF tiếng Anh — 23/12/2026

Người dùng duyệt sáu mục lược bớt sau đợt rà soát giao diện, và yêu cầu mọi chữ app tự sinh trong PDF là tiếng Anh.

- **PDF:** tiêu đề tóm tắt luôn là "Abstract" (bỏ lựa chọn "Tóm tắt"), mẫu báo cáo mở đầu bằng "Introduction", danh mục xuất ra là "List of Symbols" và "List of Abbreviations". Nội dung người dùng gõ giữ nguyên.
- **Chế độ xem:** Viết · Mã · PDF và Đối chiếu; Soi chỉ còn trong menu Xem; menu và bảng lệnh dùng cùng tên.
- **Bỏ ngăn "Thư mục và mục lục".** Khi không có cột bên, nút cạnh tên tài liệu mở menu mục lục và tài liệu cùng thư mục. Quản lý thư mục nằm ở màn hình chính.
- **Gọn:** thẻ khối bỏ kiểu đoạn, căn lề, danh sách (còn ở thanh trên và menu Định dạng); thanh dưới bỏ số khối, dòng LaTeX, số công thức; "Trang và tác giả" bỏ khỏi menu Định dạng; bỏ nút đổi nền ở cột bên, màn hình chính và menu trạng thái (còn ở menu Xem và Cài đặt; chế độ tập trung và CV giữ nút).
- **Trạng thái PDF:** chưa tạo, chưa cập nhật, đã cập nhật, đang tạo, có lỗi.
- **Theo phản hồi khi dùng thử:** thanh trên thêm danh sách đánh số và nút căn lề; thẻ khối bỏ "Chèn trích dẫn" và ẩn hẳn ở đoạn văn không có ghi chú, lỗi hay chữ đang chọn. Cột bên thu gọn được (nút ô vuông chia đôi hoặc menu Xem → Cột bên), app nhớ lựa chọn.
- **Kiểm tra trên Windows:** unit đạt; 32/32 test giao diện trình duyệt đạt; desktop smoke, đánh số tiêu đề, phục hồi PDF, gộp PDF và bố cục bản in đạt; `npm run lint` và ngân sách kiến trúc đạt. Một bài PDF được sửa theo việc bỏ thuộc tính `pageCount` của đợt dọn dẹp trước.
- **Còn lại / giới hạn:** chưa chạy trên macOS. Bảy lỗi từ đợt rà soát chưa sửa, gồm: chèn từ menu khi đang ở màn Mã làm mất phần mã tự sửa; bấm trạng thái PDF khi đối chiếu làm đóng khung PDF.

### Xóa tài liệu ở màn hình chính — Hoàn thành

Xóa tài liệu cuối giữ thư mục và trang trắng cho trình soạn thảo. Màn hình chính không tính trang này là tài liệu cho đến khi người dùng viết tiếp. Đã kiểm tra 57 ca workspace, ESLint và sheet-ui trên Chromium (xóa đơn, xóa nhiều, tải lại). Chưa thử trên bản Electron đóng gói. Giữ nguyên các tài liệu trắng cũ vì không có dấu phân biệt với tài liệu người dùng tự tạo.

### Số mục thủ công — Hoàn thành

Chọn một đoạn hoặc tiêu đề rồi dùng Số mục, hoặc bấm # hay số ở lề để đặt, sửa và bỏ số. Hỗ trợ ba cấp số thập phân, mỗi cấp tối đa ba chữ số. Tiêu đề chưa đặt số không còn tự tăng trong bản thảo, dàn ý và LaTeX sinh từ bản thảo. Không sửa mã LaTeX riêng. Đã kiểm tra lint, kiến trúc, build, sheet-ui trên Chromium và test:unit (568 đạt, 3 bỏ qua trên Windows, 0 lỗi). Kiểm tra đầu ra LaTeX bằng mã nguồn, chưa đối chiếu PDF đã biên dịch.

## Tiếp nối công việc của Claude và kiểm tra bản 0.9.0 ngày 23/12/2026

**Kết luận** — Bản Windows dùng thử đã đạt kiểm tra số mục trên PDF thật. Chưa đủ bằng chứng để công bố 0.9.0. Git chưa có thẻ v0.9.0 khi rà soát. Không đẩy thẻ trong bước lập kế hoạch vì workflow Release tự đăng bản cài.

### Đối chiếu lịch sử

- Đợt A–D trong [kế hoạch hệ thống](SYSTEM-UPGRADE-PLAN.md) đã ghi kết quả sau ghi chú “bảy lỗi” ở trên. Ví dụ A-01 bảo vệ mã riêng và A-02 giữ khung PDF khi đối chiếu đã có kiểm thử. Không mở lại cả nhóm chỉ vì ghi chú cũ. D-05 đổi yêu cầu từ tự đếm sang số tác giả nhập.
- Claude đã chuẩn bị phiên bản ở f72c5f3, bổ sung Pandoc ở db608db rồi dừng khi chờ CI. [Lượt 51366033895](https://github.com/dpm14092006-UIT/latex/actions/runs/51366033895) đạt quality, Windows và benchmark. macOS bị hủy.
- [Lượt 51370003408](https://github.com/dpm14092006-UIT/latex/actions/runs/51370003408) tại 4fc7753 đạt Windows và benchmark. macOS bị hủy, chưa rõ nguyên nhân. Quality dừng ở references-ui.mjs dòng 40 vì dữ liệu không có số vẫn đòi 1.1. Đã sửa bài kiểm tra để nhập 1.1, chèn tiêu đề phía trước không đổi số, sửa thành 2.1 giữ nguyên nhãn. Chạy riêng Chromium và ESLint hai tệp kiểm thử đều đạt. Chờ xác nhận lại toàn bộ CI.
- **REL-06, bằng chứng Windows** — npm run desktop:build:win và xác minh gói đạt. Tệp release-desktop/win/Viet-Latex-Studio-0.9.0-Setup.exe tại 4fc7753 có 143504911 byte, SHA-256 khớp 894503cbe9ba8ed0c9d4b172bf77e3d6a1eb272b47fd08f085c0f090da1246e1. Bộ cài chưa ký. Chạy tests/desktop/heading-numbering-desktop.mjs với DESKTOP_EXE trỏ tới win-unpacked và dữ liệu riêng. Đọc văn bản PDF và xem trang đã kết xuất đều xác nhận 3, 3.1, 3.1.1, đổi 2.5 thành 3.7 và bỏ 3.9. Bằng chứng cục bộ ở artifacts/manual-numbering-4fc7753/document.pdf. Chưa chạy trình cài lên máy thật, chưa kiểm tra mọi mẫu.

### Thứ tự thực hiện và điều kiện kết thúc

| Ưu tiên | Phần đang dở | Việc tiếp theo và bằng chứng cần giữ |
| --- | --- | --- |
| P0 | REL-06, ARCH-08 | Chạy Quality checks trên cùng SHA ứng viên. Đợi đủ quality, windows, compile-benchmark và macos. Kiểm tra lý do job bị hủy trên GitHub, tránh đẩy liên tiếp vì quality.yml hủy lượt cũ cùng nhánh. Nếu thiếu máy chạy, ghi job và trạng thái, chuyển sang P1. Chỉ kết luận đạt khi có kết quả của cả bốn job. |
| P0 | D-05, ACAD-06 | Kiểm tra PDF article, report và IEEE với số nhảy cấp, số sau đổi thứ tự chương, bỏ số, tham chiếu trong và khác chương, mục lục sau hai lượt biên dịch. Đối chiếu văn bản và ảnh trang, không có số lặp, nhãn hỏng hoặc số tự tăng. Tách mẫu tự định nghĩa bộ đếm khỏi mẫu chuẩn. |
| P0 | REL-05, DATA-02 | Trên máy ảo với dữ liệu giả, nâng cấp từ 0.8.0, thử xóa, mở lại, phục hồi từ sao lưu, gỡ và cài lại. Đối chiếu số tài liệu, nội dung, ảnh, mã riêng và nhãn. Mô phỏng tệp khóa, hết chỗ và ngắt tiến trình, yêu cầu giữ bản lưu hợp lệ gần nhất. Không chạy trên hồ sơ thật. |
| P1 | PERF-02/03/04/05/06/09, REL-01 | Đo lại cùng dữ liệu và máy trước khi tối ưu. Tách 5.000 đoạn, công thức khác nhau, ảnh lớn và tài liệu hỗn hợp. Lưu p95 khi gõ, thời gian mở, RSS và số lần quét toàn tài liệu. Chỉ giữ thay đổi cải thiện tác vụ mục tiêu mà không tái hiện tăng RAM và thời gian mở của PERF-02. |
| P1 | ACAD-01/02/07/08/09 | Đối chiếu rà soát luận văn, bộ thuật ngữ tiếng Việt, Word và Excel qua hai chiều, chú thích bảng và công thức. Lập danh sách sai khác theo tệp. Xác minh Zotero thật và OCR với dữ liệu mẫu được phép gửi, ghi riêng kết quả giả lập, ngoại tuyến và dịch vụ thật. |
| P1 | Backend và vận hành | Đối chiếu bước test:go:race trên Linux với SHA ứng viên. Chạy Docker thật và Biber thật trên mẫu có trích dẫn, kiểm tra PDF, nhật ký lỗi và hủy tiến trình. Ghi rõ công cụ còn thiếu theo [kế hoạch backend](BACKEND-UPGRADE-PLAN.md). |
| P2 | ARCH-01/05/06/07 | Đo lại kích thước bundle, kiểm tra đồ thị phụ thuộc, hủy render PDF và giới hạn bitmap. Chỉ tách phần có ranh giới rõ và kiểm thử bảo vệ. Chạy lint, check:architecture, unit, UI và build trước khi nhập thay đổi. |
| Chốt | REL-06 | Lưu SHA, liên kết CI, kết quả trên từng hệ điều hành, lỗi còn mở, mã băm và hướng dẫn phục hồi. Dựng lại từ đúng SHA đã chọn. Chỉ gắn thẻ và công bố sau khi có quyết định phát hành. |

**Phạm vi** — Dùng một phiên desktop cho mỗi phép đo để tránh nhiễu. Ghi kết quả từng lượt và xem lại diff trước khi chuyển trạng thái. ASK-01/02 cần quyết định riêng về khóa và chứng chỉ. Giữ nguyên ACAD-10, REL-02, REL-03, REL-04 cho mô hình khác. Không khôi phục đồng bộ LAN đã gỡ.

### Rà soát ba commit 3472b61, 4fc7753 và 0db708f — Hoàn thành

Đọc toàn bộ diff, thử thao tác thật trên Chromium và biên dịch PDF article, report, IEEE trước và sau thay đổi.

- **Đã sửa quanh số mục:** gõ “1 Introduction” làm mẫu in tiêu đề này hai lần; “Introduction” của mẫu vẫn tự mang số 1, kéo số công thức lệch với bản thảo; tham chiếu tới mục không số hiện “??” trong khi PDF in tên mục; Enter ở đầu tiêu đề để số lại ở dòng trống phía trên; vạch chọn đoạn đè lên số; hộp Số mục lệch phải; nhãn gợi ý chứa số nên sai sau khi đổi số.
- **Đã sửa ở phần xóa tài liệu:** bảng lệnh vẫn liệt kê trang trắng của thư mục đã xóa hết.
- **Đạt, không cần sửa:** gõ, xóa lùi, Home, chọn cả dòng và hoàn tác ở tiêu đề có số; chữ vừa gõ vào trang trắng rồi tạo tài liệu khác không mất; tải lại, đổi tên và xóa ở thư mục không mở.
- **Kiểm tra trên Windows:** 34/34 bài giao diện; unit 568 đạt, 3 bỏ qua, 0 lỗi; ESLint và ngân sách kiến trúc đạt; đánh số trên Electron với PDF thật đạt; bốn mẫu XeLaTeX, PDF dự án và Word hai chiều đạt. `upgrade.test.mjs` đạt 23/24, bài còn lại so số mục theo quy tắc cũ, đã sửa và chạy riêng đạt.
- **CI:** job macos bị hủy ở cả bốn lượt vì GitHub không cấp được máy macOS arm64 trong 15 phút, chưa chạy bước nào. Từ 24/12/2026 các job macOS chạy trên `macos-26-intel`; bộ cài vẫn là bản universal.
- **Giới hạn:** chưa chạy trên macOS thật. Tài liệu cũ mất số tự động, được xử lý ở mục dưới.

### Giữ số cho tài liệu cũ, nhận số gõ trước tiêu đề — Hoàn thành

- **Tài liệu cũ:** thiết lập `automaticHeadings`; tài liệu lưu trước 0.9.0 không có trường này nên vẫn được LaTeX đếm số. Tài liệu mới tắt sẵn. Không sửa chữ trong bài. Bản tổng hợp đếm số khi ít nhất một chương còn đếm.
- **Nhận số khi gõ:** rời dòng vừa gõ là nhận, không cần Enter. Mở hoặc bấm qua tài liệu không đổi gì; hoàn tác không bị nhận lại.
- **Sửa lỗi có từ trước:** `Fragment.findIndex` trả về một đối tượng dùng chung, nên đoạn dán có nhiều tiêu đề chỉ nhận tiêu đề cuối.
- **Kiểm tra:** 2.000 tài liệu sinh ngẫu nhiên trên bốn mẫu và mẫu mặc định cho mã LaTeX giống hệt f72c5f3, trừ hai khác biệt chủ ý (số tự gõ trong IEEE in nguyên văn; tham chiếu tới tiêu đề kiểu “Chương 2 …” hiện tên). `upgrade.test.mjs` đối chiếu số trong bản thảo với PDF thật ở article, IEEE và report, cả hai chế độ. Bài mới `tests/ui/heading-numbers-ui.mjs`.
- **Kết quả trên Windows:** 35/35 bài giao diện, unit 571 đạt, `upgrade.test.mjs` 24/24. Bài đánh số trên Electron hỏng một lần (app ngắt kết nối giữa chừng, lỗi gốc bị phần dọn dẹp che), sau đó đạt 6/6 lần; nhật ký Windows không ghi sự cố, chưa rõ nguyên nhân. Bài test đã sửa để giữ lỗi gốc.
- **Giới hạn:** dòng ngắn bắt đầu bằng số và chữ hoa, như “10 Kg gạo”, vẫn được hiểu là tiêu đề. Chưa chạy trên macOS thật.

### Phát hành 0.9.0 (REL-06) — Hoàn thành

- Thẻ `v0.9.0` tại 6684357, đăng ngày 24/12/2026: [trang phát hành](https://github.com/dpm14092006-UIT/latex/releases/tag/v0.9.0).
- [CI lượt 51393586642](https://github.com/dpm14092006-UIT/latex/actions/runs/51393586642) đạt đủ quality, windows, macos và compile-benchmark. [Lượt dựng 51395498559](https://github.com/dpm14092006-UIT/latex/actions/runs/51395498559) đạt cả hai hệ.
- Windows: 143504585 byte, SHA-256 `1b39450c22c27b93923696ea92a6bb558f710ceca780291b8b82115b23d83b56`. macOS universal: 740287529 byte, SHA-256 `39d43a69e6c7534b754597d4af2d79bde3d82294b3b722f19cba42d470b7ea6e`. Mã băm GitHub công bố, tệp `.sha256` và manifest khớp nhau.
- **Giới hạn:** bộ cài Windows chưa ký. Bản Mac cần macOS 26, chưa thử tay trên máy Mac. Chưa chạy trình cài và nâng cấp từ bản cũ trên máy thật (REL-05).
