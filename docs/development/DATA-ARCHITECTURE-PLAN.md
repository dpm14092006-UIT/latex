# Kiến trúc dữ liệu và hệ thống mới

Ngày lập: 25/12/2026, trên commit `219a3b0`. Trạng thái: **đã duyệt ngày 26/12/2026; đã chọn engine bằng số đo; D1 đến D4 và phần gửi tệp của D6 xong trên Windows, chưa chạy trên macOS**. Đi cùng [RUST-MIGRATION-PLAN](RUST-MIGRATION-PLAN.md) và [RUST-TEST-PLAN](RUST-TEST-PLAN.md). Nhánh `nghiên-cứu-rust` đã gộp vào `xây-dựng-database` ngày 28/12/2026 (`8683b14`).

## Duyệt và tích hợp ngày 26/12/2026

Người dùng đã duyệt triển khai trên nhánh `xây-dựng-database`. Nhánh này tiếp nhận bản triển khai `efa8f4e` từ `xây-dựng-database-rust`, giữ nguyên lịch sử commit. D1–D4 và phần truyền tệp bằng mã băm của D6 đã có mã; kết quả kiểm tra tích hợp được ghi ngay dưới. D5 đã duyệt nhưng còn phụ thuộc Tauri; phần bỏ HTTP của D6 chờ backend Rust thành mặc định và Tauri. D7 được triển khai tiếp ngày 27/12/2026; xem kết quả D7 bên dưới. Giữ đường lui JSON lúc đóng trong hai bản phát hành theo thiết kế hiện tại.

## Kiểm chứng bản tích hợp ngày 26/12/2026

Phạm vi đợt này là đưa kho đã triển khai vào nhánh `xây-dựng-database`, giữ giao diện và backend biên dịch Go hiện tại. Không thay vỏ Electron bằng Tauri hay coi D5, toàn bộ D6 và D7 là đã xong.

Các lỗi được tái hiện rồi sửa trong lúc tích hợp:

- Đóng kho sau khi ghi dự phòng có thể xuất JSON cũ, làm mất một lần lưu đã báo thành công. Khi còn bản dự phòng mới hơn, app không xuất JSON từ kho cũ; lần lưu tiếp phải gửi trọn workspace. Tải lại cửa sổ đồng bộ đúng bản dự phòng đã xác nhận trước khi đọc kho.
- Nhật ký có cùng `savedAt`, hoặc đồng hồ lùi, có thể bị bỏ qua hoặc phát lại sau một lần ghi kho mới hơn. Mỗi lần ghi kho tăng `store.generation` trong cùng giao dịch với dữ liệu; mỗi lần lưu dự phòng được xác nhận có một nhật ký ghi ngay kèm generation. Nhật ký mới được sắp thứ tự ngay cả khi đồng hồ đứng yên. Kho ghi nhận dấu tệp JSON đã tồn tại trong giao dịch lưu để không nhập nhầm nó sau lần lưu mới và tắt đột ngột.
- Bản sao SQLite qua kiểm tra cấu trúc vẫn có thể chứa văn bản nén hoặc generation hỏng. Trước khi nhận bản sao, app kiểm tra cả hai; không đạt thì thử bản sao cũ hơn. Sửa đổi mới hơn do bản app cũ ghi vào JSON vẫn được ưu tiên so với nhật ký trước đó.

Kiểm tra trên Windows sau khi dọn mã:

| Kiểm tra | Kết quả |
|---|---|
| `npm run check` | Đạt: ngân sách kiến trúc, ESLint, Go vet/test, Node unit, 33 bài nâng cấp/đọc LaTeX và build Vite; dùng XeLaTeX và Pandoc thật |
| `cargo fmt --check`, `cargo clippy --locked --all-targets -- -D warnings`, `cargo test --locked` | Đạt; 83 bài Rust, trong đó 38 bài của kho |
| Dựng release `vietlatex-store`, rồi `npm run test:unit` với `VIETLATEX_REQUIRE_STORE=1`, `VIETLATEX_KILL_ROUNDS=200` | 624 đạt, 0 lỗi, 3 bỏ qua theo điều kiện Windows (Unix signal/symlink); không bỏ qua kiểm thử kho |
| `node scripts/run-ui-tests.mjs` | 36/36 đạt, không cần chạy lại |
| `node tests/desktop/stored-pictures-desktop.mjs` | Hiện, chèn, chép, dán, xuất và biên dịch ảnh đạt trong app thật |
| `node tests/desktop/quit-failure-desktop.mjs` | Lưu lỗi thì hủy thoát, giữ cửa sổ và backend hoạt động |
| `node tests/benchmarks/history-bench.mjs` | 41 phiên bản, mở lịch sử 50 ms; nhập và đọc đủ 41 phiên bản |
| `node tests/benchmarks/storage-soak.mjs --saves=1000` | Đạt phép so nội dung cuối phiên; số đo chi tiết chỉ in ra, không giữ thêm tệp kết quả trùng |

Đã rà diff của các tệp nhập từ nhánh triển khai và các sửa lỗi bổ sung, giữ test hồi quy gọn, sửa dòng trắng thừa trong `rust/backend/Cargo.toml`, không thêm dependency, dữ liệu cá nhân, mã debug hoặc tệp sinh không cần thiết. CI phải đạt trên đúng commit của nhánh trước khi đưa vào `main`; các lượt CI của bản gốc bên dưới không thay cho kiểm tra commit tích hợp.

Giới hạn còn lại: nếu tiến trình kho dừng giữa lần ghi rồi không mở lại được thì không biết generation cuối, nên nhật ký dự phòng đó vẫn theo quy tắc timestamp cũ. Khi vừa phải phục hồi từ bản sao cũ vừa gặp đồng hồ lùi, nhật ký có generation lớn hơn bản sao vẫn cần timestamp mới hơn để tự nhận; tệp hỏng và nhật ký được giữ để cứu dữ liệu. Chưa thử mất điện hay ổ đĩa đầy vật lý; bài kiểm hiện mô phỏng bằng tắt tiến trình và giới hạn trang SQLite. Kiểm ảnh trên gói Windows đã khóa gỡ lỗi vẫn là giới hạn nêu ở phần kiểm thử trước đó.

## Đối chiếu lịch sử trước khi tích hợp

- Phiên Claude `43d65cb0-ff2a-4639-b581-a335f403cff8` đã nhận yêu cầu triển khai database trên nhánh riêng. Bản thiết kế và các bài đo đã có trong commit `2442bf4` trên nhánh `xây-dựng-database-rust`; ba tệp benchmark trùng với commit đó; kế hoạch tổng đã có liên kết tới bản thiết kế này. Bản tài liệu còn sót ở đây vẫn ghi “chờ duyệt”, còn commit đó đã ghi “đã duyệt”.
- Bản triển khai tiếp theo nằm trên nhánh `xây-dựng-database-rust`, tại thời điểm rà soát là `efa8f4e`. Xem kế hoạch trên nhánh đó để biết engine đã chọn, tiến độ D1–D7 và các giới hạn kiểm thử hiện tại. Các mục “chờ duyệt” bên dưới giữ lại trạng thái của đề xuất ban đầu, không mô tả tiến độ mới nhất.
- Nhánh `nghiên-cứu-rust` hiện ở `5c04050`; nhánh thử lưu qua tiến trình riêng `claude/vigorous-hypatia-fef26f` ở `dc0b389`. Cả ba worktree đều sạch khi rà soát. Không gộp các nhánh trong lần lưu bản thiết kế này.
- Lịch sử phiên Claude xác nhận đã viết lại thông tin tác giả Git; các mã commit trong phần đề xuất ban đầu có thể là mã trước lần viết lại. Giữ chúng như dấu vết lịch sử.
- Kiểm tra lại trên Windows: ESLint hai script benchmark đạt; cả hai benchmark chạy xong với mã thoát 0. Lượt đo engine cho trung vị lưu JSON 160,45 ms, bản vá SQLite FULL 0,55 ms; lượt đo IPC cho lưu toàn workspace 193,8 ms và bản vá qua main 1,1 ms. Giữ nguyên tệp kết quả ngày 25/12 để làm bằng chứng của bảng đo gốc, không ghi đè bằng lượt đo mới.
- Giới hạn: đây là kiểm tra các bài đo của thiết kế, không phải kiểm thử nghiệm thu kho Rust. Không chạy lại các phép thử dữ liệu thật và JavaScript/Rust dùng chung tệp vốn dùng script một lần, không xác nhận kết quả CI/macOS trong lượt rà soát này. Không sửa mã ứng dụng hoặc triển khai thêm D1–D7.


## Kết luận

1. **Chỗ chậm của phần lưu trữ là cách tổ chức dữ liệu, không phải ngôn ngữ.** App giữ mọi thứ trong một tệp JSON và ghi lại cả tệp sau mỗi lần ngừng gõ 0,3 giây. Trên máy này tệp nặng 15,6 MB, trong đó 95% là ảnh không hề đổi.
2. **Kho dữ liệu viết bằng Rust, đặt trên SQLite, một tệp `studio.db`.** Đã đo năm engine nhúng bằng Rust: SQLite dùng ít RAM nhất và chiếm đĩa ngang mức thấp nhất, lưu dưới 1 ms.
3. **Ba thay đổi về cấu trúc dữ liệu:** ảnh tách khỏi văn bản và gọi bằng mã băm; mỗi lần lưu chỉ gửi khối vừa đổi; mỗi bản lịch sử chỉ lưu tài liệu có thay đổi.
4. **Chỉ một bên hiểu dữ liệu: `rust/crates/store`.** Electron dùng chính kho Rust này, không viết bộ nhập thứ hai bằng JavaScript. Khi đổi khung sang Tauri, phần dữ liệu không phải làm lại.
5. **Không nhanh hơn:** thời gian XeLaTeX chạy (1,4–1,8 giây), và độ trễ hiện chữ khi gõ ở tài liệu ngắn.

## Số đo

Windows, Ryzen 9 7940HS, SSD NVMe, Electron 45.8.2. Dữ liệu giả có cùng hình dạng với không gian làm việc thật: 15 MB, 32 ảnh, 0,46 MB chữ. Mỗi ô là trung vị. Số gốc: [storage-20261225.json](../../tests/benchmarks/results/storage-20261225.json).

| Việc | Hiện nay | Thiết kế mới | Ghi chú |
|---|---:|---:|---|
| Lưu sau khi sửa một đoạn, tính từ trang tới lúc xong | 295 ms | 1,2 ms | |
| Tiến trình chính đứng trong lần lưu đó | 112 ms | dưới 1 ms | |
| Trang (luồng gõ) đứng | 25 ms | dưới 1 ms | |
| Ghi xuống đĩa mỗi lần lưu | 15 MB | 16 KB | chưa tính nhật ký và bản sao lưu |
| Đọc dữ liệu khi mở app | 95 ms | 6 ms | danh sách và tài liệu đang mở |
| Kiểm tra dữ liệu trong trang khi mở | 167 ms | 2,1 ms | đo trong Node, không phải trong trang |
| Đọc 41 bản lịch sử của một tài liệu | 3.515 ms | 36 ms | |
| Trang chuẩn bị dữ liệu lưu, tài liệu 3.000 khối | 8,1 ms | 0,06 ms | |
| 41 bản sao lưu thật trên máy này | 453,6 MB | 7,15 MB | đủ mọi phiên bản, đã so ngược |

Dòng cuối dùng dữ liệu thật, chạy hoàn toàn trong RAM, chỉ in kích thước và số đếm. Chưa đo trên macOS.

Chạy lại:

```powershell
$env:ELECTRON_RUN_AS_NODE='1'; node_modules/electron/dist/electron.exe tests/benchmarks/storage-engine-bench.mjs; Remove-Item Env:ELECTRON_RUN_AS_NODE
node tests/benchmarks/storage-ipc-bench.cjs
npm run test:bench:cache
```

Lệnh cuối cho số đo tệp kèm theo ở vấn đề 5 bên dưới. Thời gian kiểm tra dữ liệu, sinh LaTeX và thống kê dữ liệu thật đo bằng script dùng một lần, không giữ lại.

### Electron và Rust dùng chung một tệp: đã thử

Thử ngày 26/12/2026 bằng một chương trình Rust nhỏ dùng một lần (Rust 1.101.0, rusqlite 0.44.0), với schema trong tài liệu này và tệp đặt trong thư mục có dấu tiếng Việt:

- Electron ghi 300 khối và 50 bản vá rồi bị tắt cưỡng bức, WAL chưa gộp. Rust mở lên đọc ra kết quả **giống từng byte** với JavaScript.
- Rust ghi thêm 400 bản vá rồi thoát không đóng tệp. Electron đọc đúng, `integrity_check` đạt.
- Một lần lưu trong Rust mất 1,5 ms (trung vị), bên JavaScript là 0,6 ms. Hai phép đo khác bài nên không kết luận bên nào nhanh hơn. Cả hai chủ yếu chờ ổ đĩa đồng bộ: **đổi sang Rust không làm việc lưu nhanh hơn, đổi cấu trúc dữ liệu mới làm được.**

## Mổ xẻ hệ thống hiện tại

### Một lần gõ đi qua những đâu

```text
gõ → ProseMirror → 120 ms → xuất JSON cả tài liệu
                 → 300 ms → ghép vào cả không gian làm việc (mọi tài liệu, mọi ảnh)
                          → sao chép sang tiến trình chính
                          → JSON.stringify 15 MB → tệp tạm → đồng bộ đĩa → đổi tên
                          → mỗi 5 giây trở lên: nén cả khối vào recovery-journal/
                          → mỗi 2 phút: chép cả tệp vào backups/
```

### Lỗi thiết kế, xếp theo mức ảnh hưởng

| # | Vấn đề | Bằng chứng | Mã |
|---|---|---|---|
| 1 | Ảnh nằm trong văn bản dưới dạng base64, nên mọi thao tác lên văn bản đều phải kéo theo ảnh | 14,85 trong 15,57 MB là ảnh | `ImageBlock.js` (`attrs.src`) |
| 2 | Đơn vị ghi là cả không gian làm việc | Hai bản sao lưu liền nhau thường chỉ lệch 0–500 byte, nhưng mỗi lần lưu ghi lại đủ 15,6 MB | `useWorkspacePersistence.js`, `workspace-store.cjs` |
| 3 | Lịch sử là các bản chép đầy đủ | 41 bản, 454 MB, chỉ có 17 ảnh và 1.052 khối chữ khác nhau; 14 bản không khác gì bản liền trước | `backupNow` |
| 4 | Xem lịch sử một tài liệu phải đọc mọi tài liệu | Có trần 384 MB mỗi lượt đọc để khỏi quá tải | `useDocumentVersions.js` |
| 5 | Tệp kèm theo đi qua base64, JSON, HTTP, giải mã JSON rồi băm lại, kể cả khi PDF đã có trong bộ nhớ đệm | 2 ms khi không có tệp, 143 ms với 4 MB, 807 ms với 20 MB | `backend-client.cjs`, `compile.go` |
| 6 | Dữ liệu nằm ở năm nơi với năm cách bảo đảm an toàn: JSON chính, nhật ký, bản sao lưu, `spellcheck-v1.json`, `localStorage` | Nhãn phiên bản nằm trong `localStorage`, tách khỏi bản được gắn nhãn | `VersionLabels.js` |
| 7 | Sinh LaTeX lại cả tài liệu mỗi lần đổi | 7,6 ms với 350 khối, 54 ms với 3.000 khối | `DocumentSerializer.js` |

Vấn đề 1 là gốc của 2, 3 và 4. Chỉ riêng việc tách ảnh đã giảm khoảng 20 lần lượng dữ liệu mà ba vấn đề kia phải xử lý.

Vấn đề 5 bổ sung cho kế hoạch Rust: con số "Go cộng HTTP chỉ 3–4 ms" ở đó đo trên tài liệu toàn chữ.

### Phần đang tốt, giữ nguyên

- Ghi nguyên tử, xếp hàng ghi, không coi tệp bị khóa là tệp hỏng.
- Lưu trước khi đóng cửa sổ và khi Windows đăng xuất.
- Lịch giữ bản sao lưu: 15 bản gần nhất, 12 giờ, 14 ngày, cùng các bản ghim.
- `pdf-cache/`: là dữ liệu bỏ đi được, mỗi tài liệu một tệp. Chuyển vào CSDL không lợi gì.

## Chọn hệ quản trị cơ sở dữ liệu

App chạy trên một máy, một người dùng, một tiến trình ghi. Tiêu chí: cả Electron và Rust cùng đọc được một tệp; mất điện không hỏng; chạy trên Windows và macOS; không bắt người dùng cài gì.

| Phương án | Kết quả | Lý do |
|---|---|---|
| **SQLite** (`rusqlite` 0.44.0, kèm SQLite 3.55.0) | **Chọn** | Ít RAM nhất, lưu dưới 1 ms, có quan hệ và chỉ mục. Định dạng tệp ổn định, có công cụ mở và cứu dữ liệu |
| redb 5.0.1 | Loại | RAM ngang SQLite khi giới hạn cache, nhưng tệp to gấp đôi, lưu chậm hơn; phải tự viết quan hệ, chỉ mục, di trú |
| LMDB (`heed` 0.23.1) | Loại | Lưu và đọc nhanh nhất, nhưng mở mất hơn 20 ms và ánh xạ cả tệp vào RAM; không có quan hệ |
| fjall 3.1.13 | Loại | Mở mất 30–370 ms, RAM gấp 5 lần SQLite, danh sách đọc chậm nhất |
| Turso 0.8.4 (SQLite viết lại bằng Rust) | Chưa dùng | Chưa tới 1.0; RAM gấp 7–9 lần, chương trình nặng 19 MB so với 1,9 MB. Hướng tới cùng định dạng tệp nên có thể xét lại |
| SQL Server, PostgreSQL, MySQL | Loại | Phải cài và chạy dịch vụ nền trên máy từng người dùng |
| IndexedDB | Loại | Gắn với nhân trình duyệt của Electron, Tauri không đọc được |
| Nhiều tệp JSON nhỏ | Loại | Không có giao dịch qua nhiều tệp |

### Số đo năm engine

Ngày 26/12/2026, cùng một bài viết bằng Rust, mỗi engine một tiến trình riêng, trung vị của 3 vòng xen kẽ. Cỡ dữ liệu gấp 10 lần không gian làm việc thật. Mọi engine đều đồng bộ xuống đĩa ở mỗi lần lưu.

| | SQLite, cache 256 KiB | redb, 1 MiB | LMDB | fjall, 1 MiB | Turso, 1 MiB |
|---|---:|---:|---:|---:|---:|
| Mở | 3,5 ms | 2,9 ms | 26 ms | 366 ms | 10,8 ms |
| Lưu một đoạn | 0,71 ms | 1,25 ms | 0,36 ms | 0,56 ms | 0,72 ms |
| Danh sách tài liệu | 31 µs | 30 µs | 17 µs | 139 µs | 103 µs |
| Nội dung một tài liệu | 24 µs | 4 µs | 7 µs | 12 µs | 40 µs |
| 41 bản lịch sử | 1,8 ms | 1,6 ms | 1,2 ms | 1,4 ms | 3,6 ms |
| Một ảnh | 0,37 ms | 0,27 ms | 0,18 ms | 0,26 ms | 2,2 ms |
| RAM riêng khi xong | **2,3 MB** | 3,2 MB | 7,0 MB | 11,1 MB | 14,9 MB |
| RAM thường trú | **6,2 MB** | 6,6 MB | 120 MB | 15,0 MB | 14,8 MB |
| Ổ đĩa | 137 MB | 279 MB | 137 MB | 261 MB | 136 MB |

- Các engine khóa–giá trị đọc từng mục nhanh hơn vài chục micro giây. Người dùng không thấy được khoảng đó.
- Máy đang bận lúc đo, chỉ còn 1,1 GB RAM trống. So sánh giữa các engine vẫn dùng được vì chạy xen kẽ; số tuyệt đối có thể tốt hơn trên máy rảnh.
- Cache SQLite 256 KiB đo ngang bản mặc định 2 MB, nên chọn 256 KiB.

Số gốc: [engines-20261226.json](../../tests/benchmarks/results/engines-20261226.json). Chạy lại: `node rust/bench/engines/run.mjs --build`.

Bản SQLite trước 3.51.3 có lỗi hiếm có thể làm hỏng tệp khi nhiều kết nối cùng ghi ở chế độ WAL. Bản đi kèm `rusqlite` mới hơn.

## Thiết kế cơ sở dữ liệu

Một tệp `studio.db` trong thư mục dữ liệu hiện có. Schema nằm ở một nơi duy nhất: [0001_initial.sql](../../rust/crates/store/migrations/0001_initial.sql).

| Bảng | Giữ gì |
|---|---|
| `folder`, `document` | Cây thư mục và các thuộc tính ngắn của tài liệu. Danh sách đọc từ đây, không chạm tới nội dung |
| `part` | Nội dung, tách theo loại (thân bài, mã LaTeX riêng, thiết lập, ghi chú), nén zstd |
| `edit` | Bản vá khối kể từ lần gộp gần nhất (dùng từ D4) |
| `blob`, `file` | Byte của ảnh và tệp kèm theo, gọi bằng SHA-256; tên tệp kèm theo của từng tài liệu |
| `version` | Một trạng thái trọn vẹn của một tài liệu, không trùng nhau |
| `snapshot`, `snapshot_version` | Mỗi bản sao lưu: khung không gian làm việc và danh sách phiên bản |
| `setting`, `personal_word` | Thiết lập, từ điển cá nhân |

Khác bản nháp ngày 25/12:

- Thêm cột `extra` ở `folder` và `document`. Trường nào không có cột, hoặc có giá trị mà cột không giữ được đúng từng ký tự, được giữ nguyên văn ở đây.
- `snapshot_document` thành `snapshot_version`: mã tài liệu đã có trong `version`, không cần ghi hai lần.
- `media_type` đọc từ chính các byte, không theo lời khai. Một ảnh vừa nằm trong trang vừa là tệp kèm theo vì vậy vẫn chỉ có một hàng.
- Thêm chỉ mục cho mọi khóa ngoại, để xóa một tài liệu không phải quét cả bảng.

Mỗi kết nối đặt `locking_mode=EXCLUSIVE`, `foreign_keys=ON`, `synchronous=FULL`, `busy_timeout=5000`, `fullfsync=ON`, `checkpoint_fullfsync=ON` (hai mục cuối chỉ có tác dụng trên macOS), `cache_size=-256`, `wal_autocheckpoint=256`, `journal_size_limit=4 MiB`. `page_size` và `auto_vacuum` phải đặt trước mọi lệnh khác khi tạo tệp, nếu không SQLite bỏ qua mà không báo.

### Vì sao như vậy

- **`part` tách theo loại.** Gõ trong bản thảo không phải ghi lại mã LaTeX riêng, vốn dài tới 112 KB ở tài liệu thật.
- **Nội dung tài liệu là một khối nén, không phải mỗi đoạn một hàng.** Không nơi nào cần truy vấn từng đoạn bằng SQL. Tách hàng sẽ cần khóa thứ tự và làm mỗi lần mở phải ghép lại.
- **`version` không có khóa ngoại tới `document`.** Hiện nay tài liệu đã xóa vẫn lấy lại được từ bản sao lưu; khả năng đó phải còn.
- **Ảnh nằm trong CSDL, không phải tệp rời.** Với ảnh 350 KB, thêm vào mất 3,1 ms so với 4,4 ms, đọc mất 0,5 ms so với 0,8 ms. Ảnh và chữ cùng thành công hoặc cùng thất bại trong một giao dịch. Tài liệu SQLite ghi rằng trên 100 KB thì tệp rời đọc nhanh hơn, nhưng phép đo đó làm trên Linux năm 2011 và không đúng với máy này.
- **`synchronous=FULL`, không phải `NORMAL`.** `NORMAL` nhanh hơn 0,5 ms nhưng có thể mất vài lần lưu cuối khi mất điện. Đổi lại không đáng.
- **`fullfsync` trên macOS.** Node đang dùng `F_FULLFSYNC` khi đồng bộ tệp, còn SQLite mặc định thì không. Bỏ dòng này là âm thầm giảm độ an toàn so với hiện nay. Chi phí trên máy Mac chưa đo.
- **Không dùng tìm kiếm toàn văn (FTS5).** Quét thẳng 20.000 đoạn chỉ mất 4,7 ms; dữ liệu thật mới có khoảng 1.000 khối. FTS5 mất 1,1 ms nhưng phải nuôi thêm một chỉ mục. Nếu sau này cần: bộ tách từ `unicode61` **không** coi `đ` là `d`, phải tự bỏ dấu trước khi ghi.

### Dọn dữ liệu thừa

- Ảnh không còn nơi nào nhắc tới được xóa **lúc mở app, trước khi trang nhận dữ liệu**, mỗi ngày một lần, và chỉ khi đã hơn 24 giờ. Làm lúc khác có thể xóa ảnh mà Ctrl+Z còn cần.
- Tìm ảnh còn dùng bằng cách quét nội dung thay vì đếm tham chiếu. Bộ đếm sai một lần là mất ảnh; quét thì luôn đúng, và toàn bộ văn bản của 71 phiên bản chưa tới 1 MB khi nén.
- `PRAGMA incremental_vacuum` chạy khi rảnh để trả dung lượng.

## Cấu trúc dữ liệu

### Ảnh: gọi bằng mã băm

Trong tài liệu, `attrs.src` đổi từ `data:image/png;base64,…` thành `picture:<sha256>`. Đây là tên trung lập, không phải địa chỉ, vì Electron và Tauri dùng địa chỉ khác nhau. Một hàm duy nhất đổi tên thành địa chỉ khi hiển thị; trong Electron là `vietlatex://bundle/picture/<sha256>`, cùng nguồn gốc với trang nên không phải nới CSP.

21 tệp trong `src/` có xử lý khối ảnh và phải rà lại. Những chỗ dễ sai:

| Nơi | Phải làm |
|---|---|
| Dán ra Word, trình duyệt | Đổi lại thành `data:` khi chép, vì app khác không đọc được địa chỉ riêng |
| Gói `.vls`, xuất Word, Markdown | Lấy byte từ kho; định dạng gói `.vls` giữ nguyên để máy cũ mở được |
| Kiểm tra tài liệu, giới hạn 450 KB và 12 MB | Đọc kích thước từ kho, không tính trên chuỗi |
| Ảnh xem trước | Đọc `width`, `height` từ bảng `blob` thay vì giải mã đầu tệp |
| Phiên bản và so sánh | So mã băm; hết phải băm từng ký tự của ảnh |

### Lưu: chỉ gửi khối vừa đổi

ProseMirror giữ nguyên đối tượng của mọi khối không bị sửa. So địa chỉ đối tượng từ hai đầu tài liệu là biết ngay đoạn nào đổi, không cần so nội dung:

```text
trước: [A B C D E]     sau: [A B X D E]     →  { from: 2, remove: 1, insert: [X] }
```

Bản vá dài khoảng 450 byte cho một đoạn, bất kể tài liệu dài bao nhiêu. Kho áp bản vá bằng phép cắt–ghép mảng và **không cần hiểu lược đồ của Tiptap**, nên phần Rust không phải viết lại ProseMirror.

Giao thức lưu:

1. Trang gửi `{ documentId, baseRevision, patch, parts }`. Trang giữ lại bản vá cho tới khi có trả lời.
2. Kho kiểm `baseRevision` bằng số hiện có, ghi `edit` cùng `document` trong một giao dịch, rồi trả số mới.
3. Số không khớp thì kho từ chối và trang gửi cả tài liệu. Mọi sai lệch tự sửa bằng cách này.
4. Gửi lại một lần đã ghi thì khóa chính `(document_id, revision)` chặn ghi trùng.
5. Đủ 200 bản vá hoặc 128 KB sau khi nén, hoặc khi chuyển tài liệu và đóng app, kho gộp chúng vào `part` rồi xóa. Gộp tài liệu 300 khối mất khoảng 3 ms.

Vì mỗi lần lưu đã bền vững, `recovery-journal/` không còn việc để làm.

### Lịch sử: chỉ lưu thứ đã đổi

Mỗi bản chụp gồm cây thư mục và danh sách `(tài liệu, phiên bản)`. Tài liệu không đổi thì trỏ về phiên bản cũ. Không có gì đổi thì không tạo bản mới. Lịch giữ bản như hiện nay.

### Kiểu dữ liệu phía Rust

```rust
pub struct DocumentId(Box<str>);
pub struct PictureHash([u8; 32]);
pub struct Revision(u64);

/// Mỗi khối giữ nguyên dạng JSON, chỉ phân tích khi thật sự cần đọc bên trong.
pub type Block = Arc<RawValue>;

pub struct BlockPatch { pub from: u32, pub remove: u32, pub insert: Vec<Block> }

pub struct SaveRequest {
    pub document: DocumentId,
    pub base: Revision,
    pub patch: Option<BlockPatch>,
    pub parts: Vec<(PartKind, Vec<u8>)>,
}
pub enum SaveError { RevisionMismatch { current: Revision }, Locked, DiskFull, Damaged }

/// Đầu vào biên dịch gọi ảnh bằng mã băm, không mang theo byte.
pub struct CompileInput { pub latex: Arc<str>, pub files: Vec<(FileName, PictureHash)> }
```

`SaveError` tách từng loại vì app phải xử lý khác nhau: tệp bị khóa thì thử lại, đầy đĩa thì báo người dùng, hỏng thì mới khôi phục.

## Kiến trúc hệ thống

```text
React + Tiptap
   │  window.desktopAPI: saveDocument, loadDocument, listVersions, compile
   │  (mỗi lần gửi vài trăm byte; ảnh và PDF đi bằng byte thô)
   ▼
Lớp vỏ: Electron hôm nay (gọi tiến trình kho Rust), Tauri sau này (gọi thẳng); chỉ kiểm quyền và chuyển lệnh
   ├── kho Rust   một kết nối ghi duy nhất, mọi lần ghi xếp hàng tại đây
   │        └── studio.db (WAL) ── kết nối chỉ đọc cho lịch sử, tìm kiếm, ảnh
   ├── biên dịch   hàng đợi, gộp yêu cầu trùng, XeLaTeX chờ sẵn
   └── mạng        DOI, Gemini, Zotero, cập nhật
```

| Quy tắc | Lý do |
|---|---|
| Chỉ một kết nối được ghi, trên luồng riêng | Không có tranh chấp khóa. Thêm ảnh hoặc sao lưu có lúc mất 50–90 ms, không được chạy trên luồng cửa sổ |
| Mỗi thao tác của người dùng là một giao dịch | Không có trạng thái nửa vời |
| Tắt app theo thứ tự: trang gửi nốt, kho gộp và đóng, rồi mới thoát | Giữ cam kết hiện có |
| Khóa Gemini không vào CSDL | Vẫn ở kho khóa của hệ điều hành |
| Chỉ `rust/crates/store` mở `studio.db` | Schema, di trú và bộ kiểm tra chỉ có một bản |

**Mở app.** Đọc danh sách, văn bản của mọi tài liệu, rồi hiện trang; ảnh tải khi cuộn tới. Toàn bộ văn bản thật chỉ 0,7 MB nên chưa cần tải từng tài liệu. Nhờ vậy phần React đang giữ cả không gian làm việc trong bộ nhớ không phải viết lại ngay.

**Tạo PDF.** Trong Rust, biên dịch chạy cùng tiến trình với kho: nhận mã băm, ghi ảnh ra thư mục làm việc, chạy XeLaTeX. Khóa bộ nhớ đệm tính từ mã LaTeX và mã băm, không đụng tới byte ảnh. Phần mất 143 ms ở bảng trên biến mất; thời gian XeLaTeX giữ nguyên.

## An toàn dữ liệu

| Sự cố | Hiện nay | Thiết kế mới |
|---|---|---|
| App bị tắt giữa lúc ghi | Còn tệp cũ | Giao dịch dở bị bỏ khi mở lại |
| Mất điện | Mất phần sau lần lưu cuối | Như trên, và khoảng hở ngắn hơn vì lưu rẻ hơn |
| Tệp chính hỏng | Lấy bản sao lưu mới nhất | Lấy bản sao đầy đủ mới nhất, giữ tệp hỏng để cứu |
| Phần mềm diệt virus giữ tệp | Đổi tên thất bại, phải thử lại | Không còn bước đổi tên; `busy_timeout` chờ khóa |
| Đầy ổ đĩa | Báo lỗi, giữ cửa sổ mở | Như vậy |
| Ảnh bị hỏng một byte | Không phát hiện | Mã băm không khớp, báo đúng ảnh nào |

**Một tệp duy nhất là điểm yếu mới.** Trước đây hỏng một tệp còn 41 tệp khác. Vì vậy:

- mỗi ngày một bản sao đầy đủ bằng `VACUUM INTO` vào `backups/studio-<ngày>.db`, giữ 7 bản; bản của hôm nay được làm mới sau mỗi 10 phút có lưu (84 ms cho 11 MB), thưa hơn khi kho lớn;
- kiểm toàn bộ (`integrity_check`, liên kết, định nghĩa bảng) lúc mở app, mỗi ngày một lần, sau phiên không đóng sạch, hoặc khi nạp thấy dữ liệu hỏng; và kiểm bản sao ngay sau khi tạo;
- CSDL hỏng thì lấy bản sao mới nhất còn tốt, cùng cả lịch sử trong đó, rồi lấy tiếp phần mới hơn từ `workspace-v1.json` nếu có. Trường hợp xấu nhất mất phần gõ từ bản sao gần nhất: tối đa 10 phút với kho cỡ 11 MB;
- bản sao chỉ được coi là có khi đã đồng bộ xuống đĩa và đổi tên xong, như cách làm hiện nay.

**Thư mục mạng và thư mục đồng bộ đám mây.** `user-data-location.json` cho phép đặt dữ liệu ở bất kỳ đâu. WAL không chạy đúng trên ổ mạng vì cần tệp `-shm` dùng chung bộ nhớ. Kho đặt `locking_mode=EXCLUSIVE` trước lần đọc đầu tiên, nên SQLite không tạo tệp đó nữa; không cần dò loại ổ. Máy thứ hai mở cùng thư mục được báo tệp đang bị khóa và dừng, thay vì cùng ghi. Đã thử qua SMB (`\\localhost`) trên Windows: trọn bộ kiểm thử kho đạt, gồm 60 lần tắt đột ngột; một lần lưu mất 1,7 ms so với 1,3 ms trên ổ trong máy. Chưa thử với một máy chủ khác thật sự, và chưa thử OneDrive hay iCloud.

## Chuyển dữ liệu cũ và quay lui

1. Mở `workspace-v1.json`, áp nhật ký khôi phục nếu mới hơn, qua đúng bộ kiểm tra hiện có.
2. Ghi vào `studio.db.new`, xuất ngược ra và so với bản gốc. Lệch bất kỳ trường nào thì dừng, app tiếp tục dùng JSON và báo lỗi.
3. Khớp thì đổi tên thành `studio.db`. **Không xóa tệp cũ nào.**
4. Nhập các bản sao lưu cũ ở nền, giữ mã, ghim và nhãn. 41 bản thật mất 3 giây.
5. Chuyển `localStorage` và `spellcheck-v1.json` vào `setting` và `personal_word`. Việc này cũng gỡ một điều kiện của giai đoạn 2 trong kế hoạch Rust.

Bản sao lưu cũ có thể chứa thêm một bản chép tài liệu đang mở ở gốc tệp (15 trong 41 bản, 39 MB). Bộ nhập giữ cả phần này để xuất ngược ra đúng từng byte; vì giống hệt tài liệu tương ứng nên không tốn thêm chỗ.

**Quay lui.** Trong hai bản phát hành đầu, app ghi thêm `workspace-v1.json` kiểu cũ mỗi lần đóng. Bản app cũ mở lên thấy đúng trạng thái lần đóng cuối. App mới nhớ dấu của tệp nó đã ghi; dấu khác nghĩa là bản cũ đã sửa, khi đó tạo bản chụp rồi nhập phần mới hơn.

Sau hai bản phát hành mới hỏi người dùng có xóa bản sao lưu kiểu cũ không. Trên máy này việc đó trả lại khoảng 450 MB.

## Lộ trình

Mỗi bước dùng được riêng, quay lại được, và phải đạt trên cả Windows và macOS.

| Bước | Việc | Trạng thái | Đạt khi | Ứng với kế hoạch Rust |
|---|---|---|---|---|
| D1 | Schema, bộ nhập và xuất ngược, thử với dữ liệu hỏng. App chưa dùng tới | **Xong trên Windows**, còn macOS | Mọi mẫu cũ nhập rồi xuất giống hệt; 41 bản thật cũng vậy | `crates/store` |
| D2 | App lưu từng tài liệu vào CSDL qua tiến trình kho Rust; ảnh đã lưu gửi bằng mã băm; ghi JSON kiểu cũ khi đóng | **Xong trên Windows**, còn macOS | Lưu với 15 MB ghi dưới 0,2 MB; tắt đột ngột 200 lần không mất lần lưu đã báo xong; kho không chạy được thì app vẫn dùng JSON | Trước giai đoạn 2 |
| D2b | Trang giữ ảnh bằng mã băm và tải khi cần, thay vì giữ `data:` trong RAM | **Xong trên Windows**, còn macOS | Mở với 15 MB không chép ảnh vào trang; dán ra Word, `.vls`, xuất Word vẫn có ảnh | Trước giai đoạn 2 |
| D3 | Lịch sử theo phiên bản, nhập bản sao lưu cũ, nhãn và ghim | **Xong trên Windows**, còn macOS | Khôi phục được tài liệu đã xóa; mở lịch sử 41 bản dưới 200 ms | Trước giai đoạn 2 |
| D4 | Bản vá khối, bỏ `recovery-journal/` | **Xong trên Windows**, còn macOS | Gõ ngẫu nhiên 100.000 lần sửa, gộp lại giống hệt tài liệu trong trang | Trước giai đoạn 3 |
| D5 | Tauri gọi thẳng `crates/store`, bỏ tiến trình riêng | **Đã chạy trên Windows và macOS Intel, chưa phát hành**: `rust/app` gọi thẳng kho, và hai app mở được `studio.db` của nhau | Cùng bộ kiểm thử của kho đạt khi gọi từ Tauri; mở được tệp do bản Electron ghi | Giai đoạn 2 |
| D6 | Biên dịch nhận mã băm, bỏ HTTP | **Nhận mã băm: xong trên Windows với cả backend Go và Rust.** Bỏ HTTP thì chờ backend Rust thành mặc định và Tauri | Yêu cầu trúng bộ nhớ đệm có 20 MB tệp dưới 10 ms, so với 807 ms | Giai đoạn 3 |
| D7 | Sinh LaTeX theo khối, giữ kết quả của khối không đổi | **Đã triển khai; kiểm chứng Windows bên dưới.** CI phải đạt trước khi lên main | Giống từng ký tự với bản hiện nay trên mọi mẫu; dưới 10 ms với 3.000 khối | Giai đoạn 5 |

### Kết quả D7 ngày 27/12/2026

Triển khai trên `xây-dựng-database`, sau mốc tích hợp `dee20fd`. Chỉ cập nhật `main` bằng đúng commit đã vượt qua kiểm thử nhánh và CI.

- `createLatexSerializer()` tái sử dụng kết quả theo khối của snapshot editor bất biến, tích hợp vào `useCompileInput`. `toLatex` vẫn hỗ trợ JSON sửa tại chỗ và làm đối chứng; hai đường dùng chung thuật toán ghép tài liệu. Không thêm dependency hoặc đổi giao diện.
- WeakMap giữ chuẩn hóa, render và thông tin dòng theo khối; mỗi instance chỉ giữ một kết quả toàn tài liệu gần nhất bằng tham chiếu mạnh. Thay settings/template/trích dẫn hoặc metadata tệp sẽ cập nhật ngữ cảnh. Tái sử dụng khối vẫn phát lại số ảnh, số bảng và tập nhãn đúng thứ tự.
- Với mẫu dựng sẵn, nội dung thông thường được ghép sau các bước sửa preamble; thông tin lệnh và số dòng lấy từ từng khối. Mẫu tùy chỉnh, ký tự đánh dấu riêng, ký hiệu cần font fallback hoặc lệnh TeX điều khiển tài liệu dùng đường tổng quát để giữ nguyên kết quả.
- 10 nhóm regression so mọi trường `latex`, `images`, `imageAnchors`, `sourceBlocks`, `blockLines`: các mẫu dựng sẵn, chèn/xóa/đổi thứ tự/nhân đôi khối, ảnh/bảng/trích dẫn, bibliography thủ công, mẫu tùy chỉnh, metadata ảnh đổi và 150 lần sửa có seed. Đã so riêng với `toLatex` lấy từ Git trước sửa; các module đối chứng tạm đã được xóa.
- Bộ đơn vị: **634 đạt, 3 bỏ qua theo nền tảng**, không lỗi. Architecture budget và ESLint toàn repo đạt; bộ LaTeX hẹp sau cleanup **56/56 đạt**. Bộ UI **36/36 đạt**, 3 bài cần lượt chạy lại sau HMR/tối ưu dependency. `npm run test:upgrade` **33/33 đạt**, có PDF thật qua XeLaTeX và Word qua Pandoc. Bản dựng desktop đạt; dựng lại kho bằng `node scripts/build-store.mjs --required` với toolchain tại `D:/Rust` rồi chạy `stored-pictures-desktop.mjs` đạt: hiển thị/chèn/copy/paste/xuất/biên dịch ảnh theo mã băm. Đã rà toàn bộ diff, không giữ module tạm hoặc dữ liệu benchmark trùng.
- Benchmark tái hiện: `node tests/benchmarks/incremental-latex-bench.mjs` và thêm `--rich`; 350/3.000 khối, 5 mẫu, mỗi mẫu 30 lần sửa một khối sau 5 lượt làm nóng, đảo thứ tự đo và so đầu ra ngoài vùng tính giờ. Kết quả 3.000 khối trên Node 24.15.0/Windows: prose **5,56–5,95 ms trung vị** (cũ 52,19–56,57 ms); hỗn hợp ảnh/bảng/toán/định dạng **5,48–5,82 ms trung vị** (cũ 55,00–57,99 ms). Tóm tắt đo tại [d7-20261227.json](../../tests/benchmarks/results/d7-20261227.json).
- Giới hạn: ngưỡng dưới 10 ms được kiểm ở **trung vị**, không phải giới hạn từng lần gọi; p95 prose 6,23–7,26 ms, hỗn hợp 6,38–13,60 ms. Đây là số đo serializer trên dữ liệu tổng hợp, không phải toàn bộ độ trễ gõ/phát PDF. Lần đầu, thay ngữ cảnh diện rộng và đường tổng quát có thể phải quét lại tài liệu. Kết quả tốc độ chưa được đo trên macOS/Linux; CI kiểm chức năng theo workflow hiện tại.

### Kết quả D1

Mã nằm ở [rust/crates/store](../../rust/crates/store/). Kiểm ngày 26/12/2026 trên Windows:

- **Dữ liệu thật, chỉ đọc:** 41 bản sao lưu (475,8 MB) nhập vào rồi xuất ra, **không lệch byte nào**. CSDL nặng 7,3 MB. Nhập mất 3 giây, xuất và so mất 2 giây.
- **RAM:** cao nhất 10,1 MB trong cả lượt đó. JSON được đọc theo dòng chảy, mỗi lúc chỉ giữ một ảnh.
- **Không gian làm việc thật:** 6 thư mục, 10 tài liệu, 58 ms, không bỏ sót mục nào.
- **Lịch sử:** liệt kê 36 phiên bản mất 0,9 ms.
- **18 kiểm thử đạt:** tệp cắt ở 59 vị trí, tệp hỏng, tệp đang bị khóa, chọn giữa tệp chính, bản sao lưu và nhật ký, 96 mẫu ngẫu nhiên, câu truy vấn phải dùng chỉ mục. `clippy -D warnings` sạch.

Còn lại: chưa chạy trên macOS, nên chi phí `F_FULLFSYNC` chưa biết. Ổ mạng đã thử sau đó, xem [An toàn dữ liệu](#an-toàn-dữ-liệu); thư mục đồng bộ đám mây thì chưa.

### Kết quả D2

Đo trong app thật ngày 26/12/2026, hồ sơ tạm có 10 tài liệu, 32 ảnh, 15 MB; bản cũ là commit `0a95907`, chạy xen kẽ. Số gốc: [workspace-desktop-20261226.json](../../tests/benchmarks/results/workspace-desktop-20261226.json). Chạy lại: `node tests/benchmarks/workspace-desktop-bench.mjs`.

| | Bản cũ | Bản mới |
|---|---:|---:|
| Tiến trình đo được ghi ra mỗi lần lưu | 20–22 MB | 0,09 MB |
| Tiến trình chính đứng khi lưu | 76–84 ms | không thấy (17 ms là độ mịn của phép đo) |
| Trang đứng khi lưu | 23–25 ms | 6 ms (gần độ mịn 4 ms của phép đo) |
| Từ lúc trang báo "Đang lưu" tới "Đã lưu", gồm khoảng chờ ngừng gõ | 815–839 ms | 600–617 ms |
| Đọc lại cả không gian làm việc | 317–395 ms | 141–143 ms |
| RAM riêng: tiến trình chính | 141–241 MB | 108–127 MB |
| RAM riêng: trang | 100–102 MB | 96 MB |
| RAM riêng: tiến trình kho | không có | 1,6 MB |

Số byte ghi gồm cả dữ liệu đi qua ống giữa các tiến trình và nhật ký khôi phục của bản cũ. Máy chỉ còn khoảng 1 GB RAM trống lúc đo; mỗi bản đo 2–3 lượt.

Cách làm:

- Tài liệu không đổi được gửi bằng mã, ảnh đã lưu gửi bằng mã băm. Kho không nhận ra thứ gì thì trang gửi lại toàn bộ, nên hai bên không thể lệch lâu.
- Lịch sử lúc đó vẫn là các tệp trong `backups/`; D3 đã thay.
- Lúc mở, nếu `workspace-v1.json` hoặc nhật ký mới hơn CSDL (bản app cũ vừa chạy), kho lấy phần mới hơn và giữ trạng thái kia thành bản sao lưu. CSDL hỏng thì được đổi tên giữ lại, kho dựng lại từ bản mới nhất.
- Tiến trình kho không chạy được thì app lưu JSON như trước.

Đã kiểm: 20 kiểm thử của kho, bộ kiểm thử đơn vị và Electron, 200 lần tắt cưỡng bức tiến trình kho, kiểm thử app thật (mở, lưu, đóng, mở lại, PDF, Word), bản đóng gói Windows. CI chạy kho cùng Electron trên Windows và macOS, nhưng nhánh chưa đẩy lên nên CI chưa chạy.

Giới hạn:

- App bị tắt cưỡng bức thì `workspace-v1.json` còn ở lần đóng trước; CSDL vẫn đủ, chỉ bản app cũ thấy trạng thái cũ hơn.
- Từ điển cá nhân vẫn nằm ở `spellcheck-v1.json`; bản trong CSDL chưa dùng.
- Dựng bộ cài cần Rust. Dựng để phát triển mà thiếu Rust thì chỉ cảnh báo và app dùng JSON.

**D2 mang lại phần lớn lợi ích.** D4 chỉ đáng làm khi có tài liệu dài: ở 3.000 khối trang mất 8 ms để xuất cả tài liệu, ở 10.000 khối là 31 ms.

Nếu dừng sau D3, app Electron vẫn hưởng trọn phần lưu, mở và lịch sử, dù có chuyển sang Tauri hay không.

### Kết quả D2b

Trang chỉ còn giữ tên `picture:<sha256>` và `file:<sha256>`; ảnh hiển thị qua `vietlatex://bundle/picture/<sha256>`. Mã ở [StoredFiles.js](../../src/services/workspace/StoredFiles.js). Cùng phép đo và cùng dữ liệu như D2 (10 tài liệu, 32 ảnh, 15 MB; 2 lượt, 10 lần sửa mỗi lượt):

| | Sau D2 | Sau D2b |
|---|---:|---:|
| Đọc cả không gian làm việc | 141–143 ms | 16–17 ms |
| Từ lúc chạy app tới lúc gõ được | 1.599–1.627 ms | 1.122–1.334 ms |
| RAM riêng: tiến trình chính | 108–127 MB | 83–84 MB |
| RAM riêng: trang | 96 MB | 70–78 MB |
| Đóng app | 377–575 ms | 294–339 ms |

- Hai dạng `data:` và tên đều hợp lệ ở mọi nơi. Kho không dùng được thì ảnh mới ở lại trong tài liệu như trước.
- Word, Markdown, `.vls`, gói LaTeX và nội dung chép ra ngoài đều mang theo byte thật. Thiếu một tệp thì dừng xuất và báo, không xuất thiếu.
- Lúc biên dịch, tiến trình chính đổi tên thành byte rồi mới gọi backend Go. Khóa bộ nhớ đệm PDF ở trang đổi một lần, nên lần mở đầu tiên sau khi nâng cấp phải biên dịch lại.
- Không lưu được vào kho trong lúc trang giữ tên thì chỉ ghi nhật ký khôi phục, không ghi tên vào `workspace-v1.json` vì bản app cũ không đọc được. Lần mở sau kho tự lấy lại.
- Ảnh mất khỏi kho không chặn việc mở tài liệu: tên được giữ lại và ảnh hiện lại khi có tệp.

Kiểm trong app thật bằng `npm run test:pictures:desktop`: hiện, chèn, chép, dán, xuất bốn dạng, tạo PDF, đóng, mở lại, khôi phục từ lịch sử.

### Kết quả D3

Bản lưu nằm trong CSDL thay cho tệp JSON 15–20 MB ghi mỗi hai phút. Đo với 41 bản lưu, tài liệu đổi ở mọi bản, 15 MB ([history-bench.mjs](../../tests/benchmarks/history-bench.mjs), 3 lượt):

| Việc | Thời gian |
|---|---:|
| Mở lịch sử của một tài liệu: hỏi kho và dựng 41 phiên bản ở trang | 61–65 ms |
| Tạo một bản lưu | 9–10 ms |
| Sao cả CSDL (11 MB) vào `backups/` | 80–86 ms |

- Lịch giữ bản như trước: 15 bản mới nhất, bản cuối của 12 giờ và 14 ngày gần nhất, bản ghim không tính. Bỏ mức trần 1 GB vì không còn cần.
- Không gian làm việc không đổi thì không tạo bản tự động.
- Tệp `backups/snapshot-*.json` cũ được nhập ở nền sau khi mở app, mới nhất trước, và nằm yên tới khi hết hạn theo lịch trên, đúng như trước đây. Tệp không đọc được thì để nguyên.
- Nhãn và ghim nằm trong CSDL. `localStorage` và tệp `.pin` vẫn được ghi để bản app cũ còn thấy.
- Tài liệu đã xóa còn trong mọi bản lưu trước đó; tài liệu nhập lại với mã mới được tìm theo tên.

Giới hạn: danh sách bản lưu không còn ghi dung lượng từng bản, vì chúng dùng chung dữ liệu. Bản app cũ không thấy các bản lưu tạo sau khi nâng cấp.

### Kết quả D4

Trang gửi `documentEdit: { base, from, remove, size, insert }` thay cho cả thân bài khi ít hơn nửa số khối đổi. Đo ngày 26/12/2026, trung vị 55 lần sửa một đoạn, qua tiến trình kho thật:

| Số khối | Trang chuẩn bị | Kho ghi | Gửi đi |
|---:|---:|---:|---:|
| 300 | 0,9 → 0,07 ms | 3,4 → 1,2 ms | 96 KB → 0,5 KB |
| 3.000 | 8,5 → 0,17 ms | 18,8 → 1,2 ms | 960 KB → 0,5 KB |
| 10.000 | 30,2 → 0,48 ms | 60,2 → 1,3 ms | 3,2 MB → 0,5 KB |

Trong app thật, mỗi lần lưu ghi ra 93 → 35 KB với tài liệu 120 khối, và 39 KB với tài liệu 3.000 khối.

- Ảnh chụp JSON của trình soạn thảo dùng lại đối tượng của khối không đổi, nên phần tìm khối đổi chỉ là so địa chỉ. Biên dịch và các chỗ khác đọc ảnh chụp này cũng được lợi.
- Kho kiểm số phiên bản gốc, vị trí và số khối sau khi sửa **trước khi ghi**. Sai bất kỳ mục nào thì từ chối, trang gửi lại cả tài liệu.
- Gộp vào thân bài khi đủ 200 bản vá hoặc 128 KB sau khi nén, và khi đóng app. Không gộp lúc chuyển tài liệu vì đọc lại vẫn nhanh.
- 100.000 lần sửa ngẫu nhiên: phía kho so từng ký tự với mẫu ở mỗi lần gộp, phía trang so từng khối. Thêm 250 lần sửa qua CSDL thật, có đóng và mở lại.
- `recovery-journal/` không còn được ghi khi kho chạy. Mã vẫn giữ cho đường lui dùng tệp JSON và để nhận chỉnh sửa của bản app cũ.

### Kết quả D6, phần nhận mã băm

Yêu cầu biên dịch mang `"data": "file:<sha256>"`. Backend tra bộ nhớ đệm PDF trước; cần chạy XeLaTeX mà thiếu tệp thì trả `409` cùng danh sách `missing`, tiến trình chính gửi byte thô qua `PUT /api/files/<sha256>` rồi gọi lại. Mã ở [file_store.go](../../backend/internal/service/file_store.go) và [backend-client.cjs](../../electron/app/backend-client.cjs). Backend Rust giữ đúng quy ước này ([files.rs](../../rust/crates/compile/src/files.rs)).

Đo ngày 26/12/2026 với 20 MB tệp kèm theo, cùng một bản backend, chỉ khác cách gửi:

| | base64 trong JSON | Mã băm |
|---|---:|---:|
| PDF đã có trong bộ nhớ đệm (trung vị 5 lần) | 520 ms | 1,0 ms |
| Sửa chữ rồi biên dịch lại (trung vị, 2 lượt × 9 lần) | 2.104 và 2.144 ms | 1.748 và 1.545 ms |
| Bộ nhớ Go lớn nhất quan sát được | 48 MB | 3 MB |

- Tệp nằm trong thư mục tạm của phiên, tối đa 96 MB, bỏ tệp lâu không dùng nhất, xóa khi backend dừng. Mất thư mục giữa chừng thì backend xin gửi lại.
- Byte được băm lại lúc nhận; sai mã thì từ chối. Các giới hạn số tệp, dung lượng và định dạng ảnh vẫn như cũ.
- Mỗi lần biên dịch chép tệp sang thư mục làm việc, không dùng liên kết cứng, vì TeX có thể ghi vào tệp trong thư mục đó.

Đo ngày 28/12/2026 bằng `tests/benchmarks/bench-cache.mjs` sau khi gộp, trung vị, hai lượt xen kẽ mỗi bản:

| 20 MB tệp kèm theo | Go | Rust |
|---|---:|---:|
| PDF đã có trong bộ nhớ đệm, gửi mã băm | 0,61 và 0,85 ms | 0,58 và 0,71 ms |
| PDF đã có trong bộ nhớ đệm, gửi base64 | 354 và 351 ms | 174 và 169 ms |
| Sửa chữ rồi biên dịch lại, gửi mã băm | 1.498 và 1.587 ms | 1.422 và 1.523 ms |

Cả hai bản đạt mốc dưới 10 ms.
- Tài liệu còn giữ `data:` (kho không chạy) vẫn gửi base64 như trước.

### Nạp dữ liệu khi có nhiều tài liệu

Dữ liệu đi từ kho tới trang ở dạng byte JSON và chỉ được phân tích một lần, ở trang. Trước đó tiến trình chính phân tích, rồi Electron và lớp preload mỗi bên chép lại từng đối tượng. Trang cũng chỉ kiểm tra dữ liệu một lần và giữ một bản trong RAM. Đo trong app thật ngày 26/12/2026, 300 tài liệu × 120 đoạn (15 MB chữ); sau khi sửa đo 2 lượt:

| | Trước | Sau |
|---|---:|---:|
| Đọc cả không gian làm việc | 640 ms | 296–307 ms |
| Từ lúc chạy app tới lúc gõ được | 1.991 ms | 1.631–1.674 ms |
| RAM riêng: tiến trình chính | 182 MB | 76–114 MB |
| RAM riêng: trang | 179 MB | 164–166 MB |

Với 10 tài liệu thì không đổi đáng kể (17 ms). Trang vẫn nạp nội dung của mọi tài liệu. Nạp khi cần sẽ bớt thêm khoảng 100 MB ở mức 300 tài liệu, nhưng 30 tệp trong `src/` đang đọc `task.document` của tài liệu không mở (tham chiếu chéo, rà soát dự án, ghép PDF); chưa làm vì dữ liệu thật mới có khoảng 1.000 khối.

### Mở kho lớn

Kho 162 MB (100 tài liệu, 400 ảnh, 40 bản lưu): bước mở kho giảm từ 424–436 ms xuống 36–41 ms, lần đầu trong ngày 188 ms. Trước đó mỗi lần mở đều đọc mọi trang của tệp, quét toàn bộ lịch sử để tìm ảnh thừa và băm lại `workspace-v1.json`. Tệp JSON giờ được nhận ra bằng dung lượng và giờ sửa; hai giá trị đó khác mới phải băm.

Đổi lại, một trang hỏng mà việc mở và nạp không đụng tới có thể một ngày sau mới bị phát hiện. Hỏng ở phần được nạp thì vẫn phát hiện ngay, và kho tự lấy lại từ bản sao gần nhất.

Hai việc khác cũng lớn dần theo dung lượng, đo với cùng kho 162 MB:

- **Tệp JSON kiểu cũ ghi lúc đóng** mất 1,4–2,0 giây vì chứa mọi ảnh dạng base64. Nội dung không đổi so với lần ghi trước (không tính giờ lưu) thì bỏ qua, còn 65 ms. Có sửa thì vẫn phải ghi, cho tới khi hết hai bản phát hành cần đường lui.
- **Bản sao định kỳ** mất 1,15 giây và lần lưu phải chờ. Khoảng cách giữa hai bản giờ ít nhất gấp 1.000 lần thời gian sao: kho 11 MB vẫn 10 phút, kho 162 MB khoảng 19 phút.

### Đọc sẵn lúc mở app

Kho được khởi động và đọc dữ liệu ngay khi app sẵn sàng, trong lúc cửa sổ còn đang dựng. Trước đó việc này chỉ bắt đầu khi trang hỏi. Đo 4 lượt mỗi bên bằng [startup-profile.mjs](../../tests/benchmarks/startup-profile.mjs), tài liệu 120 đoạn: trang chờ dữ liệu 99–115 ms → 0 ms; tới lúc gõ được 1.311–1.382 ms → 1.182–1.310 ms. Phần còn lại chủ yếu là Electron khởi động (khoảng 170 ms) và trang dựng giao diện lần đầu (một tác vụ khoảng 400 ms).

Hồ sơ CPU của trang (120 đoạn, nạp lại 7 lượt) cho thấy hơn nửa tác vụ đó, khoảng 165 ms, là trình duyệt dàn trang lần đầu, bị tính cho plugin đánh số mục vì nó hỏi vị trí con trỏ đầu tiên. Bỏ hẳn plugin chỉ đổi trung vị từ 265 còn 254 ms, trong mức dao động giữa các lượt (213–309 ms), nên không sửa gì ở đây.

### Dùng lâu trong một phiên

Đo bằng [storage-soak.mjs](../../tests/benchmarks/storage-soak.mjs): tài liệu 600 đoạn, mỗi lần lưu đổi một đoạn, cứ 60 lần lưu tạo một bản lưu. Sau 10.000 lần:

| | Đầu phiên | Cuối phiên |
|---|---:|---:|
| Một lần lưu, trung vị | 1,08 ms | 1,19 ms |
| `studio.db` | 1,08 MB | 1,08 MB |
| `studio.db-wal` | 2,1 MB | 2,2 MB |
| RAM riêng của `vietlatex-store` | 2,4 MB | 2,2 MB (cao nhất 4,0) |

Đọc lại đúng từng ký tự. Ở lượt đó có vài lần lưu mất tới 153 ms; hai lượt sau, tổng 16.000 lần, chậm nhất 23 ms và không trùng với lúc gộp bản vá hay tạo bản lưu. Chưa rõ nguyên nhân, nhiều khả năng do việc khác trên máy dùng ổ đĩa.

### Kho bị hỏng một phần

Bài [damage.rs](../../rust/crates/store/tests/damage.rs) làm hỏng ngẫu nhiên một bit hoặc cả một khối 4 KB (toàn số 0 hoặc dữ liệu lạ) trong tệp kho, mở như app mở, rồi so nội dung mọi tài liệu. Nửa số lượt rơi vào lần mở có kiểm hằng ngày, nửa kia là lần mở bình thường. Trước khi sửa, 13 trên 600 lượt hỏng một bit nạp chữ sai mà không báo. Các chỗ đã sửa:

| Hỏng ở đâu | Trước | Giờ |
|---|---|---|
| Văn bản đã nén, bản vá | Chữ sai lọt vào tài liệu; `quick_check` của SQLite cũng không thấy | Có mã kiểm zstd 4 byte; bản vá cũng được nén |
| Chỉ mục | Tài liệu hiện trống, biến mất, hoặc mang nội dung của tài liệu khác | Đếm lại lúc đọc; dựng lại chỉ mục từ bảng, không mất gì |
| Bảng bản vá | Các sửa đổi gần nhất biến mất, tài liệu lùi về nội dung cũ | Mỗi tài liệu ghi số bản vá đang chờ, đọc thiếu là biết |
| Định nghĩa bảng, chuỗi không phải UTF-8, thiết lập không phải JSON | Lỗi chung chung, không quay về bản sao | Nhận ra là hỏng và quay về bản sao |

Sau khi sửa: 19.500 lượt hỏng một bit, rồi 7.000 lượt trộn cả hai kiểu, không lượt nào nội dung tài liệu sai mà không báo. CI chạy 150 lượt; `VIETLATEX_DAMAGE_ROUNDS` đổi con số này. Lần kiểm hằng ngày giờ so cả chỉ mục và định nghĩa bảng: 209–276 ms với kho 162 MB; lần mở khác 42–48 ms; một lần lưu vẫn khoảng 1 ms.

Còn lại: tên tài liệu và các trường ngắn không có mã kiểm, vì quay về bản sao để sửa một chữ trong tên sẽ mất nhiều hơn được.

Khi phải quay về bản sao, app còn lấy lại từ tệp hỏng những tài liệu còn nguyên và mới hơn bản sao ([salvage.rs](../../rust/crates/store/src/salvage.rs)), kèm ảnh của chúng. Chỉ tài liệu thật sự hỏng mới lùi về bản sao. Thử 5.000 lượt với bản sao cũ hơn kho: 1.532 lượt phải quay về bản sao, trong đó 807 lượt giữ được bản mới nhất của ít nhất 11 trên 12 tài liệu; mọi tài liệu ở mọi lượt đều là bản mới nhất hoặc bản trong bản sao. Tài liệu đã xóa sau bản sao gần nhất có thể hiện lại. Tệp hỏng được giữ lại với tên `studio.db.damaged-…`.

### Ổ đĩa đầy

Bài kiểm Rust giới hạn số trang của kho rồi nới từng trang một, nên lần lưu bị chặn ở mọi điểm có thể: lần nào cũng báo ổ đầy, dữ liệu cũ còn nguyên, và lưu lại được khi có chỗ. Bài Electron cho kho và tệp JSON cùng báo ổ đầy: lần lưu báo lỗi chứ không báo đã lưu, có chỗ thì lưu tiếp được. Trên trang, app hiện cảnh báo, thử lại mỗi 1,5 giây và không đóng cửa sổ khi chưa lưu được. Đây là ổ đầy mô phỏng bằng giới hạn của SQLite, chưa thử trên một ổ đĩa đầy thật.

### Kiểm thử giao diện khi đã dịch Rust

Vite theo dõi cả 12.000 tệp trong `rust/**/target`, nên trang phát triển tải mất 5,9–6,0 giây (có lượt tới 9,4) và bài `project-review` luôn quá hạn. Đã cho Vite bỏ qua thư mục `rust`: còn 2,3–2,5 giây. Chỉ ảnh hưởng lúc phát triển, không ảnh hưởng bản cài.

### Đã kiểm tra tới đâu

Trên Windows ngày 26/12/2026: 447 bài kiểm thử trang, 163 bài Electron và công cụ, 36 bài giao diện, toàn bộ kiểm thử Rust và Go, so khớp Go–Rust, 10 bài desktop, bài nâng cấp từ bản cũ, 200 lần tắt đột ngột. Gói Windows dựng được và qua bước xác minh. Bài chính tả đạt trên bản đóng gói, gồm lưu, đóng và mở lại từ kho.

CI của bản gốc `efa8f4e` đã đạt cả Windows và macOS: [Rust checks](https://github.com/dpm14092006-UIT/latex/actions/runs/51889770338), [Quality checks](https://github.com/dpm14092006-UIT/latex/actions/runs/51889770454). Bản tích hợp có sửa lỗi mới phải chạy lại CI riêng. Chưa kiểm: chèn và xuất ảnh trên bản Windows **đã đóng gói**, vì bản đó khóa tham số gỡ lỗi mà bài kiểm dùng để điều khiển app; cùng bài này đạt trên bản dựng chưa đóng gói.

### Đã sửa trong kế hoạch Rust

Đã đưa vào [RUST-MIGRATION-PLAN](RUST-MIGRATION-PLAN.md) ngày 28/12/2026:

| Chỗ | Nội dung mới |
|---|---|
| "Phần Go cộng HTTP chỉ khoảng 0,2%" | Đúng với tài liệu toàn chữ. Có 4 MB tệp kèm theo thì mất 143 ms, 20 MB thì 807 ms |
| "Nên làm trong Electron: `MessagePort` nối trang với `utilityProcess`" | Không cần. Khi mỗi lần gửi còn vài trăm byte, đi qua tiến trình chính mất 1,2 ms, đi thẳng mất 1,3 ms, và đường qua tiến trình chính giữ được bước kiểm quyền |
| `store::workspace`, `store::journal` | Chỉ còn bộ nhập dữ liệu cũ; phần còn lại là `studio.db` |
| Giai đoạn 2, "đọc và ghi đúng hồ sơ do bản Electron tạo" | Hai bản dùng chung một tệp CSDL và chung các tệp di trú |
| "Tauri đổi dữ liệu thành JSON ngay trên luồng gõ" | Hết là rủi ro: bản vá khoảng 450 byte |
| P6 trong kế hoạch kiểm thử | Cả hai backend nhận mã băm |

**Đã gộp hai nhánh** ngày 28/12/2026 (`8683b14`, mới ở máy phát triển):

- `rust/Cargo.toml` giữ cả hai phần; `Cargo.lock` do Cargo sinh lại, chỉ `thiserror` đổi phiên bản.
- `crates/compile` nhận `file:<sha256>`, trả `409` cùng `missing`, có `PUT /api/files/<sha256>`. Kho tạm tối đa 96 MB; tệp đang được một lượt biên dịch dùng thì chưa bị xóa.
- App và bộ cài dùng backend Rust.
- Kết quả và giới hạn: [RUST-TEST-PLAN](RUST-TEST-PLAN.md#sau-khi-gộp-với-kho-dữ-liệu).

## Rủi ro

| Rủi ro | Cách giảm |
|---|---|
| Sót một trong 21 tệp có xử lý khối ảnh, gây mất ảnh khi xuất | Kiểm tra tĩnh cấm `data:image` ngoài lớp chuyển đổi; thử từng đường xuất với ảnh thật |
| Tiến trình kho Rust không chạy được trên máy người dùng (thiếu tệp, bị phần mềm diệt virus chặn) | App báo rõ và tiếp tục dùng JSON; tệp cũ còn nguyên |
| Lỗi trong bộ nhập dữ liệu | So ngược trước khi dùng; không xóa tệp cũ |
| `page_size` và `auto_vacuum` bị bỏ qua khi đặt sai thứ tự | Đã gặp khi thử schema này; test đọc lại hai giá trị sau khi tạo |
| macOS chậm hơn vì `F_FULLFSYNC` | Đo trên máy Mac thật ở D1, trước khi chọn nhịp lưu |

## Không làm

- **Lưu từng phím.** Nhịp 0,3 giây đủ ngắn; ghi dày hơn chỉ hao đĩa.
- **Tách trích dẫn BibTeX thành bảng.** Chuỗi BibTeX người dùng nhập là bản gốc; tách ra rồi ghép lại có thể làm đổi nó.
- **Thùng rác, đồng bộ, mã hóa tệp.** Là tính năng mới, không thuộc đợt này.
- **ORM.** Khoảng 30 câu SQL viết tay dễ kiểm hơn.

## Cần quyết định

Đã quyết ngày 26/12/2026: kho viết bằng Rust, làm D1 rồi D2 ngay, trên nhánh `xây-dựng-database-rust`.

Đợt tích hợp trên `xây-dựng-database` giữ việc ghi `workspace-v1.json` kiểu cũ lúc đóng app trong hai bản phát hành. Chỉ xuất từ kho khi kho đã bắt kịp mọi lần lưu được xác nhận; nếu đang lưu dự phòng thì giữ nguyên bản JSON/nhật ký mới hơn.

## Nguồn

Phiên bản tra ngày 25/12/2026 trên crates.io: rusqlite 0.44.0, redb 5.0.1, heed 0.23.1, fjall 3.1.13, turso 0.8.4.

- SQLite: [WAL và lỗi WAL-reset](https://www.sqlite.org/wal.html), [các PRAGMA](https://www.sqlite.org/pragma.html), [ảnh trong hay ngoài CSDL](https://www.sqlite.org/intern-v-extern-blob.html), [VACUUM INTO](https://www.sqlite.org/lang_vacuum.html), [khi nào nên dùng SQLite](https://www.sqlite.org/whentouse.html), [FTS5](https://www.sqlite.org/fts5.html)
- [`node:sqlite` trong Node 24](https://nodejs.org/docs/latest-v24.x/api/sqlite.html), [rusqlite](https://docs.rs/crate/rusqlite/latest), [libuv dùng `F_FULLFSYNC`](https://github.com/libuv/libuv/blob/v1.x/src/unix/fs.c)
