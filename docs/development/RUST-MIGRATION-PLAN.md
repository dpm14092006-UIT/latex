# Kế hoạch chuyển hệ thống sang Rust

Ngày lập: 25/12/2026, trên commit `f670eac`. Trạng thái: **đề xuất, chờ duyệt**. Chưa có mã Rust nào trong dự án.

## Kết luận

- **Nên làm:** thay backend Go và toàn bộ phần Electron bằng Rust, dùng Tauri 2 làm khung cửa sổ. Phần này khoảng 7.900 dòng, có kiểm thử sẵn, và cả Windows lẫn macOS cùng chạy một mã.
- **Làm sau, từng phần:** chuyển phần xử lý tài liệu không phụ thuộc thư viện web (khoảng 10.400 dòng) sang Rust.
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
| Tạo PDF | 1.390 ms (20 đoạn), 1.831 ms (1.000 đoạn). Yêu cầu trúng cache, không chạy XeLaTeX, mất 2,5 và 4,3 ms | Hòa. Phần Go cộng HTTP chỉ khoảng 0,2% |
| Lưu dữ liệu | Luồng chính đứng tối đa 16 ms (1 MB), 57 ms (10 MB), 197 ms (40 MB) | Lợi: tuần tự hóa và nén ra khỏi luồng cửa sổ. Phải tránh gửi cả workspace dạng JSON từ trang, vì như vậy chỉ dời chỗ đứng sang luồng gõ |
| RAM | Khoảng 256 MiB riêng khi rảnh: GPU 112, tiến trình chính 81, trang 52, mạng 12 | Bớt được Node trong tiến trình chính và tiến trình Go. Các phần còn lại WebView2 vẫn có |
| Nhập, xuất Word | Chưa đo; công việc nằm ở Pandoc và phần chuyển đổi JavaScript | Hòa ở giai đoạn 1–4 |
| Cập nhật | Tải bộ cài 143,5 MB trên Windows | Lợi: bộ cài nhỏ hơn. Rủi ro ở lần chuyển đầu tiên |

Hai chỗ chậm lớn nhất là XeLaTeX và trang soạn thảo đều nằm ngoài phần được viết lại. Lợi ích lưu dữ liệu cũng có thể đạt được mà không cần Rust, bằng cách chuyển việc tuần tự hóa sang một luồng phụ của Node.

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
crates/store    workspace, backup, nhật ký khôi phục, từ điển, cache PDF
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
| HTTP giai đoạn 1 | `net/http` | `axum`, `tokio` |
| Dừng cả cây tiến trình | Job Object, process group trong Go | crate `windows`, `nix` |
| Khóa Gemini | `safeStorage` | DPAPI và Keychain qua `keyring` |
| Chính tả | `nspell` trong Worker | `spellbook` 0.4 (còn alpha), chỉ đổi nếu kết quả khớp và nhanh hơn |
| Trích dẫn | Mã riêng | Giữ quy tắc riêng; `biblatex` có thể thay phần phân tích BibTeX |

## Các giai đoạn

Mỗi giai đoạn phát hành được riêng và quay lại được. Mọi giai đoạn phải đạt trên cả Windows và macOS (Intel và Apple Silicon) mới tính là xong.

### 0. Chuẩn bị

- CI xanh trên cả năm job.
- Cài Rust; ghim phiên bản bằng `rust-toolchain.toml`. Máy phát triển này chưa có Rust. Visual Studio 2026 đã cài, chưa kiểm tra phần C++.
- Thêm `cargo fmt`, `clippy`, `cargo test`, `cargo audit` vào CI.
- Lưu số đo gốc của bản Electron: mở app, gõ, RAM, biên dịch, dung lượng, trên cả hai hệ.
- **Thử nhanh Tauri trước khi viết gì nhiều:** mở `dist` hiện có trong Tauri trên hai hệ, gõ tiếng Việt bằng Telex và VNI (UniKey, EVKey, bộ gõ macOS), mở tài liệu 1.000 đoạn, công thức MathLive, PDF.

**Điểm dừng:** nếu gõ tiếng Việt trên WKWebView mất chữ hoặc lặp chữ mà không sửa được, chỉ làm giai đoạn 1 và giữ Electron.

### 1. Backend Go → Rust, vẫn trong Electron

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

**Đạt khi:** crate đọc và ghi đúng hồ sơ do bản Electron tạo, theo cả hai chiều; thử hỏng tệp, đầy ổ, mất điện giữa lúc ghi.

**Bản Electron cuối phải làm thêm một việc:** chép dữ liệu đang nằm trong `localStorage` ra tệp trong hồ sơ. Kho này gắn với Chromium của Electron nên app Tauri không đọc được. Nó đang giữ nhãn phiên bản, số liệu sử dụng, từ điển cũ, ghi chú cũ và một số lựa chọn giao diện.

### 3. Khung Electron → Tauri, chạy song song

- Viết 43 kênh IPC trong `main.cjs` thành lệnh Tauri và một lớp `desktopAPI` tương đương `preload.cjs`.
- Gọi thẳng `crates/compile`, bỏ HTTP, cổng và token.
- Giữ các cam kết hiện có: lưu trước khi đóng, lưu khi Windows đăng xuất, một phiên bản duy nhất, chỉ cấp quyền clipboard, CSP, chặn điều hướng ngoài.
- Trả PDF qua giao thức riêng thay vì lệnh thường. Có báo cáo cộng đồng rằng 10 MB qua lệnh nhị phân mất khoảng 200 ms trên Windows và 5 ms trên macOS; cần đo lại.
- Cửa sổ PDF riêng: dùng PDF.js cho cả hai hệ. Bản hiện nay dựa vào trình xem PDF có sẵn của Chromium.
- Tắt trợ năng của WebView2 như hiện nay để Grammarly không làm treo tài liệu dài; kiểm tra lại với NVDA và VoiceOver.

**Đạt khi:** bộ kiểm thử desktop qua trên cả hai hệ; gõ, mở và RAM không kém bản Electron quá 10% trên cùng máy; dùng thử với tài liệu thật ít nhất một tuần.

### 4. Phát hành bản Tauri cho máy đang dùng

Bản đã cài tự tìm bộ cài mới, nên bản Tauri phải khớp với chúng:

| | Bản đang cài yêu cầu |
|---|---|
| Tên tệp | `Viet-Latex-Studio-<phiên bản>-Setup.exe` và `-universal.dmg`, kèm `.sha256` |
| Windows | Bộ cài nhận `/S --updated --force-run`, cài vào thư mục cũ, gỡ sạch bản Electron, mở lại app. Bộ cài NSIS mặc định của Tauri không làm việc này, cần mẫu riêng |
| macOS | Trong DMG phải có đúng tên `Viet Latex Studio.app`, bundle id `vn.vietlatex.studio`, chữ ký hợp lệ |
| Dữ liệu | Hồ sơ `latex-word-studio` và `user-data-location.json` giữ nguyên |
| Khóa Gemini | Người dùng nhập lại một lần |

Nếu đổi tên app, giữ các tên kỹ thuật trên cho tới khi mọi máy qua được bản này.

**Đạt khi:** nâng cấp thật từ bản Electron cuối lên Tauri và quay ngược lại đều giữ nguyên tài liệu, trên máy Windows sạch, máy có dữ liệu cũ, Mac Intel và Mac Apple Silicon. Phát hành dạng thử trước khi thành `latest`. Sau hai bản ổn định mới xóa `electron/` và Go.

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
| Kiểm thử giao diện trên macOS | Playwright gắn được vào WebView2 nhưng không có cách chính thức cho WKWebView | Thử `tauri-plugin-webdriver`; giữ kiểm thử trên trình duyệt cho phần giao diện |
| Mất dữ liệu khi chuyển | `localStorage` và khóa Gemini gắn với Electron | Bản Electron cuối xuất dữ liệu; luôn tạo điểm khôi phục trước khi cài |
| Hỏng tự cập nhật | Quy ước tên và tham số ở giai đoạn 4 | Nâng cấp thử từ bản đã phát hành, không phải bản dev |
| Hành vi lệch âm thầm | Backend có nhiều giới hạn và ngoại lệ nhỏ | Đối chiếu Go và Rust trên cùng đầu vào |

## Không làm trong đợt này

- Thay XeLaTeX bằng Tectonic. Tectonic vẫn chủ yếu là mã C, không bớt phụ thuộc, và tài liệu trong repo cho thấy app đã từng rời Tectonic.
- Thay Pandoc. Chưa tìm thấy thư viện Rust nào chuyển Word có công thức sang Pandoc AST.
- Đổi giao diện, thêm tính năng, hay làm lại đồng bộ.

## Cần quyết định

1. Duyệt phạm vi: Rust cho mọi thứ ngoài trang web, giữ React và Tiptap.
2. Cho phép cài Rust và chạy thử giai đoạn 0.
3. Có máy Mac để gõ thử tiếng Việt thật. CI chỉ có máy Intel ảo và không thay được việc này.

## Nguồn

Phiên bản và lượt tải crate tra trên crates.io ngày 25/12/2026.

- [Phiên bản Tauri](https://v2.tauri.app/release/tauri/), [Tauri 2.12](https://v2.tauri.app/blog/tauri-2.12/), [bộ cài Windows](https://v2.tauri.app/distribute/windows-installer/), [kiểm thử WebDriver](https://v2.tauri.app/develop/tests/webdriver/)
- [Playwright với WebView2](https://playwright.dev/docs/webview2)
- [Đo tốc độ truyền dữ liệu của Tauri](https://github.com/orgs/tauri-apps/discussions/11915) (báo cáo cộng đồng)
- [Lỗi thứ tự sự kiện gõ của WebKit](https://bugs.webkit.org/show_bug.cgi?id=165004), [nhật ký prosemirror-view](https://unpkg.com/prosemirror-view@1.42.8/CHANGELOG.md)
- [taino-edit](https://github.com/juanma-dev/taino-edit), [spellbook](https://docs.rs/crate/spellbook/latest), [Tectonic](https://lib.rs/crates/tectonic)
