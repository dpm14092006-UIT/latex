# So sánh hiệu năng Electron 0.8.0 trước và sau tối ưu

Đo trên cùng máy Windows 16 CPU logic bằng `node tests/benchmarks/typing-desktop-bench.mjs`. Bản trước là bản desktop đã dựng ngày 12/12/2026, bản sau dựng ngày 13/12/2026. Mỗi ô ghi giá trị trước → sau.

| Số đoạn | Mở đến khi có đủ đoạn (ms) | RAM khi gõ (MiB) | CPU khi gõ (%) | Gõ trung vị (ms) | Gõ P95 (ms) | Enter trung vị (ms) | Enter P95 (ms) |
|---:|---:|---:|---:|---:|---:|---:|---:|
| 10 | 1798 → 4477 | 501,52 → 484,38 | 1,01 → 0,98 | 2,9 → 2,8 | 4,6 → 7,8 | 5,6 → 4 | 12,4 → 11,6 |
| 400 | 2446 → 1695 | 597,75 → 531,8 | 2,54 → 1,9 | 16,2 → 7,7 | 19,2 → 17,8 | 17,6 → 7,9 | 32 → 20,2 |
| 1000 | 3399 → 2509 | 763,31 → 592,24 | 3,88 → 2,08 | 33,9 → 10,5 | 89,5 → 14,5 | 49,2 → 10,2 | 87,4 → 18 |
| 3000 | 7123 → 3695 | 1279,7 → 819,4 | 6,12 → 3,64 | 111,1 → 28,7 | 134,4 → 36,9 | 112,7 → 33,5 | 124,8 → 46,3 |

Mỗi cỡ chạy một lần mỗi bản với hồ sơ tạm, cửa sổ ẩn, PDF thủ công. Mỗi đoạn lặp cùng công thức nội dòng x²+y²=z². Kịch bản gõ 43 ký tự ASCII và 10 lần Enter ở đầu tài liệu, kiểm tra nội dung, số đoạn, tự lưu và lỗi trang. Độ trễ tính từ keydown đến thay đổi DOM, chưa tính thời gian vẽ hoặc bộ gõ tiếng Việt. P95 là ngưỡng mà 95% số lần đo không vượt quá. RAM cộng working set các tiến trình Electron nên có thể tính trùng trang nhớ dùng chung. CPU và RAM không gồm Go và TeX.

Ở 3000 đoạn, RAM khi gõ giảm 460,3 MiB, riêng renderer giảm từ 896,99 xuống 450,22 MiB. CPU khi nghỉ tăng từ 0,26% lên 0,44%. Ở 10 đoạn, thời gian khởi động và P95 gõ tăng. Chưa đủ lần đo để xác định nguyên nhân.

Kết quả thuận lợi cho cơ chế dùng lại kích thước công thức. Từ 250 khối, các công thức nội dòng lặp ít nhất 13 lần có thể dùng khung giữ chỗ ngoài vùng nhìn. Công thức duy nhất, công thức khối và chế độ hỗ trợ trình đọc màn hình desktop vẫn dựng đầy đủ. Không ngoại suy mức giảm này cho tài liệu có nhiều ảnh, bảng, công thức khác nhau hoặc biên dịch PDF tự động.

Kiểm tra cuộn bằng `node tests/ui/inline-math-viewport-ui.mjs` trên 500 công thức giữ chiều cao 25.522 px qua đầu, cuối, giữa, đầu. Kiểm tra phân trang và thanh định dạng bằng `node tests/ui/editor-pane-ui.mjs`. Dữ liệu đo cục bộ ở `artifacts/perf-before.json` và `artifacts/perf-after.json`.

## So sánh nhiều lượt với 0.7.3 (15/12/2026)

Chạy xen kẽ 0.7.3 (commit 0becb86) và 0.8.0 trên cùng máy, cùng kịch bản công thức lặp. 0.8.0 có 5 lượt, 0.7.3 có 4 lượt vì một lượt hỏng khi dọn hồ sơ tạm. Giá trị là trung vị giữa các lượt, 0.7.3 → 0.8.0 (4 lượt lấy giá trị giữa cao hơn).

| Số đoạn | Mở (ms) | RAM khi gõ (MiB) | Gõ trung vị (ms) | Gõ P95 (ms) | Enter P95 (ms) |
|---:|---:|---:|---:|---:|---:|
| 10 | 1028 → 1144 | 489 → 485 | 3,4 → 3,1 | 5,7 → 5,7 | 10,6 → 10,4 |
| 400 | 1942 → 1760 | 581 → 569 | 17,7 → 6,4 | 30,8 → 10,5 | 31,6 → 16,2 |
| 3000 | 6063 → 5423 | 1310 → 1130 | 88,5 → 34,1 | 146,2 → 43,8 | 158,5 → 61,2 |

Thời gian mở dao động nhiều (3.000 đoạn bản 0.8.0: 5,3–8,1 giây), nên chỉ mức giảm độ trễ gõ là rõ ràng.

Mỗi kịch bản sau chỉ chạy một lượt, dùng để tìm lỗi chứ chưa đủ kết luận:

| Kịch bản | Mở (ms) | Gõ trung vị / P95 (ms) | Enter P95 (ms) |
|---|---:|---:|---:|
| 1.000 công thức khác nhau | 4365 → 5477 | 56,8 / 70,7 → 47,2 / 62,6 | 70,3 → 85,9 |
| Văn bản lớn, 3.000 đoạn | 4203 → 4261 | 35,4 / 49,9 → 31,4 / 39,8 | 79,1 → 79,2 |
| Tiếng Việt, 3.000 đoạn (chỉ 0.8.0) | 3229 | 23,1 / 31,6 | 29,9 |
| Bảng 1.000 hàng × 6 cột (chỉ 0.8.0) | 2391 | 95,1 / 138,1 | 102,4 |

Gõ trong bảng 1.000 hàng vẫn chậm thấy được. Nên chia bảng quá dài.

## Độ mượt khi bôi đen, gõ và cuộn

Đo ngày 19/12/2026 bằng Electron, bản build, hồ sơ tạm: 250 khối có công thức, nền tối, chia đôi với PDF, AMD Radeon 780M, tỉ lệ màn hình 150%. Số khung hình bị rớt lấy từ trace của Chromium. Bốn cặp chạy xen kẽ trên cùng bản build; cột “tắt” tắt `content-visibility` bằng CSS.

| Thao tác | Tắt (4 lượt) | Bật (4 lượt) |
|---|---|---|
| Kéo bôi đen | 54, 8, 43, 11 | 5, 3, 0, 0 |
| Gõ 40 ký tự | 37, 11, 27, 9 | 8, 12, 3, 4 |
| Cuộn chậm | 1, 0, 2, 0 | 1, 1, 0, 0 |
| Cuộn nhanh | 6, 5, 15, 1 | 21, 12, 3, 3 |
| Cuộn ngay sau khi gõ | 16, 5, 19, 1 | 12, 18, 0, 1 |

- Nguyên nhân: mỗi lần di chuột, đổi vùng chọn hoặc gõ phím, Chromium đi qua toàn bộ tài liệu, kể cả phần không nhìn thấy.
- `PageMeasure.js` cho Chromium bỏ qua đoạn ngoài màn hình và chỉ đo lại cả bài khi đoạn ngoài màn hình hoặc chiều rộng thay đổi. Gõ không làm đổi chiều cao đoạn thì không đo lại trang.
- Cuộn không cải thiện. Đã thử và loại: đổ bóng, chuyển màu, nền tối và việc thanh công cụ quét vùng chọn (1–2 ms ở 250 khối).
- Giới hạn: chỉ áp dụng cho đoạn văn từ 40 khối trở lên, chưa áp dụng cho bảng và danh sách dài. Máy dao động nhiều giữa các lượt. Chưa đo trên macOS.
