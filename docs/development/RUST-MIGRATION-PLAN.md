# Kế hoạch chuyển hệ thống sang Rust

Ngày lập: 25/12/2026, trên commit `f670eac`. Nghiên cứu bổ sung cùng ngày trên commit `429c921`. Trạng thái ngày 28/12/2026: **giai đoạn 1 đã đủ chức năng và khớp bản Go trên Windows**, app và bộ cài đã dùng bản Rust, còn kiểm trên macOS; số liệu và chỗ chưa kiểm ở [danh sách test](RUST-TEST-PLAN.md). Kho dữ liệu của giai đoạn 2 đã chạy trong app, xem [DATA-ARCHITECTURE-PLAN](DATA-ARCHITECTURE-PLAN.md). App Tauri ở `rust/app` chạy trên Windows và macOS Intel, đã có bộ cài để thử, chưa phát hành; xem [kết quả giai đoạn 3](#kết-quả-trên-windows-28122026) và [giai đoạn 4](#kết-quả-bộ-cài-29122026).

Chủ dự án đã yêu cầu (25/12/2026): làm trên nhánh `nghiên-cứu-rust` (đã gộp vào `xây-dựng-database` ngày 28/12/2026), tách từng phần kèm test thật kỹ rồi đưa dần lên `main`, còn app đang dùng vẫn chạy Go. Danh sách test từng function: [RUST-TEST-PLAN](RUST-TEST-PLAN.md).

## Kết luận

- **Làm ngay:** giai đoạn 0 (bản thử), và giai đoạn 1 (Go sang Rust) dưới dạng mã có test, chạy song song, chưa thay bản Go.
- **Chỉ làm khi bản thử đạt:** giai đoạn 2 đến 4, tức thay Electron bằng Tauri. Điều kiện là số đo trên Windows không kém và gõ tiếng Việt đúng trên một máy Mac thật.
- **Dừng ở giai đoạn 4.** Giai đoạn 5 và 6 chưa có lý do đủ mạnh để lên lịch.
- **Không nên kỳ vọng nhanh hơn:** lợi ích là app nhẹ ổ đĩa hơn, ít tiến trình hơn, một ngôn ngữ phía máy. Chỉ thay Go mà giữ Electron thì người dùng gần như không thấy khác, vì phần Go chỉ mất 3–4 ms trong một lượt PDF 1,4–1,8 giây.
- **Chỗ đứng khi lưu nên sửa ngay trong Electron,** không chờ Rust. Xem [Luồng lưu dữ liệu](#luồng-lưu-dữ-liệu).
- **Nếu sau này làm tiếp:** chuyển phần xử lý tài liệu không phụ thuộc thư viện web (khoảng 10.400 dòng) sang Rust.
- **Chưa nên làm:** viết lại trình soạn thảo bằng Rust. Tiptap, MathLive, KaTeX, CodeMirror và PDF.js chưa có bản Rust đủ chín để thay. Khung soạn thảo Rust gần nhất, `taino-edit` 0.7.0, ra đời tháng 5/2026, có 718 lượt tải và mới tự kiểm tra bộ gõ trên Chromium.
- **Không thể thành Rust:** XeLaTeX và BibTeX/Biber, Pandoc, bộ đọc PDF MinerU. Đây là chương trình ngoài mà app gọi.

Vì vậy "toàn bộ hệ thống bằng Rust" ở đây nghĩa là mọi mã chạy ngoài trang web, rồi tới phần xử lý tài liệu. Giao diện vẫn là React.

### Được gì và không được gì

| | Dự kiến | Căn cứ |
|---|---|---|
| Dung lượng Windows sau cài | Giảm khoảng 325 MB trong 574 MB, trừ phần app Tauri thêm vào | Tổng tệp Electron trong `win-unpacked` ngày 25/12/2026. Pandoc 234 MB vẫn còn |
| Dung lượng DMG | Giảm ít hơn nhiều về tỉ lệ | DMG 740 MB còn chứa TeX và Pandoc |
| Số ngôn ngữ phía máy | 1 thay vì 2 (Go, Node) | |
| Tiến trình và cổng nội bộ | Bỏ tiến trình Go, cổng loopback và token | Biên dịch chạy ngay trong app |
| Tốc độ tạo PDF | Gần như không đổi | Thời gian nằm ở XeLaTeX |
| Độ mượt khi gõ, RAM của trang soạn thảo | Không hứa giảm; phải đo | Windows vẫn dùng nhân Chromium qua WebView2, macOS đổi sang WebKit |

Nếu mục tiêu chính là gõ nhanh hơn hoặc PDF nhanh hơn, chuyển sang Rust không phải cách đúng.

## Phân tích từng luồng

Đo ngày 25/12/2026 trên máy Windows phát triển, bản build, hồ sơ tạm, tài liệu trống hoặc dữ liệu giả. Chưa đo macOS và chưa có số nào của bản Rust.

| Luồng | Đo được hiện nay | Khi sang Rust |
|---|---|---|
| Mở app | Soạn được sau 0,95–1,5 giây. Trong đó Electron sẵn sàng 0,16–0,20 giây, nạp trang 0,31–0,62 giây | Có thể bớt phần khởi động khung; phần nạp trang còn nguyên. Phải đo |
| Gõ | Chạy hoàn toàn trong trang web | Hòa trên Windows, rủi ro trên macOS |
| Tạo PDF | 1.390 ms (20 đoạn), 1.831 ms (1.000 đoạn). Yêu cầu trúng cache, không chạy XeLaTeX, mất 2,5 và 4,3 ms | Hòa. Phần Go cộng HTTP chỉ khoảng 0,2% với tài liệu toàn chữ. Kèm 4 MB tệp thì mất 143 ms, 20 MB thì 807 ms; nay gửi bằng mã băm nên hết |
| Lưu dữ liệu | Luồng chính đứng tối đa 16 ms (1 MB), 57 ms (10 MB), 197 ms (40 MB, chủ yếu là ảnh); tới 596 ms khi 40 MB toàn chữ | Đã sửa trong Electron: mỗi lần sửa chỉ gửi bản vá khoảng 450 byte, nên cũng hết là rủi ro với Tauri |
| RAM | Khoảng 256 MiB riêng khi rảnh: GPU 112, tiến trình chính 81, trang 52, mạng 12 | Bớt được Node trong tiến trình chính và tiến trình Go. Các phần còn lại WebView2 vẫn có |
| Nhập, xuất Word | Chưa đo; công việc nằm ở Pandoc và phần chuyển đổi JavaScript | Hòa ở giai đoạn 1–4 |
| Cập nhật | Tải bộ cài 143,5 MB trên Windows | Lợi: bộ cài nhỏ hơn. Rủi ro ở lần chuyển đầu tiên |

Hai chỗ chậm lớn nhất là XeLaTeX và trang soạn thảo đều nằm ngoài phần được viết lại. Lợi ích lưu dữ liệu đạt được mà không cần Rust.

### Luồng lưu dữ liệu

Đo ngày 25/12/2026 bằng Electron 45.8.2 của dự án, chạy đúng `workspace-store.cjs` và `recovery-journal.cjs`, dữ liệu giả, thư mục tạm, cửa sổ ẩn. Mỗi ô là trung vị của 3 lần, phần lớn là lần lưu không kèm bản ghi nhật ký (nhật ký cách nhau ít nhất 5 giây). Khoảng 16 ms là độ phân giải của đồng hồ, coi như không đứng.

| Dữ liệu | Cách làm | Tiến trình chính đứng | Trang (luồng gõ) đứng | Tổng thời gian lưu |
|---|---|---:|---:|---:|
| 40 MB, chủ yếu ảnh | Hiện nay | 192 ms | 71 ms | 520 ms |
| | Tiến trình chính chuyển cho worker thread | 126 ms | 95 ms | 734 ms |
| | Trang gửi thẳng sang tiến trình phụ | 18 ms | 84 ms | 627 ms |
| | Tauri, gửi cả đối tượng (ước lượng) | chưa đo | ít nhất 160 ms | chưa đo |
| 40 MB, toàn chữ | Hiện nay | 596 ms | 854 ms | 1.781 ms |
| | Tiến trình chính chuyển cho worker thread | 577 ms | 844 ms | 2.197 ms |
| | Trang gửi thẳng sang tiến trình phụ | 18 ms | 283 ms | 1.260 ms |
| | Tauri, gửi cả đối tượng (ước lượng) | chưa đo | ít nhất 352 ms | chưa đo |
| 10 MB, toàn chữ | Hiện nay | 138 ms | 203 ms | 418 ms |
| | Tiến trình chính chuyển cho worker thread | 137 ms | 185 ms | 479 ms |
| | Trang gửi thẳng sang tiến trình phụ | 16 ms | 60 ms | 259 ms |

Dòng Tauri chỉ là thời gian `JSON.stringify` đo trong Chromium, vì `invoke` gọi hàm này trong trang trước khi gửi ([mã nguồn](https://github.com/tauri-apps/tauri/blob/dev/crates/tauri/scripts/process-ipc-message-fn.js)). Chưa đo bằng Tauri thật.

Đọc bảng này:

- **Worker thread đơn thuần gần như không giúp.** Tiến trình chính vẫn phải nhận đối tượng từ trang rồi sao chép lần nữa cho worker.
- **Không cần `MessagePort` với `utilityProcess` nữa.** Khi mỗi lần gửi còn vài trăm byte, đi qua tiến trình chính mất 1,2 ms, đi thẳng mất 1,3 ms; đường qua tiến trình chính giữ được bước kiểm quyền.
- **Chỗ đứng trên luồng gõ chỉ hết khi thôi gửi cả workspace.** Gửi riêng tài liệu vừa đổi là việc cần cho cả Electron lẫn Rust, nên làm trước thì không phí.
- **Phải giữ khi sửa:** thứ tự lưu, báo lỗi về trang, lưu trước khi đóng và khi đăng xuất, và xử lý khi tiến trình phụ chết giữa lúc ghi.

Chưa đo trên macOS.

## Hiện trạng

### Lịch sử và GitHub

- Repo `dpm14092006-UIT/latex`, công khai. `main` trên máy đi trước GitHub 13 commit; nhánh `upgrade-20261223-find` trên GitHub đã có đủ các commit đó.
- Bản phát hành mới nhất là 0.9.0 (23/12/2026). `package.json` ghi 0.9.1 nhưng chưa có tag.
- CI của `f670eac` hỏng ở hai bài kiểm tra lỗi thời: `smoke:latex` đòi font Arial trên Ubuntu, `desktop-smoke` trên macOS chờ dòng gợi ý phím đã bị bỏ khỏi hộp trích dẫn.
- Không có commit, nhánh hay issue nào từng thử Rust hoặc Tauri.

### Khối lượng

| Phần | Dòng | Chuyển thành |
|---|---:|---|
| `backend/` (Go, không tính test) | 4.824 | Rust, giai đoạn 1 |
| Kiểm thử Go | 3.257 | Kiểm thử Rust, giai đoạn 1 |
| `electron/` (`.cjs`) | 3.086 | Rust, giai đoạn 2 và 3 |
| `src/services` | 12.070 | Khoảng 10.400 dòng có thể sang Rust ở giai đoạn 5; 14 tệp (1.655 dòng) gắn với Tiptap, CodeMirror, KaTeX hoặc PDF.js thì ở lại |
| `src/components`, `hooks`, `editor` | 8.936 | Giữ JavaScript |
| `tests/` | 17.222 | Phần lớn dùng lại; 10 tệp điều khiển Electron phải đổi cách mở app |

## Kiến trúc đích

```text
React + Tiptap (WebView2 trên Windows, WKWebView trên macOS)
        │  window.desktopAPI giữ nguyên tên hàm và kiểu dữ liệu
        ▼
app/            Tauri: cửa sổ, lệnh, quyền, một phiên bản duy nhất, đóng và lưu
crates/compile  XeLaTeX, hàng đợi, cache, SyncTeX, Pandoc, DOI
crates/store    workspace, backup, nhật ký khôi phục, từ điển
crates/pdf      cache PDF, tệp tạm và vị trí của cửa sổ PDF
crates/net      Gemini, Zotero, cập nhật
crates/platform Job Object / process group, đường dẫn TeX, kho khóa
crates/document giai đoạn 5: sinh LaTeX, BibTeX, Pandoc AST, rà soát
        ▼
XeLaTeX · Biber · Pandoc · MinerU (chương trình ngoài, giữ nguyên)
```

Giao diện chỉ gọi máy qua `window.desktopAPI`. Giữ nguyên lớp này thì React không cần biết bên dưới là Electron hay Tauri, và hai bản có thể chạy song song để so sánh.

| Việc | Hiện nay | Rust |
|---|---|---|
| Khung cửa sổ | Electron 45 | Tauri 2.13 |
| HTTP giai đoạn 1 | `net/http` | `hyper`, `tokio`. Không dùng `axum`: chỉ có 11 đường dẫn, và cần tự đặt thời hạn đọc header, thứ tự kiểm tra trước khi đọc thân |
| Dừng cả cây tiến trình | Job Object, process group trong Go | Mã riêng trên `windows-sys` và `libc` |
| Khóa Gemini | `safeStorage` | DPAPI và Keychain qua `keyring` |
| Chính tả | `nspell` trong Worker | `spellbook` 0.4 (còn alpha), chỉ đổi nếu kết quả khớp và nhanh hơn |
| Trích dẫn | Mã riêng | Giữ quy tắc riêng; `biblatex` có thể thay phần phân tích BibTeX |

### Ánh xạ tệp sang crate và module

| Tệp hiện nay | Crate, module | Hành vi khó giữ |
|---|---|---|
| `main.go` | `app::backend_main`, chỉ dùng ở giai đoạn 1 | Đúng một dòng sẵn sàng trên stdout; xóa token trước khi tạo tiến trình con; vẫn dọn dẹp khi máy chủ lỗi |
| `http.go`, `errors.go`, `request_body_budget.go` | `compile::http`, chỉ dùng ở giai đoạn 1 | Origin, token, trạng thái dừng, rồi mới tới hàng chờ, tất cả trước khi đọc thân. Thân tối đa 56 MiB, tổng 112 MiB. Go nhận khóa JSON không phân biệt hoa thường và lấy khóa trùng cuối, serde thì không |
| `process_*.go`, `process.go` | `platform::process` | Windows: Job Object tự dừng cả cây, kể cả tiến trình phụ của MiKTeX còn sót sau khi chạy xong. macOS: process group, vẫn dừng nhóm khi lệnh thoát bình thường. Go gắn Job sau khi tiến trình đã chạy nên có một khe hở nhỏ; Rust nên tạo tiến trình ở trạng thái tạm dừng, gắn xong mới cho chạy |
| `parent_*.go` | `platform::parent` | Windows giữ handle từ đầu để không nhầm mã tiến trình dùng lại; macOS hỏi lại mỗi 2 giây |
| `memory_*.go` | `platform::memory` | macOS đọc `vm_stat`, trang 4 hoặc 16 KiB |
| `queue.go`, `adaptive.go` | `compile::queue`, `compile::adaptive` | `tokio::sync::Semaphore` không đủ: cần giảm giới hạn mà không ngắt việc đang chạy, trả lại chỗ khi hủy đúng lúc vừa được cấp, và đóng thì đánh thức mọi người chờ |
| `compile.go` | `compile::service`, `compile::validate`, `compile::latex_error` | Gộp yêu cầu trùng: chỉ dừng TeX khi người chờ cuối cùng rời đi. hyper hủy hàm xử lý khi client ngắt, nên lượt biên dịch phải chạy ở task riêng. Base64 chặt, tên tệp an toàn cho Windows |
| `passes.go`, `aux_seed.go`, `pdf_cache.go` | `compile::passes`, `compile::cache` | Tối đa 4 lượt; tệp phụ trợ cũ gây lỗi thì làm lại sạch đúng một lần |
| `warm.go` | `compile::warm` | Tối đa 2 XeLaTeX chờ sẵn ở dấu nhắc, mỗi bản một thư mục mà lượt biên dịch nhận luôn. Việc dừng và việc nhận mã thoát phải loại trừ nhau, nếu không có thể dừng nhầm tiến trình khác. Trên Windows phải dừng xong mới xóa được thư mục |
| `tex_safety.go` | `compile::tex_env` | Go đặt biến môi trường cho cả tiến trình. Khi mã nằm trong app Tauri phải đặt riêng cho từng lệnh con |
| `layout.go`, `positions.go` | `compile::layout`, `compile::positions` | SyncTeX chỉ giải nén khi được hỏi, tối đa 128 MiB |
| `word.go`, `markdown.go`, `citation_style.go` | `compile::pandoc`, `compile::docx` | DOCX 25 MiB, 300 tệp, 64 MiB sau giải nén tính trên byte thật; từ chối mã hóa, liên kết, tên trùng; chỉ nhận đúng khối ngắt trang |
| `doi.go` | `compile::doi` | Chỉ chuyển hướng tới máy trong danh sách |
| `storage/workspace-store.cjs` | `store` (`studio.db`); định dạng cũ chỉ còn bộ nhập và bản JSON ghi lúc đóng | Ghi tệp tạm, đồng bộ xuống đĩa, rồi đổi tên có thử lại khi Windows đang khóa; tệp bị khóa không được coi là hỏng |
| `storage/recovery-journal.cjs`, `spellcheck-store.cjs` | `store::journal`, `store::dictionary` | Lưu chính lỗi thì chờ nhật ký ghi xong; định dạng cũ đọc được theo cả hai chiều |
| `documents/pdf-cache.cjs`, `pdf-file.cjs` | `store::pdf` | Siêu dữ liệu ghi sau cùng |
| `documents/pdf-engine.cjs`, `platform/*/pdf-engine.cjs` | `platform::pdf_engine` | Tải khoảng 1 GB, hủy được, dừng cả cây |
| `documents/formula-image.cjs`, `integrations/*.cjs` | `net::gemini`, `net::zotero` | Khóa cũ mã hóa bằng `safeStorage`; Zotero chỉ loopback, không chuyển hướng |
| `app/updater.cjs` | `net::updater` | Giữ bộ cập nhật riêng. Bộ của Tauri bắt buộc chữ ký riêng, không tắt được |
| `main.cjs` | `app::window`, `app::shutdown` | Lưu trước khi đóng, chờ tối đa 15 giây; lưu khi Windows đăng xuất (Tauri chưa có, xem mục dưới) |
| `preload.cjs` | `app::commands` và một tệp JavaScript nhỏ | Giữ nguyên `window.desktopAPI`, kể cả các giá trị đọc được ngay |
| `app/backend-client.cjs` | Bỏ ở giai đoạn 3 | Hủy theo `id` vẫn phải còn |
| `app/app-protocol.cjs`, `external-links.cjs`, `log-output.cjs`, `accessibility.cjs`, `pdf-window.cjs`, `platform/*/environment.cjs` | `app::protocol`, `app::links`, `platform::log`, `app::accessibility`, `app::pdf_window`, `platform::tex_paths` | Không ghi chữ của tài liệu vào log; cửa sổ PDF giữ trang đang đọc |

### Rà lại thư viện và dự án Rust

Tra ngày 26/12/2026 trên crates.io và GitHub: phiên bản, ngày phát hành, giấy phép, hệ điều hành. Chỉ những dòng ghi "đang dùng" là đã chạy thử.

| Việc | Chọn | Không chọn, vì sao |
|---|---|---|
| Khung cửa sổ | `tauri` 2.13.1 (12/12/2026). Tài liệu Tauri 3 khuyên app phát hành ở lại 2.x | `tauri` 3.0.0-alpha.7: bản thử, xem mục dưới |
| Tiến trình | Mã riêng, đang dùng | `command-group` ngừng từ 2023. `process-wrap` 11.1 còn tốt, nhưng phần cần dùng chỉ vài chục dòng và vẫn phải tự lo giới hạn đầu ra, thời hạn |
| Khóa Gemini | `keyring` 4.2 | `keyring` 5 còn alpha |
| Mạng (DOI, Gemini, Zotero, cập nhật) | `reqwest` 0.13 | `self_update`: không khớp quy tắc cập nhật của app |
| DOCX, SyncTeX nén | `zip` 9, `flate2` 1.1, `quick-xml` 0.43 | `async_zip` không cần: việc chạy ở luồng riêng |
| Word, Markdown | Vẫn gọi Pandoc | `docx-rs`, `docx-rust`, `rdocx`: chỉ đọc ghi DOCX, không thay được Pandoc. `pandoc`, `pandoc_ast`, `pandoc_types` ngừng từ 2023–2024 |
| SyncTeX | Chuyển `layout.go` sang | `synctex-parser` 0.2 (17/12/2026) còn rất mới và tài liệu chỉ ghi macOS, Linux |
| Chính tả | `spellbook` 0.4.2 (MPL-2.0), chỉ khi khớp `nspell` | `zspell` ngừng từ 2024, `hunspell-rs` từ 2022 |
| BibTeX | `biblatex` 0.12, để so với mã hiện có | `nom-bibtex`, `serde_bibtex`: ít người dùng. `hayagriva` 0.10 dành cho Typst |
| Công thức | Giữ KaTeX | `latex2mathml` ngừng từ 2020, `mitex` từ 2024 |
| Xem PDF | Giữ PDF.js | `hayro` 0.10, `pdfium-render` 0.9 đang phát triển tốt, nhưng thay sẽ phải làm lại chọn chữ, tìm kiếm và liên kết |
| Ghi tệp an toàn | Mã riêng | `atomicwrites` ngừng từ 2024. `atomic-write-file` 0.3 không thử lại khi Windows đang khóa tệp |
| Kiểu dữ liệu giữa Rust và giao diện | Test hợp đồng cho `window.desktopAPI` | `tauri-specta` 2 vẫn là bản ứng viên từ lâu |
| Kiểm thử giao diện trên macOS | `tauri-plugin-webdriver` 0.2.5 (15/12/2026), thử ở giai đoạn 0 | |

**Tauri 3 kèm Chromium.** Bản thử có thêm lựa chọn đóng gói Chromium riêng thay cho WebView2 và WKWebView ([tài liệu](https://v3.tauri.app/develop/cef/)). Nhờ vậy bản Mac có thể tránh rủi ro gõ tiếng Việt của WebKit. Đổi lại, Tauri ghi rõ gói nặng thêm hàng trăm MB và tốn RAM hơn, tức mất phần lớn lý do rời Electron. Cách dùng hợp lý: thử WKWebView trước; nếu gõ tiếng Việt không đạt thì hoặc giữ Electron, hoặc chờ Tauri 3 chính thức rồi chỉ dùng Chromium cho bản Mac.

**Dự án tương tự để tham khảo.** [Scribe](https://github.com/GeorgeKiritsis/Scribe) (MIT, khoảng 100 sao) là app soạn LaTeX bằng Tauri 2 cho Windows, macOS và Linux, dùng `zip` 9, `reqwest` 0.13 và bộ cập nhật của Tauri. Các dự án khác tìm được ([Glossa](https://github.com/Weifeng2Wu/glossa), [Disk-Leaf](https://github.com/nigam-30/Disk-Leaf), [tuhi](https://github.com/woodRock/tuhi)) mới có từ tháng 10–11/2026 và gần như chưa có người dùng. Không dự án nào hợp để dùng làm nền: chúng soạn mã LaTeX, còn VietLaTeX soạn văn bản trực quan.

### Các điểm để ngỏ đã tra lại

Tra ngày 25/12/2026 trong tài liệu và mã nguồn. **Chưa có điểm nào được chạy thử.**

| Điểm | Trả lời | Còn phải làm |
|---|---|---|
| Lưu khi Windows đăng xuất | **Tauri chưa hỗ trợ.** Lớp cửa sổ `tao` ghi rõ chưa xử lý `WM_QUERYENDSESSION`, và thoát ngay khi nhận `WM_ENDSESSION` ([mã nguồn](https://github.com/tauri-apps/tao/blob/dev/src/platform_impl/windows/event_loop.rs)). Phải tự bắt thông điệp này, hoãn tắt máy, lưu rồi mới thoát. Sau 5 giây Windows cho người dùng ép đóng ([Microsoft](https://learn.microsoft.com/windows/win32/shutdown/wm-queryendsession)) | Thử đăng xuất thật |
| PDF lớn dạng nhị phân | Lệnh trả `tauri::ipc::Response` gửi byte thô, không qua JSON ([tài liệu](https://v2.tauri.app/develop/calling-rust/#returning-array-buffers)), nên chưa cần giao thức riêng. CSP phải cho phép `ipc:` và `http://ipc.localhost`; bị chặn thì Tauri lùi về đường chậm hơn ([mã nguồn](https://github.com/tauri-apps/tauri/blob/dev/crates/tauri/scripts/ipc-protocol.js)) | Đo 1, 10 và 75 MB trên hai hệ |
| Tắt trợ năng WebView2 | Truyền được `--disable-renderer-accessibility` qua `additionalBrowserArgs`, nhưng phải ghi lại các cờ mặc định của Tauri. Microsoft khuyên app phát hành không dựa vào cờ vì có thể bị bỏ ([Microsoft](https://learn.microsoft.com/microsoft-edge/webview2/concepts/webview-features-flags)), và WebView2 tự cập nhật ngoài tầm kiểm soát của app | Thử Grammarly với tài liệu dài. macOS: chưa tìm thấy cách tương đương |
| Bộ cài NSIS | Mẫu của Tauri hiểu `/S`, `/UPDATE`, `/R`, **không** hiểu `--updated --force-run`: sẽ cài xong mà không mở lại app. Mẫu cũng không biết thư mục và khóa gỡ cài của electron-builder ([mẫu](https://github.com/tauri-apps/tauri/blob/dev/crates/tauri-bundler/src/bundle/windows/nsis/installer.nsi)). Có thể thêm bằng `installerHooks` (trước và sau khi cài); không đủ thì dùng mẫu riêng ([tài liệu](https://v2.tauri.app/distribute/windows-installer/)) | Nâng cấp thật từ bản đã phát hành, và quay ngược lại |
| WebView2 có sẵn không | Tài liệu Tauri ghi Windows 11 và Windows 10 từ bản tháng 4/2018 đã có. Kèm bộ cài ngoại tuyến thì thêm khoảng 127 MB, bộ tải nhỏ khoảng 1,8 MB nhưng cần mạng ([tài liệu](https://v2.tauri.app/distribute/windows-installer/)) | Chọn bộ tải nhỏ; thử máy không có WebView2 |
| DMG universal | Công cụ của Tauri nhận `universal-apple-darwin` và ghép hai kiến trúc bằng `lipo` ([mã nguồn](https://github.com/tauri-apps/tauri/blob/dev/crates/tauri-cli/src/interface/rust/desktop.rs)). Chỉ đóng gói được trên máy Mac. Không thấy tùy chọn kèm tệp "Đọc trước khi cài.txt", nên giữ bước tạo DMG riêng. TeX và Pandoc vẫn phải tự ký như hiện nay | Thử trên CI macOS |
| Phiên bản macOS thấp nhất | App hiện yêu cầu macOS 26.0. Đặt lại được trong cấu hình Tauri | Không |
| Kiểm thử giao diện trên macOS | **Đã có cách:** tài liệu Tauri hướng dẫn WebdriverIO với máy chủ WebDriver nhúng, chạy trên cả Windows và macOS ([Tauri](https://v2.tauri.app/develop/tests/webdriver/), [WebdriverIO](https://webdriver.io/docs/desktop-testing/tauri/platform-support)). Cách này không thử được bộ gõ thật | Chuyển 10 tệp kiểm thử desktop |
| Gõ tiếng Việt trên WKWebView | Rủi ro có thật: bản sửa lỗi của WebKit năm 2026 ghi bộ gõ tiếng Việt và tiếng Hàn thoát sai chế độ gõ, phải bấm dấu cách hai lần ([Safari Technology Preview 245](https://webkit.org/blog/17970/release-notes-for-safari-technology-preview-245/)). WebKit đi theo macOS nên app không tự sửa hay ghim phiên bản được | **Chưa kiểm được: cần người gõ trên máy Mac thật** |
| `crypto.subtle` và clipboard trong WKWebView | App dùng cả hai; chúng cần trang được coi là an toàn. **Chưa xác minh** với giao thức riêng của Tauri trên macOS | Thử ở giai đoạn 0 |

## Các giai đoạn

Mỗi giai đoạn phát hành được riêng và quay lại được. Mọi giai đoạn phải đạt trên cả Windows và macOS (Intel và Apple Silicon) mới tính là xong.

### 0. Chuẩn bị

- CI xanh trên cả năm job.
- Cài Rust; ghim phiên bản bằng `rust-toolchain.toml`. Bản ổn định hiện nay là 1.101.0. Đã xong trên máy phát triển ngày 26/12/2026: Rust ở `D:\Rust`, công cụ C++ 14.52 và Windows SDK 26100 trong Visual Studio 2026. Lệnh `cargo` cần `RUSTUP_HOME=D:\Rust\rustup`, `CARGO_HOME=D:\Rust\cargo` và `D:\Rust\cargo\bin` trong PATH; các biến này chưa được ghi vào hệ thống.
- Thêm `cargo fmt`, `clippy`, `cargo test`, `cargo audit` và phần đối chiếu với Go vào CI. Đã có `.github/workflows/rust.yml`; lượt đầu đạt trên Windows và macOS Intel, trừ bước quét lỗ hổng chưa chạy xong. Bước này nay chạy riêng vì mất hơn 6 phút.
- **Môi trường tách riêng để thử cài đặt và đăng xuất.** Máy này là Windows 11 Home nên không có Hyper-V hay Windows Sandbox. Docker Desktop và WSL2 đã có nhưng chỉ chạy Linux. Máy ảo Windows cần thêm phần mềm như VirtualBox, bộ cài Windows, và nhiều RAM hơn mức 1,3–2,6 GB còn trống lúc đo (máy có 15 GB). Chưa cài.
- Lưu số đo gốc của bản Electron: mở app, gõ, RAM, biên dịch, dung lượng, trên cả hai hệ.
- **Thử nhanh Tauri trước khi viết gì nhiều:** mở `dist` hiện có trong Tauri trên hai hệ, gõ tiếng Việt bằng Telex và VNI (UniKey, EVKey, bộ gõ macOS), mở tài liệu 1.000 đoạn, công thức MathLive, PDF.

**Điểm dừng:** nếu gõ tiếng Việt trên WKWebView mất chữ hoặc lặp chữ mà không sửa được, hoặc bản Tauri trên Windows gõ, mở app hay dùng RAM kém bản Electron quá 10%, thì giữ Electron. Khi đó phần Rust của giai đoạn 1 chỉ đáng thay Go nếu chủ dự án muốn một ngôn ngữ chung, vì người dùng không thấy khác.

### 1. Backend Go → Rust, vẫn trong Electron

Mã nằm trong `rust/`, từng phần lên `main` khi đạt điều kiện trong [RUST-TEST-PLAN](RUST-TEST-PLAN.md). Chủ dự án quyết định chuyển hẳn sang Rust ngày 28/12/2026: app và bộ cài dùng backend Rust từ đó. `backend/` (Go) giữ thêm một bản phát hành để đối chiếu.

Viết lại thành tệp chạy cùng tên `vietlatex-backend`, cùng giao thức trong [BACKEND-HTTP](BACKEND-HTTP.md). Electron không phải sửa.

| Thứ tự | Tệp Go | Lưu ý |
|---|---|---|
| 1 | `main`, `http`, `errors`, `request_body_budget` | Token, Origin, giới hạn body, từ chối JSON thứ hai |
| 2 | `process_*`, `parent_*`, `memory_*` | Hủy phải dừng cả cây; app chết thì tiến trình con cũng dừng |
| 3 | `queue`, `adaptive`, `pdf_cache` | Gộp yêu cầu trùng, tăng giảm worker |
| 4 | `compile`, `passes`, `aux_seed`, `warm`, `tex_safety` | Phần khó nhất: tiến trình XeLaTeX khởi động sẵn |
| 5 | `layout`, `positions` | Cảnh báo tràn lề, thiếu ký tự, SyncTeX |
| 6 | `word`, `markdown`, `doi`, `citation_style` | Giới hạn ZIP, ảnh, chuyển hướng DOI |

**Đạt khi:** toàn bộ `tests/integration` qua với tệp Rust; chạy đối chiếu Go và Rust trên cùng bộ tài liệu cho cùng mã lỗi, AST, cảnh báo và vị trí dòng; `test:bench` không chậm hơn 5%; không còn tiến trình hay thư mục tạm sau khi hủy. Giữ Go trong repo thêm một bản phát hành rồi mới xóa.

### 2. Phần dữ liệu của Electron → Rust

Chuyển `workspace-store`, `recovery-journal`, `spellcheck-store`, `pdf-cache`, `gemini`, `zotero`, `updater`, `pdf-engine` thành các crate, kèm kiểm thử tương ứng trong `tests/electron`.

**Đạt khi:** Electron và Tauri dùng chung `studio.db` và chung các tệp di trú, vẫn nhập được hồ sơ JSON cũ; thử hỏng tệp, đầy ổ, mất điện giữa lúc ghi.

**Bản Electron cuối phải làm thêm một việc:** chép dữ liệu đang nằm trong `localStorage` ra tệp trong hồ sơ. Kho này gắn với Chromium của Electron nên app Tauri không đọc được. Nó đang giữ nhãn phiên bản, số liệu sử dụng, từ điển cũ, ghi chú cũ và một số lựa chọn giao diện.

### 3. Khung Electron → Tauri, chạy song song

- Viết 43 kênh IPC trong `main.cjs` thành lệnh Tauri và một lớp `desktopAPI` tương đương `preload.cjs`.
- Gọi thẳng `crates/compile`, bỏ HTTP, cổng và token.
- Giữ các cam kết hiện có: lưu trước khi đóng, lưu khi Windows đăng xuất, một phiên bản duy nhất, chỉ cấp quyền clipboard, CSP, chặn điều hướng ngoài.
- Trả PDF bằng lệnh nhị phân của Tauri; chỉ làm giao thức riêng nếu đo thấy chậm. Có báo cáo cộng đồng rằng 10 MB qua lệnh nhị phân mất khoảng 200 ms trên Windows và 5 ms trên macOS; cần đo lại.
- Cửa sổ PDF riêng: dùng PDF.js cho cả hai hệ. Bản hiện nay dựa vào trình xem PDF có sẵn của Chromium.
- Tắt trợ năng của WebView2 như hiện nay để Grammarly không làm treo tài liệu dài; kiểm tra lại với NVDA và VoiceOver.

**Đạt khi:** bộ kiểm thử desktop qua trên cả hai hệ; gõ, mở và RAM không kém bản Electron quá 10% trên cùng máy; dùng thử với tài liệu thật ít nhất một tuần.

#### Kết quả trên Windows, 28/12/2026

App ở `rust/app` trả lời đủ `window.desktopAPI` và gọi thẳng các crate, không còn tiến trình backend, cổng hay token. Người dùng vẫn nhận bản Electron.

| Trung vị 3 lượt xen kẽ, 400 đoạn có công thức, cửa sổ hiện | Tauri | Electron |
|---|---|---|
| Mở app tới lần vẽ đầu | 1.442 ms | 1.448 ms |
| Gõ một chữ tới khi vẽ xong | 10,8 ms | 11,4 ms |
| Bộ nhớ riêng của mọi tiến trình | 371 MiB | 368 MiB |
| Bộ nhớ đang dùng (working set) | 574 MiB | 555 MiB |
| Số tiến trình | 7 | 9 |

Không số nào kém quá 10%, nhưng app cũng không nhanh hay nhẹ RAM hơn. Tệp chạy bản release nặng 18,2 MB và dùng WebView2 của Windows; lợi ích là bớt dung lượng cài. Đo lại bằng `node tests/benchmarks/tauri-electron-bench.mjs`. Chữ được đưa vào bằng Playwright, không qua bộ gõ.

Đã kiểm bằng `npm run test:tauri`: soạn thảo, ảnh, biên dịch, Word và Markdown, lưu tệp, cửa sổ PDF không gọi được lệnh của app, đóng ngay sau khi gõ, lưu bị từ chối thì cửa sổ vẫn còn, trang sập rồi đóng; hai app dùng chung một hồ sơ qua lại mà giữ tài liệu, lịch sử và lựa chọn trong `localStorage`.

Khi rà thiết kế đã sửa: sau khi trang sập và được nạp lại, app lại chờ trang lưu trước khi đóng; đóng app lúc đang chuẩn bị cập nhật thì hủy bước chuẩn bị; Quit từ menu, Dock và đăng xuất trên macOS đều đi qua bước lưu.

Chưa kiểm:

- Gõ Telex và VNI bằng UniKey, EVKey; đăng xuất Windows thật; NVDA.
- macOS trên máy Apple Silicon thật, Dock, đăng xuất và VoiceOver.
- Dùng thử với tài liệu thật một tuần.

Khác bản Electron: phải nhập lại khóa Gemini; cửa sổ PDF về trang 1 sau mỗi lần cập nhật.

#### Kết quả trên macOS, 29/12/2026

`npm run test:tauri:mac` chạy trên máy macOS 26 Intel của CI. Playwright không vào được WKWebView, nên bản debug nạp một script thử (`VIETLATEX_TEST_SCRIPT`) và trả kết quả qua đường lưu tệp của app. Đã đạt: biên dịch, Pandoc, ảnh, cửa sổ PDF, `crypto.subtle`, clipboard có mặt, lưu khi nhận SIGTERM và khi bấm Cmd+Q, mở lại còn chữ và lựa chọn.

Bộ gõ Telex có sẵn của macOS, phím thật qua System Events: "Tiếng Việt có dấu, đường đi." ra đúng. Dò thêm 31 lượt "Tiếng Việt" trong trình soạn thảo (đầu đoạn, giữa đoạn, tiêu đề, sau Enter, gõ nhanh 15 ms, trang bận 150 ms sau mỗi phím, ngay sau khi mở app): 30 đúng. Lượt sai là lần gõ đầu tiên sau khi máy vừa bật bộ gõ; trang không nhận được chữ "T" ở phím đầu, bộ gõ trả nó về muộn. Bài thử vì thế gõ mồi một phím. Chưa thử VNI, và OpenKey, EVKey trên macOS.

### 4. Phát hành bản Tauri cho máy đang dùng

Bản đã cài tự tìm bộ cài mới, nên bản Tauri phải khớp với chúng:

| | Bản đang cài yêu cầu |
|---|---|
| Tên tệp | `Viet-Latex-Studio-<phiên bản>-Setup.exe` và `-universal.dmg`, kèm `.sha256` |
| Windows | Bộ cài nhận `/S --updated --force-run`, cài vào thư mục cũ, gỡ sạch bản Electron, mở lại app. Bộ cài NSIS mặc định của Tauri không làm đủ, cần thêm phần móc vào hoặc mẫu riêng |
| macOS | Trong DMG phải có đúng tên `Viet Latex Studio.app`, bundle id `vn.vietlatex.studio`, chữ ký hợp lệ |
| Dữ liệu | Hồ sơ `latex-word-studio` và `user-data-location.json` giữ nguyên |
| Khóa Gemini | Người dùng nhập lại một lần |

Nếu đổi tên app, giữ các tên kỹ thuật trên cho tới khi mọi máy qua được bản này.

**Đạt khi:** nâng cấp thật từ bản Electron cuối lên Tauri và quay ngược lại đều giữ nguyên tài liệu, trên máy Windows sạch, máy có dữ liệu cũ, Mac Intel và Mac Apple Silicon. Phát hành dạng thử trước khi thành `latest`. Sau hai bản ổn định mới xóa `electron/` và Go.

#### Kết quả bộ cài, 29/12/2026

`npm run desktop:build:tauri` dựng thư mục app rồi đưa cho `electron-builder --prepackaged`, nên bộ cài dùng đúng mẫu NSIS và DMG của bản Electron: cùng tên, khóa registry, tham số và chương trình gỡ. Không cần mẫu riêng của Tauri. Bộ cài Windows kèm bộ tải nhỏ của WebView2, chỉ chạy khi máy chưa có.

| | Tauri | Electron 0.10.0 đã phát hành |
|---|---:|---:|
| Bộ cài Windows | 36,3 MB | 144,5 MB |
| Bộ cài macOS universal | 513 MB | 744 MB |

`.github/workflows/tauri.yml` thử trên máy chưa từng cài app:

- Windows: bản 0.10.0 đã phát hành → Tauri → Electron của nhánh này → Tauri → gỡ, bằng `/S --updated --force-run`. Mỗi lần: cùng thư mục, một mục gỡ cài, không sót tệp của bản trước, app tự mở lại, chữ đã gõ còn đủ. Gỡ app không xóa tài liệu.
- macOS: chính bộ cập nhật của bản Electron (`electron/app/updater.cjs`) lấy app từ DMG và thay app cũ; app mới có chữ ký hợp lệ, đủ hai kiến trúc, mở được, ghi dữ liệu và thoát.

Hai bộ cài thử tải được từ mục Artifacts của lượt chạy.

Chưa kiểm được trên CI: máy Windows không có WebView2, máy Apple Silicon thật, macOS quay lại bản Electron, ký Developer ID (script dừng nếu có `CSC_LINK`), và các mục chưa kiểm của giai đoạn 3.

#### Rà soát trước khi phát hành, 29/12/2026

Đã sửa:

- Lỗi bất ngờ (panic) trong một lệnh làm trang chờ mãi. Lệnh giờ chạy trong tác vụ riêng và trả lỗi về trang.
- Trên macOS 26.0 và 26.1, WebKit chưa có `Map.getOrInsertComputed` và `Math.sumPrecise` (có từ Safari 26.2) nên không hiện được PDF. App dùng bản `legacy` của PDF.js, có mã bù.

Kiểm thử thêm:

- `tests/desktop/tauri-suite.mjs` chạy 10 bài desktop viết cho Electron trên app Tauri, qua `tests/support/tauri-shell.mjs`. Trên máy phát triển Windows: 10/10 đạt. CI không có TeX trên Windows nên chạy 3 bài.
- `tests/desktop/tauri-cases.mjs`: mọi lệnh với giá trị lạ; liên kết ra ngoài; nạp lại trang; tắt cưỡng bức 20 lần sau khi lưu; yêu cầu đăng xuất của Windows (`WM_QUERYENDSESSION`); đóng hai lần; kho bị chương trình khác giữ; tài liệu 2.000 đoạn với emoji và chữ nhiều hệ; hủy biên dịch và đóng app lúc đang biên dịch; kho hỏng; nhật ký không chứa chữ của tài liệu. Đạt. Bài gõ theo cách UniKey gửi phím (xóa lùi rồi chèn chữ, 10 lượt) chỉ chạy trên CI. Đạt. Một lần mở app đầu tiên trên máy CI chậm mất hơn 30 giây; bài thử nay chờ 90 giây và ghi lại thời gian.
- App Tauri bản 0.9.9 tự cập nhật lên bản đang phát hành trên cả hai hệ (`upgrade-win.mjs`, `update-mac.mjs`). Windows đạt mọi lượt. macOS đạt 3 trong 4 lượt, lượt đạt cuối mất 286 giây; ở lượt hỏng app vẫn mở sau 20 phút và chưa rõ vì sao, nên bài thử nay ghi thời gian từng bước. Khi cập nhật hỏng, app giữ bản đang chạy và báo lỗi.

Cả 8 mục CI của `d3c3dc3` đạt.

Đo lại vỏ ngày 29/12/2026 bằng `tauri-electron-bench.mjs` (trung vị, Tauri / Electron): 400 đoạn, 3 lượt: mở 1.347 / 1.312 ms, gõ một chữ 10,4 / 9 ms, bộ nhớ riêng 372 / 371 MiB. 1.000 đoạn, 2 lượt: mở 1.823 / 1.964 ms, gõ 13 / 13,9 ms, 499 / 498 MiB. Hai vỏ ngang nhau.

Từ 0.11.0, `release.yml` phát hành bản Tauri và chạy bài cài đè lên bản cũ với đúng tệp sẽ phát hành. `electron/` và Go được giữ cho tới sau hai bản ổn định.

Phần chưa là Rust, theo thiết kế: giao diện và trình soạn thảo (React, Tiptap, MathLive, CodeMirror, PDF.js), cùng phần đổi tài liệu ra LaTeX và Word ở `src/services` (giai đoạn 5 và 6, chưa làm). XeLaTeX, Pandoc và bộ đọc PDF là chương trình ngoài.

### 5. Xử lý tài liệu → Rust

Theo thứ tự lợi ích: rà soát dự án, tìm và thay toàn dự án, chính tả; rồi BibTeX, nhập Word, Excel và tệp nén; cuối cùng là `DocumentSerializer`.

Phần nào giao diện gọi theo từng lần gõ thì phải đo trước, vì chuyển dữ liệu qua lại có thể chậm hơn tính tại chỗ. Mỗi phần chỉ được thay khi cho kết quả giống từng ký tự với bản JavaScript trên toàn bộ dữ liệu mẫu. 57 tệp trong `tests/unit` là nguồn kết quả chuẩn.

### 6. Xét lại trình soạn thảo

Chưa lên lịch. Chỉ mở lại khi một khung soạn thảo Rust chứng minh được trên WebView2 và WKWebView: gõ tiếng Việt, bảng gộp ô, trích dẫn, công thức, hoàn tác, dán từ Word và tài liệu 3.000 đoạn, và đọc lại được tài liệu cũ.

## Rủi ro lớn nhất

| Rủi ro | Vì sao | Cách giảm |
|---|---|---|
| Gõ tiếng Việt trên macOS | WebKit gửi sự kiện gõ theo thứ tự khác Chromium; ProseMirror vẫn phải vá riêng cho Safari | Thử ở giai đoạn 0, trước khi đầu tư |
| Hai nhân trình duyệt thay vì một | Dàn trang bản thảo, `content-visibility`, MathLive có thể khác giữa hai hệ | Ảnh chụp đối chiếu trên cả hai hệ |
| Mất chữ khi Windows đăng xuất | Tauri thoát ngay, không chờ lưu | Tự xử lý thông điệp tắt máy; thử đăng xuất thật trước khi phát hành |
| Kiểm thử giao diện trên macOS | Playwright gắn được vào WebView2 nhưng không gắn được vào WKWebView | Dùng WebdriverIO với máy chủ nhúng; gõ tiếng Việt vẫn cần người thử |
| Mất dữ liệu khi chuyển | `localStorage` và khóa Gemini gắn với Electron | Bản Electron cuối xuất dữ liệu; luôn tạo điểm khôi phục trước khi cài |
| Hỏng tự cập nhật | Quy ước tên và tham số ở giai đoạn 4 | Nâng cấp thử từ bản đã phát hành, không phải bản dev |
| Hành vi lệch âm thầm | Backend có nhiều giới hạn và ngoại lệ nhỏ | Đối chiếu Go và Rust trên cùng đầu vào |

## Không làm trong đợt này

- Thay XeLaTeX bằng Tectonic. Tectonic vẫn chủ yếu là mã C, không bớt phụ thuộc, và tài liệu trong repo cho thấy app đã từng rời Tectonic.
- Thay Pandoc. Chưa tìm thấy thư viện Rust nào chuyển Word có công thức sang Pandoc AST.
- Đổi giao diện, thêm tính năng, hay làm lại đồng bộ.

## Cần quyết định

1. Có đưa P1 lên `main` hay không. App vẫn không gọi tới mã Rust.
2. Có dựng máy ảo Windows để thử bản Tauri hay không, và dùng phần mềm nào.
3. Có máy Mac để gõ thử tiếng Việt thật. CI chỉ có máy Intel ảo và không thay được việc này.

## Nguồn

Phiên bản và lượt tải crate tra trên crates.io ngày 25/12/2026: tauri 2.13.1, axum 0.8.9, tokio 1.55.0, windows 0.101.0, nix 0.32.0, process-wrap 11.1.0, keyring 4.2.0, reqwest 0.13.5, zip 9.10.1, flate2 1.1.11, quick-xml 0.43.0, serde_json 1.0.157.

- [Phiên bản Tauri](https://v2.tauri.app/release/tauri/), [Tauri 2.12](https://v2.tauri.app/blog/tauri-2.12/), [bộ cài Windows](https://v2.tauri.app/distribute/windows-installer/), [kiểm thử WebDriver](https://v2.tauri.app/develop/tests/webdriver/)
- [Playwright với WebView2](https://playwright.dev/docs/webview2)
- [Đo tốc độ truyền dữ liệu của Tauri](https://github.com/orgs/tauri-apps/discussions/11915) (báo cáo cộng đồng)
- [Lỗi thứ tự sự kiện gõ của WebKit](https://bugs.webkit.org/show_bug.cgi?id=165004), [nhật ký prosemirror-view](https://unpkg.com/prosemirror-view@1.42.8/CHANGELOG.md)
- [taino-edit](https://github.com/juanma-dev/taino-edit), [spellbook](https://docs.rs/crate/spellbook/latest), [Tectonic](https://lib.rs/crates/tectonic)
