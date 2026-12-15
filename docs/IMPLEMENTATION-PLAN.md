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
| ARCH-07 | Kiểm soát độ phức tạp và kích thước bundle | Đã làm bước đầu | `npm run check:architecture` báo top source và chặn vượt ngân sách 5 tệp trọng điểm; generic thresholds chỉ cảnh báo. `WorkspaceData.js` đã tách sanitizer 348 → 182 dòng, module mới 173 dòng, facade `sanitizeWorkspace` giữ nguyên; budget 5/5, 80/80 broad tests và lint đạt |

## Giai đoạn 3 — Toàn vẹn dữ liệu và khôi phục

| ID | Hạng mục | Trạng thái | Tiêu chí hoàn tất |
|---|---|---|---|
| DATA-01 | Nhật ký chỉnh sửa để khôi phục | Hoàn thành | Nhật ký checkpoint (`electron/recovery-journal.cjs`) ghi nền sau lần lưu chính; nếu lần lưu chính lỗi thì ghi ngay. Lưu 40 MB: 1.878 → 221 ms. Chưa thử mất điện thật |
| DATA-02 | Mô phỏng crash, mất điện, hết dung lượng, tệp khóa | Đã thêm fault tests; môi trường thật còn thiếu | Mô phỏng ENOSPC sau ghi một phần và EBUSY lúc rename; workspace cũ còn nguyên, temp được dọn, queue hồi phục. Chưa thử ổ đĩa thật/mất điện/khóa tiến trình thật |
| DATA-03 | Phiên bản ghim, đặt tên và so sánh | Đã làm | Ghim snapshot trên máy, đặt tên, diff và khôi phục; kiểm thử ghim qua retention/restart đạt |
| DATA-04 | Hợp nhất xung đột đồng bộ | Một phần | Hợp nhất phần không xung đột và giữ cả hai phía khi cùng sửa |
| DATA-05 | Xác minh gói .vls và di trú định dạng | Hoàn thành | CRC32 kiểm tra sau giải nén; test archive hỏng, CRC sai, encrypted, ZIP64/multi-disk, symlink, traversal, duplicate, >300 entry, size limit, MIME và legacy migration đạt 10/10 |
| DATA-06 | Khôi phục theo chương hoặc đoạn | Hoàn thành | Khôi phục theo chương hoặc đoạn, có xem trước và Undo. Ghép đoạn theo nội dung, đoạn đã xóa được chèn lại thay vì ghi đè đoạn bên cạnh |

## Giai đoạn 4 — Tính năng học thuật

| ID | Hạng mục | Trạng thái | Tiêu chí hoàn tất |
|---|---|---|---|
| ACAD-01 | Kiểm tra toàn bộ luận văn trước khi nộp | Hoàn thành phần trong ứng dụng | Nhảy từ kết quả rà soát bị từ chối nếu khối đã đổi. Bấm cảnh báo tràn lề PDF mở đúng dòng mã LaTeX, bị khóa khi PDF đã cũ (`scripts/pdf-layout-warning-ui.mjs`). Không phát hiện mọi đối tượng ngoài lề |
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

Tệp dự kiến: module mới `electron/recovery-journal.cjs`, `src/services/PartialRestore.js`, `src/components/PartialRestore.jsx`, `src/services/MathSymbolCatalog.js`, `src/components/MathSymbolCatalog.jsx`; test riêng cho các module. Các điểm tích hợp có thay đổi sẵn trong worktree (`electron/main.cjs`, `src/components/VersionHistory.jsx`, `src/components/ProjectTools.jsx`, sanitizer và `docs/IMPLEMENTATION-PLAN.md`) chỉ nhận patch hẹp, sau khi đối chiếu diff hiện tại.

## Cập nhật triển khai ngày 13/12/2026

- **ACAD-01, một phần:** rà soát luận văn hiện phát hiện thêm nhãn trùng, tiêu đề rỗng, hình thiếu mô tả thay thế, khóa tài liệu tham khảo trùng và khóa sai định dạng. Kiểm thử `scripts/project-review-ui.mjs` và ESLint đạt. Chưa kiểm tra đầy đủ lỗi dàn trang hình/bảng/công thức trong PDF.
- **PERF-01, điều tra và tích hợp:** cùng lượt dựng tài liệu lớn từng xếp hàng hàng trăm phép đo lặp lại cho một nhóm KaTeX, làm thay khung giữ chỗ và tạo đỉnh RAM. Bản mở rộng mới qua UI harness với 400 công thức lặp + một công thức đơn nhất: 352 lần thay khung, chiều cao 20.650 px không đổi qua đầu/cuối/giữa/đầu; công thức đơn nhất có nhãn hỗ trợ khi ở xa và KaTeX đầy đủ khi nhìn thấy. Còn cần chạy lại kiểm tra fallback accessibility sau khi Vite ổn định.
- **PERF-01, sau hoàn nguyên:** giữ cơ chế nhóm công thức lặp, gộp phép đo và đo lại sau khi font tải xong. UI harness repeated/unique và fallback accessibility đều đạt; desktop build đạt. Một lượt 400 công thức: sẵn sàng 2.698 ms, RAM Electron/renderer khi gõ 575/226 MiB, độ trễ text P95 11 ms và Enter P95 18,7 ms. So với baseline 400 trước tối ưu (RAM 598/237 MiB, text/Enter P95 19,2/32 ms), RAM và độ trễ thấp hơn; cần năm lượt để kiểm soát nhiễu.
- **PERF-02, thử nghiệm bị loại:** prototypes unique-inline/block giảm DOM và gõ P95 ở ba ca, nhưng đều làm thời gian mở/RSS tăng. Với 3.000 unique inline: mở 9.856 → 13.655 ms, Electron/renderer nghỉ 1.580/1.233 → 1.626/1.283 MiB; 1.000 unique block: mở 4.675 → 5.467 ms, RAM nghỉ 909/544 → 918/570 MiB. Các JSON được giữ riêng với hậu tố `experimental-rejected`; mã sản phẩm đã hoàn nguyên về render đầy đủ cho unique/block. UI prototypes vẫn xác nhận layout/page markers/accessibility, nhưng chưa đạt tiêu chí hiệu năng.
- **PERF-02, giới hạn đã đo:** prototype unique 1.000 giảm typing P95 124,4 → 26,3 ms và DOM 97.057 → 56.998; unique block giảm P95 125,3 → 34,6 ms và DOM 97.002 → 55.352. Không đủ bù cho thời gian mở/RAM tăng; cần giải pháp khác trước khi bật lại.
- **ACAD-05** đã có tùy chọn bỏ dấu tiếng Việt cho tìm và thay thế văn bản. So khớp trên chuỗi gốc, giữ vị trí khi qua nhiều định dạng và dấu tổ hợp, tôn trọng hoa thường và tách riêng regex. `node --test scripts/prose-search.test.mjs scripts/project-review.test.mjs scripts/text-search.test.mjs` đạt 27/27 và ESLint đạt. Đã thêm kịch bản trong `scripts/project-review-ui.mjs`, chờ lượt chạy giao diện sau PERF-05.
- **ACAD-07, Excel fidelity tests:** `npm run test:excel` đạt 2/2; kiểm tra thứ tự các sheet hiển thị, bỏ sheet/cột ẩn, giá trị công thức đã lưu, ngày theo epoch 1904, từ chối đường dẫn sheet traversal và địa chỉ ô lệch hàng. ESLint đạt. `test:excel` được đưa vào `test:project-tools` (on-demand; không chạy trong `check` mặc định). Đây là test fixture, chưa kiểm tra độ tương thích với mẫu workbook thực tế đa dạng.
- **DATA-05, kiểm thử và sửa lỗi toàn vẹn:** thêm xác minh CRC32 cho mọi entry sau giải nén trong `ArchiveService.js`; test phát hiện trước đây CRC sai vẫn được nhận. `scripts/archive-integrity.test.mjs` đạt 10/10, gồm CRC mismatch, encrypted flag, multi-disk, ZIP64 sentinel, symlink, traversal, duplicate case-insensitive, >300 entries, decompression limit, MIME mismatch và archive v1 cũ. Thêm cả hai file test mới vào `npm run test:backend`.
- **DATA-02, kiểm thử lỗi lưu:** `electron/workspace-store-failure.test.cjs` đạt 2/2, ESLint đạt. Mô phỏng ENOSPC sau khi ghi 32 byte và EBUSY transient/persistent ở rename; bản cũ vẫn đọc được, tệp tạm được dọn và lần ghi kế tiếp chạy bình thường. Chưa mô phỏng đầy ổ đĩa vật lý, mất điện hoặc khóa file từ process khác.
- **REL-01, công cụ tổng hợp:** thêm `npm run bench:typing` và `npm run bench:typing:summary`; script ghép theo kịch bản/kích thước, tính median và số mẫu cho từng metric, đồng thời bỏ qua metric bị thiếu. `scripts/summarize-typing-bench.test.mjs` đạt 3/3. Cần thu đủ năm lượt sau cùng một desktop build để có so sánh đáng tin.
- **ACAD-03, danh mục từ viết tắt:** `AcronymCatalog.js` nhận định nghĩa dạng tên đầy đủ/ký hiệu, dùng trước định nghĩa, mục không dùng và định nghĩa không nhất quán; bỏ qua code, link, công thức, mã riêng và chương bị loại; xuất đoạn LaTeX. Unit 15/15 và Project Review UI/export đạt.
- **ACAD-08, mở rộng Zotero:** thêm bộ sưu tập, nhãn, tìm DOI/ISBN, chọn metadata, cache trang/kết quả offline và whitelist IPC hẹp; `npm run test:ai` 16/16, mock `zotero.test.cjs` 5/5, ESLint và UI smoke `academic-imports-ui.mjs` đạt sau khi selector BibTeX được làm rõ. Local API thật `127.0.0.1:23119` timeout, chưa xác nhận với Zotero cài thật.
- **PERF-04, rà soát dự án:** `ProjectTools` tạo snapshot theo lô, yield mỗi 1.200 node, hỗ trợ hủy và chặn payload 128 MiB trước khi gửi Worker; giữ ảnh/assets để kết quả đối chiếu bằng luồng chính. Unit test kiểm tra parity ảnh hợp lệ/hỏng, hủy và một mảng 5.000 block đạt 19/19; ESLint và `project-review-ui` đạt.
- **PERF-01, kiểm thử bổ sung:** test agent thêm `scripts/inline-math-viewport-fallbacks-ui.mjs`; đường dưới ngưỡng, bật accessibility và thiếu `IntersectionObserver` đều giữ MathML/KaTeX và LaTeX. Chạy cùng kiểm thử cuộn 500 công thức, snapshot và tài nguyên dự án.
- **DATA-03, đã xác nhận:** lịch sử phiên bản có ghim trên máy, đặt tên, diff và khôi phục. Kiểm thử ghim qua retention/khởi động lại đạt.
- **DATA-04, một phần:** đưa `project-sync.configure` vào hàng đợi độc quyền với các thao tác enable/join/disconnect, từ chối configure sau khi dịch vụ dừng. Agent dữ liệu harden đọc snapshot/backup để chỉ đọc file thường, bỏ qua entry thư mục/hỏng và serialize truy cập với retention. Workspace-store đạt 9/9, workspace-store cùng project-sync từng đạt 22/22 trước khi thêm hardening cuối. Regression test riêng cho race configure đang được viết.
- **ARCH-01, đang làm:** tách `ApplicationDialogs.jsx` cùng các hook `useTemplateActions.js`, `useDocumentAssets.js`, `useSourceEditing.js`, `useFormulaActions.js`, `useWorkspaceImports.js`, `useAppKeyboardActions.js` và `useWorkspaceNavigation.js`. Các hook mới sở hữu state/action của ảnh-tài nguyên, source, công thức, nhập workspace, phím tắt toàn cục và điều hướng/tạo tài liệu. `main.jsx` còn 1.074 dòng (trước lượt này 1.321). Giao diện giữ nguyên; ESLint, image preview mặc định/fallback, image captions, document-frame, spellcheck/source, formula recognition, math-keyboard, `test:project-tools`, keyboard shortcuts UI và `project-tabs-ui` đạt. Các nhóm action khác vẫn còn.
- **PERF-05, cập nhật:** agent giới hạn cache KaTeX ở 4 MiB/4.000 mục; mình bổ sung giới hạn 4 MiB cho HTML pool mỗi editor. Công thức đơn nhất không giữ thêm HTML trong pool. ESLint, kiểm thử đường dự phòng và cuộn 500 công thức đạt. Chưa có ngân sách chung cho PDF và ảnh.
- **PERF-07, phân trang và PDF.** `PageLayout.js` duyệt DOM tuần tự và bỏ qua widget ngắt trang. Kiểm thử 1.003 khối sau phân trang đo 0 lần gọi `nodeDOM`. Canvas giữ nguyên kích thước hiển thị, giảm mật độ điểm ảnh khi bitmap vượt trần. Cache giữ tối đa 12 trang tọa độ và 2.048 trang văn bản. Giới hạn bitmap và cache không bao gồm bộ nhớ nội bộ của pdf.js, GPU hoặc chuỗi văn bản tạm cho lần tìm hiện tại.
- **PERF-07, kết quả đo.** `scripts/pdf-viewer-cancel-ui.mjs` xác nhận zoom 200% với DPR 2 chỉ gọi lại 2/12 trang, cả 4 buffer bị hủy đều về 0 pixel và khi chuyển trang chỉ có 3 canvas. `scripts/pdf-preview-bench.mjs` tìm đoạn lặp trong 250 trang đã chuẩn hóa (445.892 ký tự). Trung vị 5 lượt sau một lượt làm nóng giảm từ 186,52 xuống 1,07 ms, riêng phần tìm kiếm JavaScript. Xem `artifacts/pdf-preview-before.json` và `artifacts/pdf-preview-after.json`. Test 2.100 trang mô phỏng xác nhận khi tìm lại chỉ trích xuất 52 trang nằm ngoài cache.
- **PERF-08, kết quả đo.** 20 yêu cầu làm mới cùng nội dung đồng thời giảm từ 2 lần gọi biên dịch xuống 1. Với 2.000 lần sửa liên tiếp, số lần phát trạng thái xuống React giảm từ 2.000 còn 1. Kiểm thử scheduler, text sync và compiler đạt 46/46, ESLint đạt. `scripts/pdf-batching-smoke.mjs` kiểm tra Go/XeLaTeX, PDF thật, định vị đoạn, xuất, xếp hàng và giữ chế độ thủ công khi tải lại. Một lượt Chromium ghi nhận cả 22 phím ASCII trong lúc yêu cầu biên dịch kéo dài 1.430 ms, độ trễ từ keydown tới DOM đổi có trung vị 1,8 ms và P95 3,1 ms. Xem `artifacts/pdf-batching/typing.json`. Mẫu nhỏ này chưa đo thời gian vẽ, bộ gõ tiếng Việt hoặc tài liệu cực lớn.
- **DATA-04, phần serialize trạng thái đồng bộ:** `project-sync.configure` dùng chung hàng đợi độc quyền với enable/join/disconnect và bị từ chối sau shutdown. Test cạnh tranh configure/enable, configure/join ở cả hai thứ tự, stop/configure đạt.
- **DATA-04, regression hợp nhất:** `electron/lan-sync.test.cjs` kiểm tra ba peer sửa cùng task từ một snapshot, retry không nhân đôi xung đột, chọn giữ cả hai lưu đủ ba bản; kiểm tra ba chiều gộp ghi chú độc lập, từ chối sửa đồng thời cùng ghi chú và không để snapshot cũ ghi đè bản nhận mới. `npm run test:sync` đạt 52/52, ESLint và `git diff --check` đạt. Không phát hiện lỗi production; thử nghiệm nhiều peer vẫn chạy qua dịch vụ HTTP cục bộ, chưa đo độ tin cậy trên nhiều thiết bị vật lý.
- **DATA-02/DATA-05, backup:** `workspace-store` tuần tự hóa list/read với retention, dùng `lstat` và bỏ qua directory/junction không phải tệp thường. Snapshot directory/junction không được list/read/recover. Pin snapshot sống qua rotation/restart và có kiểm thử.
- **ACAD-01, kiểm tra luận văn:** bổ sung cảnh báo tiêu đề rỗng, ảnh thiếu alt, duplicate label/BibTeX key và key sai định dạng. `scripts/project-review.test.mjs` bao phủ các trường hợp này; UI Project Review đạt. Vẫn thiếu kiểm tra toàn bộ cảnh báo layout PDF và ảnh/bảng vượt lề.
- **PERF-06, tải ảnh và ngân sách xem trước:** HTML và editor dùng `loading="lazy"`/`decoding="async"`. Tài liệu từ 8 ảnh chỉ tạo thumbnail runtime khi ảnh PNG/JPEG có cạnh lớn hơn 1.800 px và data URL không vượt 650 KiB ký tự; ảnh nhỏ, định dạng/nguồn không hỗ trợ, ảnh vượt giới hạn và lỗi giải mã giữ đường dẫn ảnh gốc. Cache LRU giữ tối đa 8 MiB/48 mục, tối đa hai lần giải mã đồng thời; node tài liệu, `.vls`, Word/PDF/LaTeX vẫn giữ và xuất ảnh gốc. `image-preview-cache.test.mjs` đạt 2/2; preview UI với ảnh 2.400 px và kiểm tra ranh giới/fallback 1.800 px, original-fallback UI, captions UI và ESLint đạt. Sau khi đặt trước tỷ lệ khung hình gốc, UI kiểm tra cho stage cao 18.889 px ở cả chế độ thumbnail và ảnh gốc. Không đổi schema hoặc giao diện.
- **PERF-06, benchmark có kiểm soát 1.800 px:** `artifacts/perf06-image-preview-controlled-clean.json` ghi 5 cặp Electron foreground, đảo thứ tự original/thumbnail; cùng accessibility tắt, 30 ảnh JPEG 1.800×1.200, warmup 2.5 giây, 31 vị trí cuộn và chờ 350 ms mỗi vị trí. Median original → thumbnail: startup 1.55 → 2.31 giây; cuộn 12.10 → 13.88 giây; renderer median 143.3 → 160.0 MiB, peak 147.3 → 171.8 MiB; tổng Electron median 570.8 → 574.5 MiB, peak 627.4 → 610.4 MiB. Mức CPU peak trung vị mẫu là 9.8% → 8.31%. Thumbnail giảm ảnh đang decode sau sweep từ 30 xuống 1, cache tối đa 202.568 byte (~198 KiB). Với nguồn 1.800 px, overhead startup/cuộn và renderer RSS không đáng để bật mặc định.
- **PERF-06, benchmark có kiểm soát 2.400 px:** `artifacts/perf06-image-preview-large-controlled.json` ghi thêm 5 cặp cùng giao thức trên 30 JPEG tổng hợp 2.400×1.600 (mọi data URL dưới giới hạn 650 KiB). Median original → thumbnail: startup 1.29 → 1.88 giây; cuộn 12.08 → 13.97 giây (+15,6%); renderer median 151.3 → 164.9 MiB, peak 154.5 → 178.7 MiB; tổng Electron median 592.1 → 562.0 MiB, peak 664.2 → 593.9 MiB. CPU peak 7.92% → 7.75%; ảnh đang decode 30 → 1; cache 189.899 byte (~185 KiB). Tổng Electron giảm rõ với fixture lớn, nhưng renderer tăng và cuộn chậm hơn; giữ gate hiện tại. Đây là ảnh tổng hợp, nên lợi ích với ảnh chụp thực, ảnh trên giới hạn URL và các kích thước khác chưa xác minh; peak lấy mẫu mỗi 500 ms có thể bỏ lỡ spike ngắn.
- **PERF-06, giảm bitmap trung gian:** `ImageEncoder` đọc kích thước PNG/JPEG trong 64 KiB đầu và yêu cầu `createImageBitmap` thu nhỏ ảnh trên 1.800 px trước khi canvas nén. Fallback giữ nguyên cho WebP/GIF/SVG/AVIF, JPEG không có SOF trong 64 KiB và browser không hỗ trợ tùy chọn. Không đổi `.vls`/ảnh xuất. 26 rich-text/document-data tests và Word roundtrip đạt.
- **ARCH-05, đã tách component.** `PdfPreviewPane.jsx` dùng `PdfViewer.jsx` và `PdfPageCanvas.jsx`. `PdfCanvasBudget.js` tính tỷ lệ và điều phối đo khổ trang. `PdfPageText.js` quản lý trích xuất và cache chữ theo tài liệu.
- **ARCH-03, đã tách:** `Bibliography.js` còn 6 dòng re-export API cũ; parser, reference display, citation analysis, citation style, BibTeX edit và import nằm trong sáu module. 56 bibliography/citation tests và 47 cross-callsite tests đạt; ESLint đạt.
- **ARCH-04, đã tách:** `WordDocument.js` còn 4 dòng facade API; module `word/` tách Pandoc AST, import, export và LaTeX source. Rich-text 16/16, Word roundtrip regression và upgrade 22/22 đạt; ESLint đạt.
- **Kiểm thử mới:** 5 tệp `electron/project-sync.test.cjs`, `electron/workspace-store.test.cjs`, `scripts/project-review.test.mjs`, `scripts/math-node-transforms.test.mjs`, `scripts/rich-text.test.mjs` đạt 63/63. Bao phủ race đồng bộ, backup junction, project review, vượt ngân sách KaTeX và lazy image. Sau thay đổi filter bibliography theo task, `scripts/project-review.test.mjs` chạy lại 10/10 và lint đạt.
- **ARCH-02, hoàn tất:** `LatexNodeSerializer.js` nhận phần kết xuất node, citation, chú thích bảng và xem trước bảng; `DocumentMathNormalizer.js` nhận các nhánh chuẩn hóa công thức; `DocumentLatex.js` nhận kết xuất template và citation. `DocumentSerializer.js` giữ facade API tương thích còn 6 dòng. Serializer/math tests 54/54, lint và 5 mẫu biên dịch XeLaTeX đạt.
- **PERF-09, mở rộng khả năng harness:** `typing-desktop-bench.mjs` hỗ trợ bốn kịch bản công thức, văn bản lớn, bảng 6 cột và tài liệu/nhập tiếng Việt. Kích thước tối đa là 10.000 công thức hoặc đoạn văn và 1.000 hàng dữ liệu; generator tạo fixture tại chỗ, không giữ bộ dữ liệu lớn. `scripts/typing-desktop-bench.test.mjs` kiểm tra sinh 10.000 công thức, các fixture văn bản/bảng/tiếng Việt và giới hạn CLI/generator. `npm run test:perf` đạt 11/11. Đây là kiểm tra năng lực tạo fixture, chưa phải kết quả đo renderer; chỉ bốn kịch bản công thức từng chạy smoke ở cỡ 10 trên dist cũ. Còn phải benchmark desktop các cỡ lớn, bảng, tiếng Việt, ảnh và soak; bộ gõ tiếng Việt hiện đo `beforeinput` và không mô phỏng IME.
- **PERF-03/05, kiểm thử hồi quy unit:** `scripts/performance-regressions.test.mjs` đạt 2/2 và ESLint đạt. Trên tài liệu 5.000 đoạn, FormulaDelimiters và nhận diện Unicode khi gõ ký tự thường chỉ truy vấn vùng thay đổi, không duyệt/tuần tự hóa toàn tài liệu. Cache KaTeX được xác nhận đẩy HTML cũ ra khi vượt 4 MiB và vẫn tái sử dụng công thức gần đây. Chưa kiểm thử tràn ngân sách HTML pool của inline math trong trình duyệt; benchmark desktop/soak 10k+, bảng, ảnh và bộ gõ tiếng Việt vẫn cần phần cứng/renderer đóng gói.
- **ARCH-06, rà soát tĩnh:** kiểm tra 161 module nguồn và xác minh module duy nhất bị đồ thị import tĩnh bỏ sót, `ProjectSyncData.js`, đang được Electron nạp động. Không xóa file/dependency/CSS vì chưa xác nhận mục nào không dùng. 33 dependency runtime có import trực tiếp; dependency dev không khớp import chủ yếu được gọi qua cấu hình hoặc npm scripts. `@electron/fuses` là ứng viên cần xác minh với packaging trước khi cân nhắc bỏ.
- **ARCH-07, có cổng kích thước:** thêm `scripts/check-architecture-budget.mjs` và `npm run check:architecture`, chạy đầu `npm run check`. Ngân sách byte+dòng bảo vệ `main.jsx`, `DocumentSerializer.js`, `Bibliography.js`, `PdfPreviewPane.jsx`, `EditorPane.jsx`; thiếu một tệp quan trọng cũng làm kiểm tra thất bại. Chạy hiện đạt cả 5. Sau khi tách `PdfPageCanvas`, báo cáo không còn cảnh báo generic.

## Rà soát và hoàn thiện ngày 15/12/2026

### Lỗi tìm thấy trong phần làm dở và cách sửa

- **DATA-01:** nhật ký từng chặn mọi lần lưu cho tới khi nén xong. Nay ghi nền, giãn nhịp theo chi phí đo được và dọn tệp tạm còn sót.
- **DATA-06:** ghép đoạn theo số thứ tự có thể ghi đè nhầm đoạn. Nay ghép theo nội dung. Test của mục này trước đó đang hỏng và chưa nằm trong lệnh npm nào.
- **Đóng gói:** `build.files` chỉ lấy `src/services/*.js`, thiếu thư mục con `bibliography/` mà tiến trình Electron cần khi đồng bộ. Đã sửa cho cả Windows và macOS; `scripts/package-closure.test.mjs` chặn lỗi tái diễn.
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
