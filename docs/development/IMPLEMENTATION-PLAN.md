# Kế hoạch triển khai toàn diện

Tài liệu này theo dõi các mục trong bản đánh giá kỹ thuật được gửi ngày 13/12/2026. Trạng thái chỉ được chuyển sang hoàn thành khi có mã nguồn hoặc phép kiểm tra xác nhận. Giữ nguyên giao diện ứng dụng.

## Giai đoạn 1 — Hiệu năng và tài nguyên

| ID | Hạng mục | Trạng thái | Tiêu chí hoàn tất |
|---|---|---|---|
| PERF-01 | Dựng công thức nội dòng theo vùng nhìn | Hoàn thành | Gộp đo cho công thức lặp; UI cuộn, fallback accessibility và công thức đơn nhất đã qua. Benchmark 400 công thức sau hoàn nguyên nhánh thử nghiệm đạt |
| PERF-02 | Tối ưu công thức khối và công thức khác nhau | Chưa hoàn thành; thử nghiệm bị loại | Nhánh unique/block giảm DOM và độ trễ gõ nhưng tăng khởi động và RSS ở cả ba kịch bản; giữ render đầy đủ an toàn, thiết kế tiếp hướng ít chi phí hơn |
| PERF-03 | Xử lý tăng dần theo vùng tài liệu thay đổi | Một phần | Regression trên fixture 5.000 đoạn xác nhận delimiter/formula recognition chỉ truy vấn vùng sửa khi gõ ký tự thường (2 tests). Chưa xác minh mọi transaction/editor plugin và tài liệu cực lớn bằng desktop. |
| PERF-04 | Chuyển tác vụ CPU nặng sang Worker | Hoàn thành phần rà soát dự án | Regex/spellcheck và Project Review chạy Worker; snapshot chia lô có thể hủy, giữ ngữ nghĩa ảnh/tài nguyên, giới hạn 128 MiB; parity/cancel 19/19 và Project Review UI đạt |
| PERF-05 | Quản lý ngân sách cache và RAM | Một phần | Cache KaTeX 4 MiB/4.000 mục; HTML pool giới hạn 4 MiB/editor và 12 MiB toàn app. `npm run test:perf` 13/13 xác nhận eviction, giới hạn dùng chung giữa editor, và formula sau khi pool bị từ chối vẫn render đầy đủ. Inline math UI + fallback UI đạt sau sửa lỗi. Ngân sách chung cho PDF/Word/media và soak RAM vẫn còn thiếu |
| PERF-06 | Tạo thumbnail và tải ảnh theo nhu cầu | Một phần | Preview chỉ bật từ 8 ảnh, source PNG/JPEG >1.800 px và data URL ≤650 KiB ký tự. Stage height parity, UI, lint và desktop build đạt. 5 cặp ảnh tổng hợp 2.400 px cho thấy Electron median/peak −30/−70 MiB, nhưng renderer peak +24 MiB và cuộn +15,6%; giữ gate >1.800 px. Ảnh thực >650 KiB và kích thước khác chưa đo |
| PERF-07 | Tối ưu phân trang và PDF Preview/canvas | Hoàn thành | Giới hạn 96 MiB bitmap cho 3 trang cùng bộ đệm, 2 cache văn bản và tọa độ ước tính 8 MiB mỗi loại. Zoom chỉ yêu cầu trang đang dựng. Tối đa 4 lượt đo khổ trang nền và 3 lượt đọc văn bản mỗi lần tìm. Kiểm tra Chromium và tìm trong PDF thật đạt. |
| PERF-08 | Tối ưu hàng đợi biên dịch PDF | Hoàn thành | Chỉ chạy một tác vụ và giữ yêu cầu mới nhất. Gộp yêu cầu làm mới trùng, giữ PDF đúng khi undo, chống khôi phục nhầm tab sau khi băm dữ liệu. Khi đang biên dịch tài liệu nhỏ, 22 phím đạt P95 3,1 ms tới lúc DOM đổi. |
| PERF-09 | Bộ benchmark hỗn hợp và độ bền | Một phần | Đã chạy desktop bảng 1.000 hàng, văn bản và tiếng Việt 3.000 đoạn, 1.000 công thức khác nhau (một lượt). Chưa chạy 10.000 đoạn, ảnh, bộ gõ IME, soak |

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
| DATA-04 | Hợp nhất xung đột đồng bộ | Hoàn thành; chưa thử trên nhiều thiết bị thật | Hợp nhất phần không xung đột và giữ cả hai phía khi cùng sửa. Gộp ba chiều theo ghi chú, trường, tệp tài nguyên, khối bản thảo tới từng câu/ô bảng, và bản ghi dự án; sửa trùng câu vẫn là xung đột có **Giữ cả hai**. Chi tiết ở mục [Phiên backend](#phiên-backend) |
| DATA-05 | Xác minh gói .vls và di trú định dạng | Hoàn thành | CRC32 kiểm tra sau giải nén; test archive hỏng, CRC sai, encrypted, ZIP64/multi-disk, symlink, traversal, duplicate, >300 entry, size limit, MIME và legacy migration đạt 10/10 |
| DATA-06 | Khôi phục theo chương hoặc đoạn | Hoàn thành | Khôi phục theo chương hoặc đoạn, có xem trước và Undo. Ghép đoạn theo nội dung, đoạn đã xóa được chèn lại thay vì ghi đè đoạn bên cạnh |

## Giai đoạn 4 — Tính năng học thuật

| ID | Hạng mục | Trạng thái | Tiêu chí hoàn tất |
|---|---|---|---|
| ACAD-01 | Kiểm tra toàn bộ luận văn trước khi nộp | Hoàn thành phần trong ứng dụng | Nhảy từ kết quả rà soát bị từ chối nếu khối đã đổi. Bấm cảnh báo tràn lề PDF mở đúng dòng mã LaTeX, bị khóa khi PDF đã cũ (`tests/ui/pdf-layout-warning-ui.mjs`). Không phát hiện mọi đối tượng ngoài lề |
| ACAD-02 | Từ điển tiếng Việt chuyên sâu ngoại tuyến | Một phần | Worker dùng `dictionary-vi` 3.0.0 và nhận thuật ngữ cá nhân/dự án. `npm run test:spellcheck` đạt 16/16. Test Node với dữ liệu từ điển thật xác minh Worker yêu cầu đúng tài nguyên giả lập, tái sử dụng từ điển khi thuật ngữ không đổi, tách thuật ngữ giữa dự án, giữ vị trí dấu Unicode và bỏ qua công thức, khóa trích dẫn, đường dẫn LaTeX. Còn kiểm chứng trên bản desktop đóng gói và đánh giá độ bao phủ thuật ngữ học thuật thực tế. |
| ACAD-03 | Danh mục từ viết tắt | Hoàn thành | Nhận diện định nghĩa, dùng trước định nghĩa, mục không dùng/không nhất quán, bỏ qua code/công thức, export LaTeX; unit 15/15 và Project Review UI đạt |
| ACAD-04 | Danh mục ký hiệu toán học | Hoàn thành | Gán ý nghĩa, nhảy tới công thức, xuất LaTeX; giữ nội dung đang gõ khi đóng bằng Escape |
| ACAD-05 | Tìm kiếm toàn dự án nâng cao | Hoàn thành | Có lọc định dạng, trích dẫn và phạm vi bản tổng hợp, regex Worker, bỏ dấu, xem trước, thay thế và hoàn tác; unit và Project Review UI đạt |
| ACAD-06 | Quản lý chương và biên dịch một phần | Một phần | Test biên dịch chương 7/7 bảo vệ thứ tự và nhãn khi di chuyển chương. Chọn một chương dùng cấu hình/mẫu của chương đó, bỏ tài nguyên và mã riêng của chương bị loại, không chèn ngắt trang đầu. Chọn lại toàn bộ khôi phục thứ tự, cấu hình và cảnh báo xung đột. Còn xác minh PDF xuất từ luồng chọn một chương/chọn toàn bộ trên bản đóng gói. |
| ACAD-07 | Word và Excel fidelity | Một phần | Báo cáo phần chuyển đổi, hỗ trợ cấu trúc học thuật và nhiều sheet |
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
| REL-05 | Nâng cấp/gỡ cài đặt và bảo toàn dữ liệu | Một phần | Cập nhật bản cũ, mở dữ liệu cũ, giữ workspace |
| REL-06 | Báo cáo phát hành hoàn chỉnh | Đang làm | Ghi số liệu, kiểm thử, hạn chế và tệp build |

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
| UI-03 Redesign giao diện | Một phần: đã là giao diện mặc định, chờ người dùng nghiệm thu | Nền trắng khi sáng, đen khi tối; chi tiết, kết quả kiểm tra và giới hạn ở [UI-REDESIGN-PLAN.md](UI-REDESIGN-PLAN.md). Bản cũ còn trong Cài đặt → Giao diện; chưa kiểm tra trên macOS |
| UI-04 Nhãn bảng tiếng Việt (người dùng duyệt 22/12) | Đã làm | Ô trên trang giấy: "Số bảng", "Tên bảng", gợi ý "Tên bảng…" (aria-label "… trong bản thảo" để phân biệt với hộp thoại); hộp thoại Kiểu bảng cùng tên; danh sách lỗi chính tả ghi "Tên hình"/"Tên bảng" thay "Caption" (trước đây trùng "Chú thích" với chú thích cuối trang). LaTeX/Word xuất ra không đổi ("Table 5.2.2. …"). Tệp: `AcademicNodes.js`, `TableLibrary.jsx`, `SpellcheckSegments.js`, các kịch bản UI liên quan |
| UI-05 Thanh công cụ bảng một hàng (người dùng duyệt 22/12) | Đã làm | Còn: Kiểu bảng, Nhãn, ba nút căn ô, menu "Thêm" (`PopoverMenu`) chứa Hàng tiêu đề / thêm hàng-cột / gộp-tách ô / xóa (Xóa bảng tô đỏ). Bỏ hai ô Số và Chú thích khỏi thanh vì trùng với ô "Số bảng", "Tên bảng" ngay trên trang giấy. Thanh cao một hàng ở 1200 px (kiểm tra trong `table-toolbar-steady-ui`, cả thao tác thêm hàng qua menu). Sửa thêm: quy tắc `.studio-inline-tools input { min-width: 110px }` đè độ rộng ô Nhãn |
| UI-06 Màn hẹp: dấu hiệu tràn thanh công cụ/menu, thanh trạng thái 390 px | Chưa bắt đầu | Mục (c), (d) của UI-01 |
| TEST-01 Kịch bản UI phụ thuộc thời gian focus | Đã sửa | `review-fixes-ui` cũng bấm Ctrl+Home ngay sau click (cùng nguyên nhân BUG-02); thêm chờ 250 ms. Lần chạy đầy đủ sau UI-04/UI-05 (gồm cả thay đổi của phiên backend): lint đạt, `test:unit` 590/593 (3 bỏ qua), `tests/ui` 30/31 — `formula-recognition-ui` (kịch bản mới của phiên backend) lỗi một lần vì `.tiptap .katex` khớp 3 phần tử, chạy lại 2/2 đạt: cần chờ đúng công thức thay vì bộ chọn chung; build đạt (JS khởi động 1.459.843 byte), kiến trúc 5/5 |
| CV-01 Khu quản lý CV (người dùng yêu cầu 22/12, chỉ quản lý: không gợi ý, không chấm, không AI) | Đã làm | Thư mục có `kind: 'cv'`, bản theo vị trí có `cvBase` trỏ tới CV gốc (`src/services/workspace/CvWorkspace.js`); ẩn mục bằng dòng `%[ẩn]` (`src/services/latex/CvSections.js`); màn hình `src/components/cv/CvDesk.jsx`, dùng cho cả hai giao diện. CV chỉ có mã LaTeX: không chuyển sang bản thảo, `\title` không đổi tên CV. Kiểm tra: `tests/unit/workspace/cv-workspace.test.mjs` 7/7, `tests/ui/cv-ui.mjs` đạt ở hai giao diện, sáng và tối; biên dịch thật bằng backend Go và XeLaTeX một bản có mục ẩn. Còn: danh sách mục chỉ nhận lệnh `…section`, môi trường `…section` hoặc `\input`; đồng bộ (đang ẩn) chưa mang `kind` và `cvBase`; chưa chạy trên macOS và bản đóng gói |
| CLEAN-01 Bỏ phần không có tác dụng (người dùng yêu cầu 22/12) | Đã làm | Bỏ hai mục "Bản thảo: cuộn liên tục/từng trang" trong menu Xem (trạng thái không được đọc ở đâu). Bảng lệnh lọc trùng theo mã lệnh hoặc cùng một thao tác; bộ lọc cũ so nhãn nên không bao giờ khớp. Gỡ `copyLimited`, `validateWordZip`, `findBestMatch` và 221 quy tắc CSS không còn phần tử nào dùng (khoảng 19 KB, bảy tệp; không gồm `sheet.css`). Giữ `/api/health` và `clearMathRenderCache` vì kiểm thử tải và hiệu năng cần. Kiểm tra: `test:go` đạt; 24 kịch bản `tests/ui` đều đạt, tám kịch bản phải chạy lại (tranh tệp `public/spellcheck`, Vite nạp lại trang giữa chừng). `spellcheck-ui` và `sheet-ui` được so với bản không có thay đổi này: kết quả như nhau |
| USAGE-01 Bộ đếm mức sử dụng tính năng (người dùng yêu cầu 22/12) | Đã làm | 81 tính năng trong `src/services/usage/UsageCatalog.js`; đếm từ nút, menu, phím tắt, Ctrl+K và "/". Lưu ở `latex-usage-v1` (localStorage): mã tính năng, số lần, lần cuối; không có tên hay nội dung tài liệu. Xem ở Trợ giúp → Mức sử dụng tính năng, [hướng dẫn](../guides/USAGE-METER.md). Kiểm tra: `usage-meter.test.mjs`, `tests/ui/usage-ui.mjs` (hai giao diện, sáng và tối). Giới hạn: khớp theo tên nút nên đổi tên phải sửa danh mục (có kiểm thử báo); chưa thử trong bản đóng gói |
| BUG-04 Tiến trình chính báo `EPIPE: broken pipe` khi nơi mở app đóng trước | Đã sửa | `backend-client.cjs` ghi nhật ký vào `stderr` đã đóng. `electron/app/log-output.cjs` bỏ qua đúng lỗi này cho cả macOS và Windows. `tests/electron/app/log-output.test.cjs` tái hiện lỗi khi thiếu bản sửa |
| TEST-02 `test:upgrade` khi nhiều phiên chạy cùng lúc | Cần theo dõi | Hai lần chạy với `build/backend` chung, backend dừng giữa chừng ở hai chỗ khác nhau (14/23 và 20/23 đạt). Chín bài từng trượt đạt 9/9 với một bản backend riêng (`VIETLATEX_TEST_BACKEND_EXE`), thoát mã 0. Chưa xác định được thứ đã dừng backend chung |
| BE-01 Phiên backend: DATA-04 và nâng cấp đồng bộ cho cả macOS lẫn Windows | Chưa bắt đầu | Ghi tiến độ vào mục "Phiên backend" bên dưới |

Kiểm tra chung sau mỗi việc: `npm run lint`, `npm run test:unit`, kịch bản `tests/ui` liên quan.

### Phiên backend

Phạm vi: `electron/sync/`, `src/services/sync/`, `tests/electron/sync/`. Go backend không tham gia đồng bộ nên không đổi. Mã đồng bộ là JavaScript thuần, không có nhánh riêng cho macOS/Windows.

**Hiện trạng DATA-04 (22/12/2026).** `reconcileTask` chỉ gộp ghi chú khác id khi bản thảo chỉ đổi ở một phía. Hai máy cùng sửa một tài liệu, dù khác trường (tiêu đề, cài đặt) hay khác đoạn văn, vẫn thành xung đột. Máy chủ cũng chỉ thử gộp khi tài liệu có ghi chú.

**Kế hoạch:**

1. Gộp theo trường: mỗi trường cấp cao của tài liệu (trừ `document` và `notes`) so ba chiều riêng. Một phía đổi thì lấy phía đó; cả hai đổi khác nhau thì vẫn là xung đột.
2. Gộp bản thảo theo khối: `taskBase` gửi thêm digest từng khối cấp cao của `document.content`. Diff3 theo khối: vùng chỉ một phía sửa thì nhận; hai phía sửa cùng vùng khác nhau thì xung đột (giữ lựa chọn **Giữ cả hai** như cũ). Không gộp khối khi một phía dùng source LaTeX riêng hoặc đổi các trường source, vì bản thảo và source phải khớp nhau.
3. Máy chủ luôn thử gộp khi có `taskBase`, không chỉ khi có ghi chú. Peer cũ gửi `taskBase` không có digest theo trường/khối thì giữ cách xử lý cũ.
4. Test: unit cho gộp trường, gộp khối (sửa/chèn/xóa khác vùng), xung đột cùng vùng, source riêng, peer cũ; test hai máy LAN sửa hai đoạn khác nhau của cùng tài liệu được gộp không tạo xung đột.

**Kết quả DATA-04 (22/12/2026): xong cả bốn bước.**

- `src/services/sync/BlockMerge.js` (mới): diff3 trên digest khối cấp cao. Cắt phần đầu/cuối chung rồi tìm LCS; vượt 4 triệu ô thì trả xung đột thay vì tính lâu. Hai phía sửa hai khối liền kề mà không chèn/xóa thì gộp theo vị trí. Cùng chèn vào một chỗ là xung đột vì không có thứ tự an toàn. Tối đa 20.000 khối.
- `src/services/sync/LanSyncData.js`: `taskBase` gửi thêm `fields` (digest từng trường) và `document` (digest vỏ tài liệu và từng khối). `reconcileTask` gộp trường độc lập, coi bản thảo cùng `sourceDraft`/`sourceEdited`/`sourceDraftBackup` là một nhóm: chỉ gộp khối khi không phía nào đổi source và không dùng source riêng. Base thiếu `fields` (peer cũ) hoặc digest sai kiểu thì giữ xung đột như trước. Ghi chú vẫn gộp theo id.
- `electron/sync/lan-sync.cjs`: máy chủ thử gộp mọi thay đổi task có `taskBase`, không chỉ task có ghi chú. Đồng bộ Internet dùng chung dịch vụ này. Renderer (`rebaseSyncWorkspace`) cũng dùng `reconcileTask` nên sửa trong lúc chờ mạng được gộp theo cùng luật.
- `docs/guides/LAN-SYNC.md`: mô tả lại khi nào được gộp, khi nào thành xung đột.
- Test: `tests/electron/sync/task-merge.test.cjs` (mới, 6 test) và test hai máy LAN sửa hai đoạn và tên của cùng tài liệu trong `lan-sync.test.cjs`. Test tích hợp này đỏ khi trả điều kiện cũ của máy chủ, xanh với mã mới.

Lệnh đã chạy: `npm run test:sync` 60/60; `npm run test:unit` 568 bài, 565 đạt, 3 bỏ qua; `npm run test:go` đạt (Go không đổi); ESLint trên mã và test đồng bộ đạt. `npm run lint` toàn repo lỗi 83 chỗ, tất cả trong `test-results/probe*.mjs` là tệp thăm dò của phiên giao diện (thư mục bị `.gitignore` nhưng ESLint vẫn quét); `npx eslint . --ignore-pattern "test-results/**"` đạt.

Còn lại:

- Chưa thử trên nhiều máy thật; test chạy nhiều peer qua HTTP cục bộ.
- ~~Gộp chỉ ở mức khối cấp cao; `assets` chưa gộp theo tệp.~~ Đã làm ở đợt 2 bên dưới.
- Peer phiên bản cũ không gửi digest theo trường/khối, nên sửa hai phía từ peer đó vẫn thành xung đột như trước.
- Không có mục backend nào khác đang dở trong phạm vi này; các mục `Một phần` còn lại thuộc giao diện, hiệu năng hoặc phát hành.

**Đợt 2 (22/12/2026), kế hoạch.** Người dùng yêu cầu gộp cả hai câu khác nhau trong cùng một đoạn và nâng cấp tiếp. Thử nghiệm cho thấy thêm một lỗ hổng: hai máy cùng thêm tài liệu vào một dự án thì `project:<id>` thành xung đột treo, dù cả hai tài liệu vẫn hiện.

1. Gộp trong khối: với khối mà máy gửi đã sửa, `taskBase` gửi thêm cấu trúc digest lồng nhau (khối con, và câu với khối chứa chữ). Hai phía sửa cùng một đoạn thì diff3 theo câu; bảng, danh sách, trích dẫn khối thì diff3 đệ quy theo hàng/ô/mục. Chỉ gửi cho khối máy gửi đã đổi để giữ wire nhỏ; có trần số digest.
2. Gộp bản ghi dự án: op của `project:` gửi kèm bản base (nhỏ, không chứa nội dung tài liệu). Gộp ba chiều tên, thứ tự tài liệu (thêm/xóa/đổi chỗ), từ điển cá nhân của dự án (thêm/bớt theo tập) và nghĩa ký hiệu (theo khóa).
3. Gộp `assets` theo tên tệp (không phân biệt hoa thường), như ghi chú theo id.
4. Test cho từng việc, cả unit và hai máy LAN.

**Kết quả đợt 2 (22/12/2026): xong cả bốn bước.**

- `src/services/sync/BlockMerge.js`: `blockDetail` dựng cấu trúc digest lồng nhau cho một khối (vỏ khối, digest khối con hoặc digest câu với khối chỉ chứa nút lá). `mergeNode` gộp vỏ khối ba chiều rồi gộp con: diff3 theo câu cho đoạn văn, đệ quy theo hàng/ô/mục cho bảng, danh sách. Tách câu sau `. ! ? …` kèm khoảng trắng, sau xuống dòng và `hardBreak`; ghép lại thì nối các nút chữ liền kề cùng định dạng. `mergeBlocks` nhận thêm hàm gộp một phần tử mà hai phía cùng sửa. Trần 100.000 digest và độ sâu 24, kiểm tra lại cả hai khi nhận.
- `src/services/sync/LanSyncData.js`: `taskBase(task, digest, current)` chỉ gửi digest câu/khối con cho khối mà máy gửi đã sửa, để giữ wire nhỏ. Gửi thêm `assets` (digest theo tên tệp, không phân biệt hoa thường). Ghi chú và tài nguyên dùng chung `mergeKeyed`. `reconcileProject` (đợt 4: `reconcileRecord`) gộp tên, thứ tự tài liệu (diff3; nếu chồng nhau thì giữ thứ tự đang chia sẻ, bỏ ID bị xóa, đặt ID mới sau tài liệu đứng trước nó và sau phần phía kia vừa thêm), từ điển dự án theo tập và nghĩa ký hiệu theo khóa. `rebaseSyncWorkspace` dùng `reconcileProject`, nên đổi tên dự án từ máy khác không còn bị ghi đè khi máy này vừa thêm tài liệu trong lúc chờ mạng.
- `electron/sync/lan-sync.cjs`: op của `project:` gửi base của bản ghi (đợt 4 đổi tên thành `recordBase`, dùng cả cho mẫu) (bản ghi dự án ở lần đồng bộ trước, không chứa nội dung tài liệu); máy chủ gộp task và dự án cùng một nhánh. Peer cũ không gửi `projectBase` nên vẫn thành xung đột như trước.
- `docs/guides/LAN-SYNC.md`: cập nhật danh sách trường hợp được gộp.
- Test: `task-merge.test.cjs` thêm 6 test (câu trong đoạn với định dạng đậm và xuống dòng, ô bảng/mục danh sách, chỉ gửi digest cho khối đã sửa và giới hạn độ sâu/số digest/chỉ số, tài nguyên theo tệp, bản ghi dự án, rebase đổi tên dự án). `lan-sync.test.cjs` thêm hai test hai máy: sửa hai câu của một đoạn (và cùng một câu vẫn là xung đột), cùng thêm tài liệu vào một dự án và đổi tên dự án. Trước đợt này kịch bản thêm tài liệu để lại xung đột `project:project-a` (đã thử bằng script tạm, đã xóa).

Lệnh đã chạy: `npm run test:sync` 68/68; `npm run test:unit` 578 bài, 575 đạt, 3 bỏ qua; `npm run lint` đạt (tệp thăm dò của phiên giao diện đã được dọn); `npm run test:go` đạt (Go không đổi).

Còn lại:

- Chưa thử trên nhiều máy thật.
- Tách câu theo dấu câu: viết tắt như "TS. Nguyễn" bị coi là hai câu. Chỉ làm gộp mịn hơn, không làm sai nội dung.
- Hai máy sửa hai từ khác nhau của cùng một câu, hoặc cùng chèn câu/đoạn vào một vị trí, vẫn là xung đột.
- Khối mà máy gửi đã sửa nhưng vượt trần 100.000 digest thì không có digest con; sửa cùng khối đó ở hai phía vẫn là xung đột.
- ~~Xung đột mẫu chưa gộp theo trường.~~ Đã làm ở đợt 4.

#### Hiệu năng backend và lộ trình nâng cấp (đợt 3, 22/12/2026)

**Số đo ban đầu.** `node tests/benchmarks/sync-exchange-bench.cjs --rounds 7` (Windows, Node 24, host và client trong một tiến trình qua HTTP cục bộ, 20 tài liệu × 1.000 đoạn, workspace 4,1 MB, hồ sơ đồng bộ 12,4 MB): trung vị lượt poll rảnh 437 ms ở máy chủ và 725 ms ở máy khách; máy khách gửi một sửa đổi 1.754 ms; máy chủ nhận sửa đổi 768 ms. Renderer poll 5 giây một lần, nên tiến trình chính Electron bận gần 10–15% thời gian dù không ai sửa gì. Lưu ở `tests/benchmarks/results/sync-exchange-before.json`.

Profile CPU: `structuredClone` (sao toàn bộ trạng thái để rollback và cho `pending`), `stableJSON` (tuần tự hóa cả baseline lẫn workspace mỗi lượt), `persist` (ghi lại 12,4 MB), `validateWorkspace` chạy hai lần mỗi lượt, `os.networkInterfaces` mỗi lần dựng trạng thái.

**Làm ngay (BE-PERF-01 → 05), phạm vi `electron/sync`, `src/services/sync`:**

1. BE-PERF-01 Lượt poll rảnh: không có thay đổi cục bộ và không có revision mới thì trả `workspace: null` (renderer đã bỏ qua trường hợp này), bỏ kiểm tra workspace, dựng lại workspace và sao chép record. Máy khách chỉ kiểm tra lại record khi máy chủ gửi record mới.
2. BE-PERF-02 Chỉ kiểm tra snapshot khi có thay đổi; tuần tự hóa baseline một lần và giữ lại tới lần xác nhận sau.
3. BE-PERF-03 Rollback và `pending` dùng bản sao nông: record, máy ghép và cache PDF chỉ thay entry chứ không sửa tại chỗ.
4. BE-PERF-04 `bases` chỉ cần số revision: hồ sơ không còn chứa bản sao thứ ba của workspace. Hồ sơ cũ vẫn đọc được; bản cũ đọc hồ sơ mới cũng được vì chỉ dùng `.rev`.
5. BE-PERF-05 Giữ danh sách địa chỉ mạng 10 giây thay vì hỏi hệ điều hành mỗi lần.

Mỗi bước có test bảo vệ hành vi và chạy lại benchmark; kết quả sau ghi vào `tests/benchmarks/results/sync-exchange-after.json`.

**Lộ trình (chưa làm, cần phiên khác hoặc quyết định):**

- BE-PLAN-01 Renderer chỉ gửi tài liệu đã đổi kể từ lần xác nhận, hoặc bỏ hẳn lượt IPC khi workspace không đổi (`src/hooks/workspace/useWorkspaceSync.js`, thuộc phiên giao diện). Hiện mỗi 5 giây vẫn sao toàn bộ workspace qua IPC hai chiều.
- BE-PLAN-02 Chuyển dịch vụ đồng bộ sang `utilityProcess` để tiến trình chính không bị chặn khi workspace rất lớn.
- BE-PLAN-03 Hồ sơ đồng bộ v2: lưu theo record (mỗi tài liệu một tệp, hoặc nhật ký ghi nối) thay vì ghi lại cả tệp sau mỗi thay đổi. Cần di trú và test hạ cấp.
- BE-PLAN-04 Pipeline biên dịch Go: đã có hàng đợi thích ứng, tiến trình XeLaTeX khởi động sẵn, cache PDF và gộp yêu cầu trùng. Bước tiếp theo nên đo bằng `npm run test:bench` trước: cache PDF trên đĩa qua lần khởi động, và biên dịch tăng dần theo chương (gắn với ACAD-06).
- BE-PLAN-05 CI: tách job Ubuntu (Go/unit, UI, TeX) để chạy song song, thêm job Windows cho `test:go`/`test:unit`/`test:sync`, cache Playwright, và đưa benchmark đồng bộ vào cổng ngân sách như `bench-budget.json`. Tệp workflow đang có thay đổi của phiên khác nên chưa sửa.

**Kết quả BE-PERF (22/12/2026): xong 01–05, thêm 06.**

| Lượt (trung vị, 7 vòng) | Trước | Sau |
| --- | ---: | ---: |
| Máy chủ poll rảnh | 436,8 ms | 8,5 ms |
| Máy khách poll rảnh | 724,9 ms | 53,7 ms |
| Máy khách gửi một sửa đổi | 1.754,1 ms | 514,5 ms |
| Máy chủ nhận sửa đổi | 767,9 ms | 147,0 ms |
| Hồ sơ đồng bộ | 12,4 MB | 8,3 MB |

Cùng máy, cùng lệnh; số liệu trong `tests/benchmarks/results/sync-exchange-{before,after}.json`. Lượt poll rảnh của máy khách còn lại chủ yếu là HTTP cục bộ, mã hóa và xử lý ở máy chủ.

- `electron/sync/lan-sync.cjs`: lượt rảnh trả `workspace: null`; chỉ kiểm tra snapshot khi có thay đổi; máy khách chỉ kiểm tra lại record khi máy chủ gửi record mới; rollback/`pending` dùng bản sao nông (`checkpoint`); `bases` chỉ giữ revision; địa chỉ mạng giữ 10 giây.
- BE-PERF-06 `src/services/sync/LanSyncData.js`: `sameRecord` so sánh cấu trúc, dừng ở khác biệt đầu tiên, không dựng chuỗi. `stableJSON` giữ nguyên vì digest gửi giữa các máy phải trùng khớp với phiên bản cũ. Renderer cũng dùng `sameRecord` nên lượt rebase/áp dụng phía renderer nhanh hơn mà không sửa mã giao diện.
- `tests/benchmarks/sync-exchange-bench.cjs` (mới): `node tests/benchmarks/sync-exchange-bench.cjs [--tasks 20] [--paragraphs 1000] [--rounds 5] [--out tệp.json]`.
- Test mới: poll rảnh trả `null` cho tới khi có dữ liệu mới, lượt chưa xác nhận vẫn được gửi lại, sửa cục bộ sau poll rảnh vẫn được kiểm tra và gửi, snapshot hỏng vẫn bị từ chối, hồ sơ chỉ giữ revision trong `bases`; thay đổi bị từ chối giữ nguyên record, xung đột và tệp hồ sơ; `sameRecord` khớp `stableJSON` trên 15 cặp giá trị (thứ tự khóa, khóa undefined, khóa số, mảng/đối tượng rỗng, kiểu khác nhau). Helper `sync` trong `lan-sync.test.cjs` bỏ qua xác nhận khi không có workspace, giống renderer.

Lệnh đã chạy: `npm run test:sync` 71/71; `npm run test:unit` 581 bài, 578 đạt, 3 bỏ qua; `npm run test:go` đạt (Go không đổi). `npm run lint` lỗi chỉ ở `test-results/capture.mjs` của phiên giao diện; `npx eslint . --ignore-pattern "test-results/**"` đạt. Nên thêm `test-results/` vào danh sách bỏ qua của ESLint (tệp cấu hình ở gốc, ngoài phạm vi phiên này).

Còn lại: chưa đo trong ứng dụng Electron đóng gói (IPC renderer ↔ main chưa nằm trong benchmark); lượt có thay đổi vẫn ghi lại cả hồ sơ hai lần (BE-PLAN-03); renderer vẫn gửi toàn bộ workspace mỗi 5 giây (BE-PLAN-01). Các mục BE-PLAN-01 → 05 ở trên là lộ trình, chưa làm.

#### Đợt 4 (22/12/2026): làm nốt phần còn dở trong phạm vi backend

**BE-PERF-07 Lượt có sửa đổi.** Profile sau đợt 3 cho thấy hai phần lớn: `validateWorkspace` gọi `sanitizeWorkspace`, hàm này sửa lại toàn bộ tài liệu chỉ để đếm dự án/tài liệu bị loại; và `persist` tuần tự hóa lại toàn bộ hồ sơ 8 MB sau mỗi thay đổi.

- `workspaceShapeValid` thay `sanitizeWorkspace` trong `validateWorkspace`: cùng kết luận (sanitizer chỉ loại id sai/trùng và dự án rỗng, còn nội dung tài liệu thì chỉ sửa chứ không từ chối), nội dung tài liệu vẫn do `isValidDocument` kiểm khi nhận record. Test so kết luận của hai hàm trên 13 workspace hỏng/hợp lệ.
- `isValidDocument` không chạy lại cho tài liệu đã kiểm (record được thay chứ không sửa tại chỗ).
- `persist` tuần tự hóa mỗi record/baseline một lần (`WeakMap` theo đối tượng) và chỉ mã hóa UTF-8 một lần.
- Giới hạn 128 MB đo kích thước từng tài liệu một lần (`workspaceBytes`), sai số tối đa vài byte so với `JSON.stringify`; có test.

A/B xen kẽ 3 cặp cho riêng thay đổi đo kích thước: gửi sửa đổi 475/476/513 → 392/401/421 ms. Số liệu cuối (9 vòng) trong `sync-exchange-after.json`: poll rảnh máy chủ 10,3 ms, máy khách 16,9 ms, gửi sửa đổi 378 ms, nhận sửa đổi 124 ms. So với ban đầu: 437 / 725 / 1.754 / 768 ms. Máy đang chạy song song phiên khác nên từng lượt dao động ±30%.

**Đồng bộ Internet.** `project-sync.cjs` dùng chung dịch vụ nên được hưởng lượt rảnh; test mới trong `project-sync.test.cjs` xác nhận poll rảnh qua relay trả `null`, sửa đổi từ máy chủ vẫn tới, dự án riêng giữ nguyên.

**Gộp mẫu theo trường.** `reconcileProject` tổng quát thành `reconcileRecord` cho dự án và mẫu (`customTemplates`, `documentTemplates`); op gửi `recordBase` cho cả hai loại. Hai máy sửa tên và source của cùng một mẫu thì gộp; cùng sửa một trường vẫn là xung đột. Renderer rebase không tạo bản sao "— bản sao" khi gộp được. Test unit và test hai máy LAN.

**BE-PLAN-04 Pipeline biên dịch Go, đã đo.** `npm run test:bench` (Windows, MiKTeX XeLaTeX, 3 vòng, bỏ cache): một lượt 1.655 ms; tham chiếu chéo 3.261 ms (1,97×, ngân sách 2,2×); tài liệu tham khảo 4.087 ms (2,47×, ngân sách 3,4×); hai yêu cầu trùng gộp thành một (1.484 ms); hai yêu cầu khác nhau song song 1.486 ms; 8/12 lượt dùng tiến trình XeLaTeX khởi động sẵn. Đều trong `bench-budget.json`. Thời gian chủ yếu nằm ở chính XeLaTeX, nên không sửa mã Go trong đợt này. Cache PDF trên đĩa và biên dịch tăng dần theo chương là tính năng mới, giữ trong lộ trình.

Lệnh đã chạy sau đợt 4: `npm run lint` đạt toàn repo; `npm run test:go` đạt; `npm run test:sync` 76/76; `npm run test:unit` 586 bài, 583 đạt, 3 bỏ qua.

**Còn lại sau đợt 4 (không làm được trong phạm vi phiên backend):**

- BE-PLAN-01 (renderer gửi toàn bộ workspace mỗi 5 giây qua IPC): thuộc `src/hooks/workspace/useWorkspaceSync.js`, phiên giao diện.
- BE-PLAN-02 (`utilityProcess`): cần sửa `electron/main.cjs` và `electron/preload.cjs`, ngoài phạm vi.
- BE-PLAN-03 phần còn lại: lượt có thay đổi vẫn ghi lại cả hồ sơ (8 MB với workspace 4 MB) hai lần ở mỗi máy. Tuần tự hóa đã được cache; muốn bớt ghi đĩa cần định dạng hồ sơ v2 (theo record), kèm di trú và test hạ cấp.
- BE-PLAN-05 (CI): tệp `.github/workflows/*.yml` đang có thay đổi chưa commit của phiên khác.
- Chưa đo trong ứng dụng Electron đóng gói; không chạy app thật từ Claude vì AppData bị ảo hóa (MSIX).
- Không gộp hai sửa đổi trong cùng một câu: cố ý, để tránh ghép từ sai nghĩa.

#### Đợt 5 (22/12/2026): đồng bộ theo bản vá và tự hồi phục hồ sơ, kế hoạch

**Vấn đề.** Mỗi lượt có sửa, máy khách gửi lại nguyên bản ghi tài liệu (cả bản thảo), còn máy chủ gửi lại nguyên bản ghi cho mọi máy, kể cả cho chính máy vừa gửi. Gõ trong tài liệu 1 MB qua relay Internet là khoảng 1 MB mỗi chiều mỗi 5 giây cho mỗi máy. Ngoài ra, hồ sơ đồng bộ hỏng (lỗi đĩa, phần mềm diệt virus, thư mục đồng bộ đám mây) làm dịch vụ dừng hẳn cho tới khi người dùng xử lý tay.

1. BE-SYNC-01 Bản vá bản ghi: `recordPatch`/`applyRecordPatch` trong `LanSyncData.js` mô tả thay đổi của một tài liệu bằng các trường đổi và một đoạn cắt/chèn khối bản thảo (cắt phần đầu/cuối giống nhau). Kiểm tra hình dạng khi nhận.
2. BE-SYNC-02 Giao thức delta hai chiều, bật theo cờ `deltaVersion: 1` mà mỗi phía quảng bá; phía cũ không thấy cờ thì vẫn gửi/nhận bản đầy đủ. Lên: máy khách gửi bản vá so với bản đã xác nhận, kèm digest bản đích; máy chủ dựng lại từ bản hiện tại hoặc bản ngay trước đó (giữ trong bộ nhớ), sai digest hoặc thiếu bản gốc thì yêu cầu gửi đầy đủ, không sửa gì. Xuống: máy chủ gửi bản vá khi máy khách đang giữ đúng bản ngay trước; máy khách áp dụng sai thì hỏi lại bản đầy đủ.
3. BE-SYNC-03 Hồ sơ máy khách hỏng: giữ bản trước (`.bak`) khi ghi; khởi động mà tệp chính hỏng thì máy khách dùng khóa ghép từ bản dự phòng và đồng bộ lại từ đầu với máy chủ (mọi khác biệt thành xung đột giữ cả hai, không mất dữ liệu). Máy chủ là nguồn gốc revision nên không tự lùi về bản cũ; vẫn báo lỗi và giữ cả hai tệp.
4. Đo byte truyền mỗi lượt trước/sau trong `sync-exchange-bench.cjs`; test cho từng việc, kể cả peer không có cờ delta.

#### Đợt 5: kết quả (tạm gác theo yêu cầu người dùng ngày 22/12/2026)

- BE-SYNC-01 xong: `recordPatch`/`applyRecordPatch` trong `LanSyncData.js`; test `record patches rebuild the target record and reject malformed input`.
- BE-SYNC-02 xong: giao thức delta theo cờ `deltaVersion: 1`, hai chiều, máy cũ vẫn dùng bản đầy đủ; sai digest hoặc mất bản gốc thì gửi lại đầy đủ, không sửa gì. Test: `delta sync sends one paragraph each way...`, `the host sends patches only to peers that announce delta sync`. Benchmark (`sync-delta-before.json` → `sync-delta-after.json`, 20 tài liệu × 1.000 đoạn): máy khách gửi một sửa đổi 640.916 → 1.540 byte; máy khách nhận sửa đổi của máy chủ 275.292 → 1.028 byte; poll rảnh 484 → 524 byte. Thời gian CPU đo A/B xen kẽ 3 cặp: ngang nhau trong nhiễu.
- BE-SYNC-03 xong: hồ sơ cũ thành `lan-sync-v1.json.bak` bằng đổi tên (không ghi thêm byte); máy khách hỏng hồ sơ thì tự dùng bản dự phòng và giữ tệp hỏng `lan-sync-v1.corrupt-*.json`; máy chủ không tự lùi. Test `a damaged client profile falls back to its backup...` (đã thử bỏ phần hồi phục thì test đỏ).
- Đã chạy: `npm run lint` đạt; `npm run test:go` đạt; `npm run test:sync` 80/80; `npm run test:unit` 590 bài, 587 đạt, 3 bỏ qua; `git diff --check` đạt.
- Chưa làm (tạm gác): cập nhật `docs/guides/LAN-SYNC.md` cho delta và bản dự phòng; thử trên nhiều thiết bị thật.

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
