# Đánh giá hệ thống 0.11.0 ngày 29/12/2026

Windows, Node 24.15.0, Rust 1.101.0. Mốc kiểm tra là main `a2f0d0c`. Ưu tiên tiếp theo là kiểm tra độ tin cậy của tự lưu rồi đo chi phí mỗi lần sửa tài liệu dài. Chưa có cơ sở đổi engine dữ liệu hay chuyển toàn bộ editor sang Rust.

## Mức đồng bộ

- HEAD trùng `git ls-remote origin refs/heads/main`. Với `git rev-list --left-right --count HEAD...<nhánh>`, bốn nhánh cục bộ nghiên-cứu-rust, xây-dựng-database-rust, xây-dựng-database và xây-dựng-tauri lần lượt cho 71/0, 46/0, 21/0 và 4/0. Mọi commit của các nhánh này đã vào main. Kết luận này chỉ áp dụng cho lịch sử Git.
- Tauri gọi Rust qua [bridge.js](../../rust/app/src/bridge.js) và [calls.rs](../../rust/app/src/calls.rs). Electron dự phòng chạy hai chương trình Rust. Go còn làm đối chứng. TeX và Pandoc vẫn là chương trình ngoài. So cấu trúc khai báo tìm thấy đủ 59 tên cấp đầu của preload Electron trong Tauri, chưa so toàn bộ hành vi, tùy chọn và sự kiện.
- Windows đạt 295 kiểm thử Rust, gồm 19 của app. Trong `rust/`, chạy `node compare/compare.mjs --seed=2912 --cases=20000` sau khi dựng release bins và examples. Không thấy khác biệt Go/Rust trong 81.506 trường hợp thuộc 27 nhóm và 140 yêu cầu HTTP.
- [Quality trên main](https://github.com/dpm14092006-UIT/latex/actions/runs/52554504854), [Rust](https://github.com/dpm14092006-UIT/latex/actions/runs/52544423480) và [bộ cài](https://github.com/dpm14092006-UIT/latex/actions/runs/52544423503) trên commit mã trước đó đều đạt. [Release](https://github.com/dpm14092006-UIT/latex/actions/runs/52554505615) vẫn đang chạy lúc đối chiếu. Các lượt này chưa gồm thay đổi cục bộ. Hai job phát hành nay chạy `npm run test:rust -- --workspace` để bao gồm app mà default-members bỏ qua. Giữ lệnh mặc định cho môi trường thiếu thư viện cửa sổ.
- [Nhật ký chuyển đổi](RUST-MIGRATION-PLAN.md) ghi nhận cập nhật macOS từ 0.9.9 đạt 3/4, Telex 30/31 khi có lần khởi động nguội. Cần truy nguyên lượt treo, thử phím đầu không gõ mồi, Apple Silicon, IME thật, đăng xuất và hỗ trợ tiếp cận. Khác biệt đã biết gồm nhập lại khóa Gemini và PDF về trang 1 khi cập nhật.

## Kho và độ bền

Thử trên bản sao riêng của workspace-v1.json 21.249.976 byte. Hồ sơ đã kiểm chưa thấy studio.db. Chỉ bản sao trải qua chuyển đổi. Mở lần đầu 456,6 ms, phản hồi 941.472 byte, 7 thư mục, 12 tài liệu, 17 blob. SQLite integrity_check trả ok, foreign_key_check không có dòng. Bỏ JSON tạm, mở lại DB rồi xuất JSON khớp deepStrictEqual. Chưa xác minh các tệp sao lưu khác trong hồ sơ hay sự cố mất điện thật.

- 50/50 bài `tests/electron/storage/*.test.cjs` đạt với VIETLATEX_REQUIRE_STORE=1 và VIETLATEX_KILL_ROUNDS=200. Kết quả này kiểm tra tiến trình kho của Electron. Tauri gọi kho trực tiếp.
- Trong `tests/benchmarks/`, `storage-soak.mjs --saves=1000` giữ đúng nội dung. Năm nhóm 200 lượt có trung vị 1,17–7,12 ms, p99 6,45–36,49 ms. Cuối phép đo DB 960 KiB, WAL 2.078 KiB. Không thể suy ra rò rỉ từ một mốc. Giữ WAL và synchronous FULL. Đo thời gian checkpoint cùng p99 ghi, kích thước WAL và thời gian giữ giao dịch đọc trước khi điều chỉnh theo [hướng dẫn SQLite](https://sqlite.org/wal.html).
- `history-bench.mjs` mở 41/41 bản trong 74 ms, dưới mục tiêu 200 ms. Hỏi kho 11,8 ms, liệt kê 0,8 ms, xử lý bản đọc 61,4 ms gồm dựng phiên bản. Chi phí sao chép riêng 101,5 ms. Nên đo riêng giải mã, lập chỉ mục và sao chép.
- D5 đã gọi trực tiếp. D6 cần đo lại cache hit 20 MB qua Tauri với mục tiêu dưới 10 ms. Số 1 ms trước đây đo trên Go. Từ điển cá nhân vẫn dùng JSON trong `rust/app/src/spelling.rs` và Electron. Cần xác định nguồn dữ liệu chuẩn trước khi dựa vào bảng personal_word.

## Hiệu năng soạn thảo

Dựng bằng `node scripts/build-desktop.mjs` và trong rust chạy `cargo build --release --locked -p vietlatex-app`. Từ gốc chạy `node tests/benchmarks/tauri-electron-bench.mjs --scenario=vietnamese-text --size=400 --rounds=3`. Trung vị ba lượt mỗi vỏ, đổi thứ tự từng vòng. P95 tính riêng mỗi lượt rồi lấy trung vị. Playwright nhập chuỗi có dấu. Thời gian vẽ ước lượng qua tác vụ sau requestAnimationFrame, chưa đo màn hình hay IME.

| Chỉ số | Tauri | Electron |
|---|---:|---:|
| Hiện nội dung đầu tiên, ms | 1.077,2 | 1.395,5 |
| Trung vị từ beforeinput đến DOM, ms | 4,2 | 4,6 |
| Trung vị đến khung hình, ms | 9,4 | 10,4 |
| P95 đến khung hình, ms | 22,6 | 23,2 |
| Bộ nhớ riêng khi nghỉ, MiB | 305 | 305 |
| Working set cộng các tiến trình, MiB | 525 | 509 |

`npm run bench:typing -- --scenario large-text --sizes 10000` trên Electron ẩn, PDF thủ công, một lượt chạy cùng lúc với kiểm tra Rust. Hiện đủ đoạn sau 23,39 giây. P95 đến DOM 249,2 ms cho 43 ký tự và 514,4 ms cho 10 Enter. Working set renderer từ 1.132 lên 2.534 MiB, tự lưu đủ 10.010 đoạn. Đo trước khi sửa trung vị mẫu chẵn, p95 giữ nguyên. Không so trực tiếp hai phép đo khác đầu vào và điểm kết thúc.

## Thứ tự xử lý đề xuất

1. **Lưu khi gõ liên tục.** Đọc `src/main.jsx` và `useWorkspacePersistence.js` cho thấy hẹn chụp sau 120 ms có thể bị dời liên tục. Nếu bắt đầu từ trạng thái sạch, bộ kiểm tra mỗi 1,5 giây có thể chưa thấy cờ thay đổi. Thử gõ mỗi 50 ms trong 5 giây, giữ một lần ghi cũ chưa hoàn tất, kiểm phiên bản đã lưu trước lúc ngừng gõ và sau khi mở lại. Chưa xác nhận mất dữ liệu. Đóng bình thường đọc trực tiếp editor.
2. **PDF sau lần sửa đầu.** Đồng hồ giả trong PdfCompileScheduler cho thấy sửa duy nhất ở 1.000 hoặc 3.000 ms sau mở không đặt hẹn giờ idle, ở 3.001 ms đặt hẹn lúc 23.001 ms. Kiểm tra trên app và tách thay đổi do người dùng khỏi chuẩn hóa khi mở. Đảm bảo mở tài liệu nguyên trạng không tự biên dịch.
3. **PERF-03/05/09.** Đo 3.000 rồi 10.000 đoạn trên Tauri. Ghi riêng transaction, phân trang, sinh LaTeX, tự lưu, khung hình và RAM sau khi nghỉ. Node với đoạn văn “Method and data. ” lặp 20 lần kèm số thứ tự, thay khối (i × 97) mod n mỗi lượt, 5 lượt làm nóng và 30 lượt đo cho trung vị/p95 sinh LaTeX 8,49/21,94 ms ở 3.000 đoạn và 29,34/61,24 ms ở 10.000 đoạn. Kết quả cuối khớp toLatex. Đây là mẫu tổng hợp trên máy dùng chung. Chỉ tối ưu bước chiếm nhiều thời gian sau khi đo, kiểm lại đầu ra và bộ nhớ.
4. **D6 và PDF lớn.** Với chuỗi ảnh giả 1/8/24 MiB, phần đồng bộ của compileInputKey trước khi trả Promise mất khoảng 6/38/109 ms khi lưu hoặc khôi phục cache. Đo tỷ lệ dữ liệu nội tuyến thực tế trước khi thay đổi. Bridge đã dùng [IPC nhị phân Tauri](https://v2.tauri.app/develop/calling-rust/), nhưng latex:compile còn stringify dữ liệu đầu vào. Ưu tiên tái sử dụng mã băm tệp bất biến và kiểm tra vô hiệu hóa cache khi đổi nội dung.
5. **Đường lui Electron.** Trong `electron/storage/database-client.cjs`, mock phản hồi open nhưng im lặng khi close vẫn treo sau 5,5 giây vì timeout bắt đầu sau await. Cần thử cả xuất JSON chậm hợp lệ và kho treo, bảo vệ lần ghi đang chạy. Tauri không dùng tiến trình này.

## Phạm vi xác minh cục bộ

Kiểm tra ngân sách kiến trúc và dựng desktop đạt. Unit 640 đạt, 3 bỏ qua trên Windows (hai bài SIGTERM và một bài symlink). Kiểm thử hiệu năng 14/14 và ESLint trên tệp JS đã sửa đạt. Tích hợp nâng cấp và đọc lại LaTeX 33/33 đạt, có XeLaTeX và Pandoc thật. Các bộ kiểm tra có phần trùng nhau. Chưa chạy lại toàn bộ giao diện, cài đặt và cập nhật hệ điều hành trong đợt này. PERF-09, REL-05 và REL-06 vẫn mở.
