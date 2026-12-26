# Kiến trúc dữ liệu và hệ thống mới

Ngày lập: 25/12/2026, trên commit `219a3b0`. Trạng thái trên nhánh `xây-dựng-database`: **bản thiết kế ban đầu, được lưu lại để đối chiếu lịch sử**. Đi cùng [RUST-MIGRATION-PLAN](RUST-MIGRATION-PLAN.md); bản mới nhất của kế hoạch đó và `RUST-TEST-PLAN.md` nằm trên nhánh `nghiên-cứu-rust` (`8d97081`).

## Đối chiếu lịch sử ngày 26/12/2026

- Phiên Claude `43d65cb0-ff2a-4639-b581-a335f403cff8` đã nhận yêu cầu triển khai database trên nhánh riêng. Bản thiết kế và các bài đo đã có trong commit `2442bf4` trên nhánh `xây-dựng-database-rust`; ba tệp benchmark trùng với commit đó; kế hoạch tổng đã có liên kết tới bản thiết kế này. Bản tài liệu còn sót ở đây vẫn ghi “chờ duyệt”, còn commit đó đã ghi “đã duyệt”.
- Bản triển khai tiếp theo nằm trên nhánh `xây-dựng-database-rust`, tại thời điểm rà soát là `efa8f4e`. Xem kế hoạch trên nhánh đó để biết engine đã chọn, tiến độ D1–D7 và các giới hạn kiểm thử hiện tại. Các mục “chờ duyệt” bên dưới giữ lại trạng thái của đề xuất ban đầu, không mô tả tiến độ mới nhất.
- Nhánh `nghiên-cứu-rust` hiện ở `5c04050`; nhánh thử lưu qua tiến trình riêng `claude/vigorous-hypatia-fef26f` ở `dc0b389`. Cả ba worktree đều sạch khi rà soát. Không gộp các nhánh trong lần lưu bản thiết kế này.
- Lịch sử phiên Claude xác nhận đã viết lại thông tin tác giả Git; các mã commit trong phần đề xuất ban đầu có thể là mã trước lần viết lại. Giữ chúng như dấu vết lịch sử.
- Kiểm tra lại trên Windows: ESLint hai script benchmark đạt; cả hai benchmark chạy xong với mã thoát 0. Lượt đo engine cho trung vị lưu JSON 160,45 ms, bản vá SQLite FULL 0,55 ms; lượt đo IPC cho lưu toàn workspace 193,8 ms và bản vá qua main 1,1 ms. Giữ nguyên tệp kết quả ngày 25/12 để làm bằng chứng của bảng đo gốc, không ghi đè bằng lượt đo mới.
- Giới hạn: đây là kiểm tra các bài đo của thiết kế, không phải kiểm thử nghiệm thu kho Rust. Không chạy lại các phép thử dữ liệu thật và JavaScript/Rust dùng chung tệp vốn dùng script một lần, không xác nhận kết quả CI/macOS trong lượt rà soát này. Không sửa mã ứng dụng hoặc triển khai thêm D1–D7.

## Kết luận

1. **Chỗ chậm của phần lưu trữ là cách tổ chức dữ liệu, không phải ngôn ngữ.** App giữ mọi thứ trong một tệp JSON và ghi lại cả tệp sau mỗi lần ngừng gõ 0,3 giây. Trên máy này tệp nặng 15,6 MB, trong đó 95% là ảnh không hề đổi.
2. **Dùng SQLite, một tệp `studio.db`.** Electron 45 đang dùng đã kèm SQLite 3.54.1 nên không thêm thư viện nào. Rust mở đúng tệp đó bằng `rusqlite`.
3. **Ba thay đổi về cấu trúc dữ liệu:** ảnh tách khỏi văn bản và gọi bằng mã băm; mỗi lần lưu chỉ gửi khối vừa đổi; mỗi bản lịch sử chỉ lưu tài liệu có thay đổi.
4. **Làm trong Electron trước, Rust tiếp quản sau.** Người dùng được lợi ngay. Việc chuyển dữ liệu, phần rủi ro nhất, xong trước khi đổi khung sang Tauri.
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
| **SQLite** | **Chọn** | Có sẵn trong Electron 45; Rust dùng `rusqlite` 0.44.0 kèm SQLite 3.55.0. Định dạng tệp ổn định, có công cụ mở và cứu dữ liệu |
| SQL Server, PostgreSQL, MySQL | Loại | Phải cài và chạy một dịch vụ nền trên máy từng người dùng. Thế mạnh của chúng là nhiều máy cùng truy cập, app không cần |
| redb 5.0, fjall 3.1 | Loại | Kho khóa–giá trị thuần Rust; Electron không đọc được nên không có đường chuyển tiếp. Phải tự viết quan hệ, chỉ mục, di trú |
| LMDB (`heed` 0.23) | Loại | Đọc rất nhanh nhưng đọc không phải chỗ nghẽn; cần thêm mô-đun gốc cho Electron |
| Turso (SQLite viết lại bằng Rust) | Chưa dùng | Chưa tới 1.0. Có thể xét lại sau vì hướng tới cùng định dạng tệp |
| IndexedDB | Loại | Gắn với nhân trình duyệt của Electron, Tauri không đọc được |
| Nhiều tệp JSON nhỏ | Loại | Không có giao dịch qua nhiều tệp; phải tự viết lại những gì SQLite đã có |

Chưa đo tốc độ redb, fjall và LMDB. Chúng bị loại vì không đọc được từ cả hai phía, và một giao dịch SQLite đã chỉ mất 0,6 ms.

Hai điều cần biết về SQLite:

- Bản trước 3.51.3 có lỗi hiếm có thể làm hỏng tệp khi nhiều kết nối cùng ghi ở chế độ WAL. Cả hai bản nói trên đều mới hơn. App nên từ chối chạy với bản cũ hơn.
- `node:sqlite` trong Node 24 được ghi là "Release candidate" (1.2). Chỉ một tệp được phép gọi trực tiếp tới nó, để thay được khi cần.

## Thiết kế cơ sở dữ liệu

Một tệp `studio.db` trong thư mục dữ liệu hiện có. Schema dưới đây đã chạy thử trong RAM với 41 bản sao lưu thật: 443 lượt tài liệu nhập vào phần lịch sử rồi xuất ra giống hệt bản gốc. Bản mới nhất cũng nhập được vào phần đang soạn, nội dung khớp ở cả 11 tài liệu.

```sql
-- Hai dòng đầu phải đứng trước mọi lệnh khác: tệp đã có trang đầu tiên thì
-- SQLite bỏ qua chúng mà không báo lỗi.
PRAGMA page_size      = 8192;
PRAGMA auto_vacuum    = INCREMENTAL;
PRAGMA journal_mode   = WAL;
PRAGMA application_id = 0x564C5331;      -- "VLS1"

-- Đang soạn ------------------------------------------------------------
CREATE TABLE folder (
  id                 TEXT PRIMARY KEY,
  name               TEXT NOT NULL,
  kind               TEXT NOT NULL DEFAULT 'documents' CHECK (kind IN ('documents', 'cv')),
  position           INTEGER NOT NULL,
  active_document_id TEXT REFERENCES document(id) ON DELETE SET NULL DEFERRABLE INITIALLY DEFERRED,
  spelling_words     TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(spelling_words)),
  symbol_meanings    TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(symbol_meanings))
) STRICT, WITHOUT ROWID;

CREATE TABLE document (
  id                TEXT PRIMARY KEY,
  folder_id         TEXT NOT NULL REFERENCES folder(id) ON DELETE CASCADE,
  position          INTEGER NOT NULL,
  title             TEXT NOT NULL,
  revision          INTEGER NOT NULL DEFAULT 0,
  updated_at        INTEGER NOT NULL,
  cv_master_id      TEXT REFERENCES document(id) ON DELETE SET NULL DEFERRABLE INITIALLY DEFERRED,
  template_id       TEXT NOT NULL DEFAULT '',
  uses_source       INTEGER NOT NULL DEFAULT 0 CHECK (uses_source IN (0, 1)),
  has_source_backup INTEGER NOT NULL DEFAULT 0 CHECK (has_source_backup IN (0, 1)),
  source_trusted    INTEGER NOT NULL DEFAULT 1 CHECK (source_trusted IN (0, 1)),
  in_compilation    INTEGER NOT NULL DEFAULT 1 CHECK (in_compilation IN (0, 1)),
  page_break_before INTEGER NOT NULL DEFAULT 0 CHECK (page_break_before IN (0, 1)),
  is_placeholder    INTEGER NOT NULL DEFAULT 0 CHECK (is_placeholder IN (0, 1))
) STRICT, WITHOUT ROWID;
CREATE INDEX document_by_folder ON document(folder_id, position);
CREATE INDEX document_by_master ON document(cv_master_id) WHERE cv_master_id IS NOT NULL;

CREATE TABLE part (                      -- nội dung, mỗi phần chỉ ghi khi chính nó đổi
  id          INTEGER PRIMARY KEY,
  document_id TEXT NOT NULL REFERENCES document(id) ON DELETE CASCADE,
  kind        TEXT NOT NULL CHECK (kind IN ('body', 'source', 'settings', 'notes')),
  revision    INTEGER NOT NULL,          -- phần 'body': đã gộp các bản vá tới số này
  content     BLOB NOT NULL,             -- UTF-8 nén zstd
  UNIQUE (document_id, kind)
) STRICT;

CREATE TABLE edit (                      -- bản vá khối sau lần gộp gần nhất
  document_id TEXT NOT NULL REFERENCES document(id) ON DELETE CASCADE,
  revision    INTEGER NOT NULL,
  patch       TEXT NOT NULL,             -- {"from":3,"remove":1,"insert":[…]}
  PRIMARY KEY (document_id, revision)
) STRICT, WITHOUT ROWID;

-- Ảnh và tệp kèm theo ---------------------------------------------------
CREATE TABLE blob (
  id         INTEGER PRIMARY KEY,
  hash       BLOB NOT NULL UNIQUE CHECK (length(hash) = 32),  -- SHA-256
  media_type TEXT NOT NULL,
  width      INTEGER,
  height     INTEGER,
  created_at INTEGER NOT NULL,
  bytes      BLOB NOT NULL               -- để cuối: đọc các cột trên không chạm tới ảnh
) STRICT;

CREATE TABLE file (
  document_id TEXT NOT NULL REFERENCES document(id) ON DELETE CASCADE,
  position    INTEGER NOT NULL,
  filename    TEXT NOT NULL COLLATE NOCASE,
  blob_hash   BLOB NOT NULL REFERENCES blob(hash),
  PRIMARY KEY (document_id, filename)
) STRICT, WITHOUT ROWID;

-- Lịch sử ---------------------------------------------------------------
CREATE TABLE version (                   -- một trạng thái trọn vẹn của một tài liệu
  id           INTEGER PRIMARY KEY,
  document_id  TEXT NOT NULL,            -- cố ý không khóa ngoại: xóa tài liệu vẫn khôi phục được
  content_hash BLOB NOT NULL CHECK (length(content_hash) = 32),
  updated_at   INTEGER NOT NULL,
  title        TEXT NOT NULL,
  content      BLOB NOT NULL,            -- JSON nén zstd, ảnh chỉ còn mã băm
  UNIQUE (document_id, content_hash)
) STRICT;

CREATE TABLE snapshot (                  -- thay cho một tệp trong backups/
  id         TEXT PRIMARY KEY,           -- giữ mã cũ nên ghim và nhãn cũ vẫn đúng
  created_at INTEGER NOT NULL,
  reason     TEXT NOT NULL CHECK (reason IN ('auto', 'manual', 'before_restore', 'before_update', 'imported')),
  pinned     INTEGER NOT NULL DEFAULT 0 CHECK (pinned IN (0, 1)),
  label      TEXT NOT NULL DEFAULT '',
  workspace  TEXT NOT NULL CHECK (json_valid(workspace))  -- cây thư mục và mẫu, không có nội dung
) STRICT, WITHOUT ROWID;
CREATE INDEX snapshot_by_time ON snapshot(created_at DESC);

CREATE TABLE snapshot_document (
  snapshot_id TEXT NOT NULL REFERENCES snapshot(id) ON DELETE CASCADE,
  document_id TEXT NOT NULL,
  version_id  INTEGER NOT NULL REFERENCES version(id),
  PRIMARY KEY (snapshot_id, document_id)
) STRICT, WITHOUT ROWID;
CREATE INDEX snapshot_document_history ON snapshot_document(document_id, version_id);
CREATE INDEX snapshot_document_version ON snapshot_document(version_id);

-- Thiết lập -------------------------------------------------------------
CREATE TABLE setting (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL CHECK (json_valid(value))
) STRICT, WITHOUT ROWID;

CREATE TABLE personal_word (word TEXT PRIMARY KEY) STRICT, WITHOUT ROWID;

PRAGMA user_version = 1;
```

Mỗi kết nối còn đặt: `foreign_keys=ON`, `synchronous=FULL`, `busy_timeout=5000`; trên macOS thêm `fullfsync=ON` và `checkpoint_fullfsync=ON`.

### Vì sao như vậy

- **`part` tách theo loại.** Gõ trong bản thảo không phải ghi lại mã LaTeX riêng, vốn dài tới 112 KB ở tài liệu thật.
- **Nội dung tài liệu là một khối nén, không phải mỗi đoạn một hàng.** Không nơi nào cần truy vấn từng đoạn bằng SQL. Tách hàng sẽ cần khóa thứ tự và làm mỗi lần mở phải ghép lại.
- **`version` không có khóa ngoại tới `document`.** Hiện nay tài liệu đã xóa vẫn lấy lại được từ bản sao lưu; khả năng đó phải còn.
- **Ảnh nằm trong CSDL, không phải tệp rời.** Với ảnh 350 KB, thêm vào mất 3,1 ms so với 4,4 ms, đọc mất 0,5 ms so với 0,8 ms. Ảnh và chữ cùng thành công hoặc cùng thất bại trong một giao dịch. Tài liệu SQLite ghi rằng trên 100 KB thì tệp rời đọc nhanh hơn, nhưng phép đo đó làm trên Linux năm 2011 và không đúng với máy này.
- **`synchronous=FULL`, không phải `NORMAL`.** `NORMAL` nhanh hơn 0,5 ms nhưng có thể mất vài lần lưu cuối khi mất điện. Đổi lại không đáng.
- **`fullfsync` trên macOS.** Node đang dùng `F_FULLFSYNC` khi đồng bộ tệp, còn SQLite mặc định thì không. Bỏ dòng này là âm thầm giảm độ an toàn so với hiện nay. Chi phí trên máy Mac chưa đo.
- **Không dùng tìm kiếm toàn văn (FTS5).** Quét thẳng 20.000 đoạn chỉ mất 4,7 ms; dữ liệu thật mới có khoảng 1.000 khối. FTS5 mất 1,1 ms nhưng phải nuôi thêm một chỉ mục. Nếu sau này cần: bộ tách từ `unicode61` **không** coi `đ` là `d`, phải tự bỏ dấu trước khi ghi.

### Dọn dữ liệu thừa

- Ảnh không còn nơi nào nhắc tới được xóa **lúc mở app, trước khi trang nhận dữ liệu**, và chỉ khi đã hơn 24 giờ. Làm lúc khác có thể xóa ảnh mà Ctrl+Z còn cần.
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
5. Đủ 200 bản vá hoặc 256 KB, hoặc khi chuyển tài liệu và đóng app, kho gộp chúng vào `part` rồi xóa. Gộp tài liệu 300 khối mất khoảng 3 ms.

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
Lớp vỏ: Electron hôm nay, Tauri sau này; chỉ kiểm quyền và chuyển lệnh
   ├── luồng kho   một kết nối ghi duy nhất, mọi lần ghi xếp hàng tại đây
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
| Một thư mục `migrations/*.sql` dùng chung cho JavaScript và Rust | Hai bản không thể hiểu khác nhau về schema |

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

- mỗi ngày một bản sao đầy đủ bằng `VACUUM INTO` vào `backups/`, giữ 7 bản (86 ms cho 11 MB);
- `quick_check` lúc mở app (11 ms cho 11 MB), và kiểm bản sao ngay sau khi tạo;
- bản sao chỉ được coi là có khi đã đồng bộ xuống đĩa và đổi tên xong, như cách làm hiện nay.

**Thư mục mạng và thư mục đồng bộ đám mây.** `user-data-location.json` cho phép đặt dữ liệu ở bất kỳ đâu. WAL không chạy đúng trên ổ mạng, nên khi phát hiện ổ mạng phải dùng `journal_mode=TRUNCATE`. Với thư mục OneDrive hoặc iCloud thì cảnh báo. Cả hai trường hợp chưa thử.

## Chuyển dữ liệu cũ và quay lui

1. Mở `workspace-v1.json`, áp nhật ký khôi phục nếu mới hơn, qua đúng bộ kiểm tra hiện có.
2. Ghi vào `studio.db.new`, xuất ngược ra và so với bản gốc. Lệch bất kỳ trường nào thì dừng, app tiếp tục dùng JSON và báo lỗi.
3. Khớp thì đổi tên thành `studio.db`. **Không xóa tệp cũ nào.**
4. Nhập các bản sao lưu cũ ở nền, giữ mã, ghim và nhãn. 41 bản thật mất khoảng 6 giây.
5. Chuyển `localStorage` và `spellcheck-v1.json` vào `setting` và `personal_word`. Việc này cũng gỡ một điều kiện của giai đoạn 2 trong kế hoạch Rust.

Bản sao lưu cũ có thể chứa thêm một bản chép tài liệu đang mở ở gốc tệp (15 trong 41 bản, 39 MB). Cả 15 bản đều giống hệt tài liệu tương ứng nên bỏ được; nếu gặp bản khác thì phải giữ thành một phiên bản riêng.

**Quay lui.** Trong hai bản phát hành đầu, app ghi thêm `workspace-v1.json` kiểu cũ mỗi lần đóng. Bản app cũ mở lên thấy đúng trạng thái lần đóng cuối. App mới nhớ dấu của tệp nó đã ghi; dấu khác nghĩa là bản cũ đã sửa, khi đó tạo bản chụp rồi nhập phần mới hơn.

Sau hai bản phát hành mới hỏi người dùng có xóa bản sao lưu kiểu cũ không. Trên máy này việc đó trả lại khoảng 450 MB.

## Lộ trình

Mỗi bước dùng được riêng, quay lại được, và phải đạt trên cả Windows và macOS.

| Bước | Việc | Trạng thái | Đạt khi | Ứng với kế hoạch Rust |
|---|---|---|---|---|
| D1 | Schema, bộ nhập và xuất ngược, thử với dữ liệu hỏng. App chưa dùng tới | Chờ duyệt | Mọi mẫu cũ nhập rồi xuất giống hệt; 41 bản thật cũng vậy | Song song giai đoạn 0–1 |
| D2 | Ảnh gọi bằng mã băm; lưu từng tài liệu vào CSDL; ghi JSON kiểu cũ khi đóng | Chờ duyệt | Lưu với 15 MB dưới 10 ms; tắt đột ngột 200 lần không mất lần lưu đã báo xong; dán ra Word, `.vls`, xuất Word vẫn có ảnh | Trước giai đoạn 2 |
| D3 | Lịch sử theo phiên bản, nhập bản sao lưu cũ, nhãn và ghim | Chờ duyệt | Khôi phục được tài liệu đã xóa; mở lịch sử 41 bản dưới 200 ms | Trước giai đoạn 2 |
| D4 | Bản vá khối, bỏ `recovery-journal/` | Chờ duyệt | Gõ ngẫu nhiên 100.000 lần sửa, gộp lại giống hệt tài liệu trong trang | Trước giai đoạn 3 |
| D5 | `crates/store` mở cùng tệp | Chờ duyệt | JavaScript ghi, Rust đọc và ngược lại đều đúng, cả khi còn WAL chưa gộp | Giai đoạn 2 |
| D6 | Biên dịch nhận mã băm, bỏ HTTP | Chờ duyệt | Yêu cầu trúng bộ nhớ đệm có 20 MB tệp dưới 10 ms, so với 807 ms | Giai đoạn 3 |
| D7 | Sinh LaTeX theo khối, giữ kết quả của khối không đổi | Chờ duyệt | Giống từng ký tự với bản hiện nay trên mọi mẫu; dưới 10 ms với 3.000 khối | Giai đoạn 5 |

**D2 mang lại phần lớn lợi ích.** Sau D2 một lần lưu tài liệu 300 khối đã còn khoảng 3 ms. D4 chỉ đáng làm khi có tài liệu dài: ở 3.000 khối trang mất 8 ms để xuất cả tài liệu, ở 10.000 khối là 31 ms.

Nếu dừng sau D3, app Electron vẫn hưởng trọn phần lưu, mở và lịch sử, dù có chuyển sang Tauri hay không.

### Cần sửa trong kế hoạch Rust

Chưa sửa tệp trên nhánh `nghiên-cứu-rust`; đề nghị cập nhật khi bản này được duyệt:

| Chỗ | Nội dung mới |
|---|---|
| "Phần Go cộng HTTP chỉ khoảng 0,2%" | Đúng với tài liệu toàn chữ. Có 4 MB tệp kèm theo thì mất 143 ms, 20 MB thì 807 ms |
| "Nên làm trong Electron: `MessagePort` nối trang với `utilityProcess`" | Không cần. Khi mỗi lần gửi còn vài trăm byte, đi qua tiến trình chính mất 1,2 ms, đi thẳng mất 1,3 ms, và đường qua tiến trình chính giữ được bước kiểm quyền |
| `store::workspace`, `store::journal` | Chỉ còn bộ nhập dữ liệu cũ; phần còn lại là `studio.db` |
| Giai đoạn 2, "đọc và ghi đúng hồ sơ do bản Electron tạo" | Hai bản dùng chung một tệp CSDL và chung các tệp di trú |
| "Tauri đổi dữ liệu thành JSON ngay trên luồng gõ" | Hết là rủi ro: bản vá khoảng 450 byte |
| P6 trong kế hoạch kiểm thử | Đầu vào biên dịch nên nhận mã băm ngay từ đầu. Nhánh đang viết `crates/compile` (chưa commit lúc lập bản này), nên báo sớm cho phiên đó |

## Rủi ro

| Rủi ro | Cách giảm |
|---|---|
| Sót một trong 21 tệp có xử lý khối ảnh, gây mất ảnh khi xuất | Kiểm tra tĩnh cấm `data:image` ngoài lớp chuyển đổi; thử từng đường xuất với ảnh thật |
| `node:sqlite` đổi giao diện ở bản Electron sau | Gói trong một tệp; D5 thay bằng Rust |
| Lỗi trong bộ nhập dữ liệu | So ngược trước khi dùng; không xóa tệp cũ |
| `page_size` và `auto_vacuum` bị bỏ qua khi đặt sai thứ tự | Đã gặp khi thử schema này; test đọc lại hai giá trị sau khi tạo |
| macOS chậm hơn vì `F_FULLFSYNC` | Đo trên máy Mac thật ở D1, trước khi chọn nhịp lưu |

## Không làm

- **Lưu từng phím.** Nhịp 0,3 giây đủ ngắn; ghi dày hơn chỉ hao đĩa.
- **Tách trích dẫn BibTeX thành bảng.** Chuỗi BibTeX người dùng nhập là bản gốc; tách ra rồi ghép lại có thể làm đổi nó.
- **Thùng rác, đồng bộ, mã hóa tệp.** Là tính năng mới, không thuộc đợt này.
- **ORM.** Khoảng 30 câu SQL viết tay dễ kiểm hơn, và dùng chung được giữa hai ngôn ngữ.

## Cần quyết định

1. Làm D1–D3 trong Electron trước, hay chờ bản Rust. Khuyến nghị: làm trước.
2. Có ghi `workspace-v1.json` kiểu cũ lúc đóng app trong hai bản phát hành không. Khuyến nghị: có. Đổi lại, mỗi lần đóng app chậm thêm khoảng 0,3 giây.

## Nguồn

Phiên bản tra ngày 25/12/2026 trên crates.io: rusqlite 0.44.0, redb 5.0.1, heed 0.23.1, fjall 3.1.13, turso 0.8.4.

- SQLite: [WAL và lỗi WAL-reset](https://www.sqlite.org/wal.html), [các PRAGMA](https://www.sqlite.org/pragma.html), [ảnh trong hay ngoài CSDL](https://www.sqlite.org/intern-v-extern-blob.html), [VACUUM INTO](https://www.sqlite.org/lang_vacuum.html), [khi nào nên dùng SQLite](https://www.sqlite.org/whentouse.html), [FTS5](https://www.sqlite.org/fts5.html)
- [`node:sqlite` trong Node 24](https://nodejs.org/docs/latest-v24.x/api/sqlite.html), [rusqlite](https://docs.rs/crate/rusqlite/latest), [libuv dùng `F_FULLFSYNC`](https://github.com/libuv/libuv/blob/v1.x/src/unix/fs.c)
