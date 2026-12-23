# Kế hoạch nâng cấp backend và hạ tầng (23/12/2026)

Phạm vi: dịch vụ Go, tiến trình Electron, lưu trữ, đóng gói, CI. Giao diện giữ nguyên. Mọi thay đổi áp dụng cho cả macOS và Windows. Một mục chỉ được ghi "Xong" khi phép kiểm tra trong cột cuối đã đạt.

## 1. Hạng mục

### Ưu tiên 1: kết quả sai hoặc mất dữ liệu

| ID | Vấn đề đã xác nhận | Việc làm | Tiêu chí | Trạng thái |
|---|---|---|---|---|
| FIX-01 | Tài liệu có `hyperref` nhưng không có `\ref`/mục lục chỉ chạy một lượt, PDF thiếu bookmark. TikZ `remember picture` cũng cần lượt hai | Quyết định chạy lại theo tệp phụ trợ và nhật ký, không chỉ theo lệnh trong nguồn | PDF thật có `/Outlines`; tài liệu thường vẫn một lượt | Xong |
| FIX-02 | Tìm DOI/ISBN trong Zotero dừng ở trang đầu có mục thiếu tiêu đề. Tái hiện: 250 mục, DOI ở mục 180, kết quả 0 | Phân trang theo số dòng gốc, không theo số dòng sau khi lọc | Test 250 mục tìm thấy | Xong |
| FIX-03 | Bản sao lưu tự động chỉ giữ 15 bản gần nhất. Tái hiện: gõ 8 giờ, bản cũ nhất cách 43 phút | Giữ thêm mốc theo giờ và theo ngày, có trần dung lượng | Test mô phỏng nhiều ngày | Xong |
| FIX-04 | Phản hồi Crossref trên 256 KB bị bỏ, năm bài báo không được sửa. Lượt tra phụ này còn có thể giữ người dùng chờ tới hết 15 giây | Trần riêng 4 MiB, chạy song song, chờ thêm tối đa 4 giây | Test với máy chủ giả | Xong |
| FIX-05 | PDF của tài liệu đã xóa vẫn nằm trong `pdf-cache` | Dọn theo danh sách tài liệu khi mở ứng dụng | Test giữ và xóa đúng tệp | Xong |
| FIX-06 | Kiểm tra và tải bản cập nhật không có thời hạn, mạng treo thì kẹt trạng thái. Bộ cài không được kiểm lại SHA-256 trước khi chạy | Dừng khi mạng im lặng, kiểm lại mã ngay trước khi cài | Test treo và test tệp bị sửa | Xong |
| FIX-07 | Thư mục `vietlatex-pdf-engine-*` còn lại sau khi ứng dụng bị tắt đột ngột không bao giờ được dọn | Thêm vào lượt dọn thư mục tạm cũ | Test | Xong |
| FIX-08 | Phát hiện khi kiểm tra: khi thoát, lần lưu cuối của cửa sổ bị cắt ngang và để lại một bản `workspace-v1.json.*.tmp` to bằng workspace (6/6 lần thoát, có từ trước đợt này) | Đóng cửa sổ trước, đợi lưu xong rồi mới thoát | Thoát 6 lần không còn tệp tạm; `desktop-smoke` kiểm tra | Xong |

### Ưu tiên 2: hiệu năng

| ID | Vấn đề | Việc làm | Tiêu chí | Trạng thái |
|---|---|---|---|---|
| PERF-A | Mỗi lần sửa một chữ, tài liệu có trích dẫn/tham chiếu lại chạy 2–3 lượt XeLaTeX và BibTeX/Biber từ đầu | Biên dịch tăng dần: giữ tệp phụ trợ của lần thành công trước, chỉ chạy lại khi chúng thay đổi; bỏ qua BibTeX/Biber khi đầu vào không đổi | Kết quả giống biên dịch sạch; số lượt giảm; đo trước/sau | Xong |
| PERF-B | Phân tích SyncTeX chạy trước khi trả PDF | Giữ dữ liệu nén, chỉ phân tích khi giao diện hỏi; trần theo byte | Test, đo Go benchmark | Xong |
| PERF-C | Backup định kỳ đọc và phân tích lại toàn bộ workspace, chặn tiến trình chính (40 MB: 138 ms, tổng 582 ms) | Chỉ xác thực lại khi tệp khác bản đã ghi hoặc đã đọc | Đo trước/sau | Xong |
| PERF-D | Nhật ký khôi phục nén gzip mức mặc định (40 MB: gần 6 giây CPU) | Mức nén nhanh | Đo trước/sau, đọc được bản cũ | Xong |
| PERF-E | Vòng bảo trì đo RAM mỗi 5 giây suốt phiên. Trên macOS mỗi lần sinh một tiến trình `vm_stat` | Khi rảnh chỉ đo mỗi phút | Test | Xong |

### Ưu tiên 3: vận hành và phát hành

| ID | Vấn đề | Việc làm | Tiêu chí | Trạng thái |
|---|---|---|---|---|
| OPS-01 | Bản cài không lưu log. Khi backend hỏng không có gì để chẩn đoán | Log xoay vòng trong `userData/logs`, không ghi nội dung tài liệu | Test xoay vòng, lỗi ghi không làm hỏng ứng dụng | Xong |
| CI-01 | GitHub Actions dùng nhãn có thể bị đổi | Ghim theo mã commit | Kiểm tra cú pháp YAML | Xong trên máy; chưa chạy trên GitHub |
| CI-02 | Bước cài đặt lặp ở 7 job | Một composite action dùng chung | Như trên | Xong trên máy; chưa chạy trên GitHub |
| CI-03 | Chưa quét lỗ hổng thư viện chuẩn Go | `govulncheck` | Chạy được trên máy | Xong |
| DOC-01 | `BACKEND-HTTP.md` thiếu route vị trí, ghi sai trần body (56 thay vì 112 MiB) | Sửa theo mã | Đối chiếu mã | Xong |

### Cần quyết định của người dùng, không tự làm

| ID | Nội dung | Vì sao |
|---|---|---|
| ASK-01 | Ký bản cập nhật bằng khóa riêng. Hiện SHA-256 nằm cùng chỗ với bộ cài nên chỉ chống lỗi tải, không chống tài khoản GitHub bị chiếm | Người dùng phải tạo và giữ khóa bí mật |
| ASK-02 | Chứng chỉ ký mã Windows và Developer ID của Apple | Tốn phí, cần danh tính |

## 2. Theo tầng hiệu năng

| Tầng | Hiện trạng | Hạng mục |
|---|---|---|
| Giao diện → Electron (IPC) | Tự lưu sau 300 ms ngừng gõ, gửi cả workspace | PERF-C, PERF-D giảm phần sau IPC |
| Electron → Go (HTTP loopback) | JSON base64, trần 56 MiB; có gộp yêu cầu trùng và cache | Giữ nguyên: nhỏ so với thời gian XeLaTeX |
| Hàng đợi Go | FIFO, đổi số worker theo RAM | PERF-E |
| XeLaTeX/BibTeX/Biber | Chiếm gần hết thời gian chờ | PERF-A, FIX-01 |
| Hậu xử lý PDF | SyncTeX, cảnh báo dàn trang, băm | PERF-B |
| Ổ đĩa | Ghi nguyên tử + fsync, backup, nhật ký | PERF-C, PERF-D, FIX-03 |

## 3. Theo tính năng

| Tính năng | Tệp chính | Kết quả rà soát | Hạng mục |
|---|---|---|---|
| Biên dịch PDF | `compile.go`, `warm.go`, `queue.go` | Hủy, gộp, giới hạn tốt; quyết định chạy lại thiếu trường hợp | FIX-01, PERF-A |
| Trích dẫn BibTeX/Biber | `compile.go`, `tex_safety.go` | Chặn nguồn từ mạng; chạy lại thừa | PERF-A |
| Căn bản thảo với PDF | `positions.go` | Đúng, nhưng làm chậm mọi lượt biên dịch | PERF-B |
| Cảnh báo tràn lề | `layout.go` | Không cần đổi | |
| Nhập/xuất Word | `word.go`, `citation_style.go` | Kiểm tra ZIP, sandbox Pandoc tốt | |
| Markdown | `markdown.go` | Không cần đổi | |
| Tra DOI | `doi.go` | Mất dữ liệu với phản hồi lớn | FIX-04 |
| Zotero | `zotero.cjs` | Tìm DOI/ISBN thiếu kết quả | FIX-02 |
| Trợ lý Gemini | `gemini.cjs`, `formula-image.cjs` | Khóa mã hóa bằng hệ điều hành, có thời hạn và hủy | |
| Nhập PDF (MinerU) | `pdf-engine.cjs` | Còn thư mục tạm sau sự cố | FIX-07 |
| PDF gần nhất, cửa sổ PDF | `pdf-cache.cjs`, `pdf-window.cjs` | Giữ PDF của tài liệu đã xóa | FIX-05 |
| Lưu và khôi phục | `workspace-store.cjs`, `recovery-journal.cjs` | Ghi an toàn; lịch sử quá ngắn | FIX-03, PERF-C, PERF-D |
| Từ điển cá nhân | `spellcheck-store.cjs` | Không cần đổi | |
| Tự cập nhật | `updater.cjs` | Thiếu thời hạn mạng | FIX-06, ASK-01 |

## 4. Theo từng tệp

### `backend/`

| Tệp | Vai trò | Việc |
|---|---|---|
| `cmd/vietlatex-backend/main.go` | Điểm vào, tắt có trật tự | Giữ |
| `cmd/vietlatex-backend/parent*.go` | Tự dừng khi Electron mất | Giữ |
| `internal/service/compile.go` | Xác thực, gộp, chạy XeLaTeX | Tách phần chạy lượt sang `passes.go` (FIX-01, PERF-A) |
| `internal/service/passes.go` (mới) | Các lượt XeLaTeX và điều kiện chạy lại | FIX-01, PERF-A |
| `internal/service/aux_seed.go` (mới) | Kho tệp phụ trợ có giới hạn | PERF-A |
| `internal/service/warm.go` | Tiến trình XeLaTeX chờ sẵn | Giữ |
| `internal/service/queue.go`, `adaptive.go` | Hàng đợi, số worker | Giữ; nhịp đo ở PERF-E |
| `internal/service/pdf_cache.go` | Cache PDF 32 MiB | Giữ |
| `internal/service/positions.go` | SyncTeX | PERF-B |
| `internal/service/layout.go` | Cảnh báo tràn lề | Giữ |
| `internal/service/http.go`, `request_body_budget.go` | Route, token, trần body | Giữ |
| `internal/service/errors.go` | Lỗi, chạy lệnh ngoài | Giữ |
| `internal/service/tex_safety.go` | Giới hạn ghi tệp, cấu hình Biber | Giữ |
| `internal/service/process*.go`, `memory_*.go` | Cây tiến trình, RAM theo hệ điều hành | Giữ |
| `internal/service/word.go`, `markdown.go`, `citation_style.go` | Pandoc | Giữ |
| `internal/service/doi.go` | doi.org, Crossref | FIX-04 |

### `electron/`

| Tệp | Vai trò | Việc |
|---|---|---|
| `main.cjs` | Vòng đời, IPC | Nối OPS-01, FIX-05, FIX-07; FIX-08 |
| `preload.cjs` | Cầu nối giao diện | Giữ |
| `app/backend-client.cjs` | Khởi chạy và gọi Go | OPS-01 |
| `app/log-output.cjs` | Chịu lỗi ống log | OPS-01 |
| `app/updater.cjs` | Cập nhật | FIX-06 |
| `app/app-protocol.cjs`, `accessibility.cjs`, `external-links.cjs` | Giao thức, trợ năng, liên kết | Giữ |
| `documents/pdf-cache.cjs` | PDF gần nhất | FIX-05 |
| `documents/pdf-window.cjs` | Cửa sổ PDF, dọn thư mục tạm | FIX-07 |
| `documents/pdf-engine.cjs`, `pdf-engine/*.txt` | MinerU, khóa phiên bản thư viện | Giữ |
| `documents/pdf-file.cjs`, `formula-image.cjs` | Lưu PDF, ảnh công thức | Giữ |
| `storage/workspace-store.cjs` | Workspace, backup | FIX-03, PERF-C |
| `storage/recovery-journal.cjs` | Nhật ký khôi phục | PERF-D |
| `storage/spellcheck-store.cjs` | Từ điển | Giữ |
| `integrations/zotero.cjs` | Zotero | FIX-02 |
| `integrations/gemini.cjs` | Gemini | Giữ |
| `platform/mac/*`, `platform/win/*` | Môi trường từng hệ điều hành | Giữ |

### Hạ tầng

| Thư mục/tệp | Việc |
|---|---|
| `.github/workflows/quality.yml`, `release.yml`, `mac-installer.yml` | CI-01, CI-02, CI-03 |
| `.github/actions/setup/action.yml` (mới) | CI-02 |
| `.github/dependabot.yml` | Theo dõi thêm composite action |
| `packaging/mac`, `packaging/win`, `packaging/assets` | Giữ; ASK-02 |
| `packaging/tex-sandbox` | Giữ |
| `scripts/*` | Giữ |
| `docs/development/BACKEND-HTTP.md`, `ARCHITECTURE.md` | DOC-01 |

## 5. Kết quả

Đo ngày 23/12/2026 trên máy Windows 11 của dự án, khi máy đang chạy nhiều ứng dụng khác. Số tuyệt đối dao động nhiều; nên so theo cặp trước/sau.

| Phép đo | Trước | Sau |
|---|---|---|
| Sửa một chữ, tài liệu có mục lục và tham chiếu (trung vị 5 lần, hai backend chạy xen kẽ) | 7.145 ms | 4.250 ms |
| Sửa một chữ, tài liệu có BibTeX | 11.216 ms | 4.833 ms |
| Sửa một chữ, tài liệu một lượt | 3.163 ms | 2.929 ms (trong mức dao động) |
| Sửa một chữ, tài liệu có Biber (một lần đo, so với biên dịch sạch trên cùng backend) | 14.793 ms | 3.779 ms, PDF giống từng byte |
| Số lượt XeLaTeX khi sửa chữ (mục lục, tham chiếu, BibTeX, Biber) | 3 | 1 |
| Phân tích SyncTeX tài liệu mẫu 100 trang, 200.000 bản ghi | 218 ms trước khi trả PDF | 0 ms; chỉ chạy khi giao diện hỏi vị trí |
| Backup workspace 40 MB, thời gian / chặn tiến trình chính | 461 / 185 ms | 130 / 16 ms |
| Nhật ký khôi phục workspace 40 MB | 4.663 ms | 754 ms |
| Backup sau 8 giờ gõ | 15 bản, cũ nhất 43 phút | 23 bản, cũ nhất 466 phút |

Cách làm khác với dự kiến:

- PERF-D: gzip mức 1 không nhanh hơn với ảnh base64. Dùng chế độ chỉ Huffman và khối 1 MiB. Ảnh ra cùng kích thước; văn bản thuần lớn gấp đôi (4 MB chữ: 0,81 → 1,71 MB). Bản nhật ký cũ vẫn đọc được vì cùng định dạng gzip.
- CI-03: lần quét đầu báo 14 lỗ hổng trong thư viện chuẩn của Go 1.26.8. `backend/go.mod` nay ghim `toolchain go1.26.12`, Go tự tải bản này nếu máy có bản cũ hơn. Quét lại: không còn lỗ hổng.
- FIX-06 đã thử thêm với `net.fetch` thật của Electron: dừng được trước khi có header, khi đọc JSON và khi đang tải.

Đã chạy đạt: `go vet` cho Windows và macOS (`GOOS=darwin`), Go test (gồm so sánh từng byte PDF biên dịch tăng dần với biên dịch sạch), `test:unit`, `lint`, `check:architecture`, `test:upgrade`, `smoke:latex`, `smoke:serializer`, `test:word:roundtrip`, `test:load`, `test:stress`, `test:project-pdf`, `test:pdf-batching`, `test:bench`, `test:quit-failure`, `test:pdf-restore`, `test:desktop:dist`, `audit:go`.

Giới hạn còn lại:

- Chưa chạy trên máy Mac. Mã dùng chung hai nền tảng, chỉ mới kiểm tra biên dịch cho macOS.
- Workflow mới chỉ kiểm tra cú pháp; lần chạy đầu trên GitHub mới xác nhận được.
- `test:go:race` cần trình biên dịch C, máy này không có; CI Linux chạy bước đó.
- Tệp phụ trợ chỉ giữ trong RAM (8 tài liệu, mỗi tài liệu tối đa 4 MiB), nên lần biên dịch đầu sau khi mở ứng dụng vẫn đủ lượt.
- Docker sandbox: lượt đơn nay chạy `xdvipdfmx` ở container thứ hai; chưa kiểm tra bằng Docker thật.
