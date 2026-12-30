# Kế hoạch tối ưu 0.11.0

Mốc ban đầu là main a2f0d0c cùng bộ đo đã hiệu chỉnh trong [đánh giá hệ thống](SYSTEM-REVIEW-0.11.0.md). Giữ nguyên giao diện, phím tắt, định dạng lưu và các chế độ PDF. Chỉ tiếp tục công việc đã triển khai. Không mở mục Chưa làm, không sửa hồ sơ thật.

## Phân công và điều kiện nghiệm thu

| Thứ tự | Phụ trách và phạm vi | Đo trước, triển khai và kiểm lại |
|---|---|---|
| 1 | Agent lưu, hook workspace và test của hook | Tái hiện 5 giây gõ cách 50 ms khi đã lưu, ghi chậm và trả lời cũ. Gắn thay đổi vào phiên bản ngay khi sửa. Đo số lần ghi và tuổi bản lưu, kiểm không ghi mỗi phím, bản cũ không báo lưu xong, lưu cuối đúng, đổi tab và đóng an toàn. |
| 2 | Agent PDF, scheduler, hook PDF và test | So lần sửa duy nhất ở 1.000, 3.000 và 3.001 ms. Truyền tín hiệu sửa thực, giữ mở nguyên trạng và chuẩn hóa không tạo yêu cầu. Kiểm idle sau 20 giây, gõ tiếp, manual, đổi tab, hủy và xuất. |
| 3 | Điều phối, PERF-09 và PERF-03/05 | Dựng bản desktop trước sửa. Dùng hồ sơ tạm, một lượt desktop tại một thời điểm. Đo Tauri với 3.000 rồi 10.000 đoạn, lấy thời gian mở, gõ, RAM và dấu vết CPU. Chọn bước chiếm thời gian lớn, so cùng fixture trước/sau. Giữ thay đổi khi kết quả tài liệu đúng và có lợi ích lặp lại. |
| 4 | Agent hiệu năng, D7 và sau đó D6 | Đo serializer ở 3.000/10.000 khối, tìm chi phí lặp, so toàn bộ kết quả với đường đầy đủ. Kiểm cache ảnh bằng dữ liệu thật sự đi qua bridge, bảo toàn khóa và nội dung. Tách phép đo Node khỏi Tauri. |
| 5 | Agent rảnh sau 1–2, kho và đường lui | Đo history 41 bản và chi phí sao chép, tái hiện close treo bằng mock, bảo vệ ghi đang chạy và xuất JSON chậm. Kiểm đường dẫn hồ sơ chỉ đọc và khả năng nâng cấp trên bản sao. |
| 6 | Điều phối, REL-05/06 | Đối chiếu CI và giới hạn bộ cài, ghi riêng phần cần máy thật. Chạy kiểm thử tập trung sau dọn, unit, lint, kiến trúc, build, tích hợp và smoke thích hợp. |

## Quy tắc đo và tích hợp

- Tách quyền sửa tệp. Điều phối tích hợp phần dùng chung trong main.jsx, quản lý build, hồ sơ và nhật ký. Chỉ điều phối chạy desktop. Các agent chạy kiểm thử logic độc lập, không dựng lại dist.
- Dùng cùng đầu vào, cấu hình và thao tác cho hai phía. Dùng đồng hồ giả cho lỗi thời điểm, đếm lần ghi/biên dịch. Với tốc độ, làm nóng nếu phù hợp, ghi số mẫu, trung vị, p95 và điều kiện nhiễu. Xác nhận lợi ích bằng nhiều lượt nếu khả thi. Không dùng một lượt làm bằng chứng tăng tốc ổn định.
- Sau từng phần, rà diff, dọn mã thử, chạy lại test và cập nhật nhật ký bên dưới. Loại tối ưu gây sai dữ liệu, thay đổi UI hoặc đánh đổi chưa chứng minh được. Giữ mục mở khi thiếu kiểm chứng.

## Nhật ký thực hiện

### 1. Tự lưu
Đã nối tín hiệu sửa ngay trong onUpdate. Đồng hồ giả với 100 lần sửa trong 5 giây, trước chỉ ghi lúc đóng ở 5.000 ms, sau ghi ở 1.500, 3.000, 4.500 và 5.000 ms. Phản hồi cũ không báo lưu xong, đóng thử bắt kịp một lần rồi từ chối nếu còn thay đổi. 83/83 test workspace đạt. Còn kiểm trên desktop.

### 2. PDF
Trước sửa chỉ mốc 3.001 ms đặt lịch. Sau sửa cả ba mốc đặt lịch idle cho lần sửa trực tiếp. Chuẩn hóa khi mở không tăng phiên bản PDF. 52/52 test PDF và snapshot đạt. 20 yêu cầu trùng vẫn gộp một lần biên dịch. Còn xác minh đường chạy UI.

### Bổ sung phạm vi rà soát tính năng
Đối chiếu điểm vào trên giao diện với xử lý và kiểm thử cho soạn thảo, công thức, AI, PDF, trao đổi tài liệu, học thuật, lưu và phục hồi. Phân biệt thiếu, trùng, khó tìm và dự phòng. Không tự xóa chức năng. Chỉ sửa lỗi tái hiện được trong mục đã triển khai.

### 4. Sinh LaTeX và đường tệp D6
Node 24, ba vòng xen kẽ, mỗi vòng làm nóng 5 lượt rồi đo 30 lần sửa. Trung vị/p95 tính bằng ms ở 3.000 khối 4,43/7,35 → 3,76/8,24 và 10.000 khối 14,12/25,40 → 7,26/12,30. P95 ở 3.000 tăng, cần đo lại. 210 đầu ra khớp bản trước, 57/57 test LaTeX đạt. Đã gộp cache chuẩn hóa khối, giảm quét ảnh và trích dẫn.
Rust HTTP, 2 tệp 10 MiB, 9 mẫu nóng xen kẽ mỗi dạng, 18 cache hit. Inline và mã băm có trung vị/p95 151,95/210,11 và 3,63/4,92 ms. Đây là so sánh đường có sẵn, chưa phải số Tauri.

### 5. Đóng kho dự phòng
Mock không trả close trước đây vẫn chưa nhận EOF sau 60 giây. Đã giới hạn xuất JSON sau khi ghi xong ở 60 giây, thêm 5 giây chờ thoát rồi dừng tiến trình nếu cần. Ghi chậm 90 giây rồi xuất 30 giây vẫn đạt. Không cắt lần ghi đang chạy. Xuất dự phòng quá 65 giây có thể bị ngắt, tệp đích thay nguyên tử. Storage 52/52 đạt với 200 lần dừng kho.

### Xác minh desktop và database ngày 30/12
Tauri release Windows với dist mới, hồ sơ tạm riêng. Sau khi gõ 100 ký tự cách 50 ms, ba lần đọc trong khi gõ thấy 36, 60 và 84 ký tự gồm 12 ký tự đầu. Đóng rồi mở lại đúng 112 ký tự. Hồ sơ mới khác sửa ở 317 ms, cache ban đầu rỗng, PDF 5.121 byte xuất hiện lúc 22,59 giây (kiểm mỗi giây). D6 qua desktopAPI.compileLatex, hai tệp TXT 10 MiB khác nhau, một lần làm nóng rồi chín lượt xen kẽ mỗi kiểu. Trung vị/p95 inline 1.528,4/1.637,8 ms, mã băm 6,2/8,5 ms. So từng byte PDF với lần làm nóng tương ứng. Đạt mục tiêu cache nóng trên fixture này. Chưa đo cache lạnh với ảnh thực.

### Rà tính năng và ACAD-07
[Nhập, xuất và học thuật](FEATURE-EXCHANGE.md). Tệp Excel có dữ liệu A và IW ngăn bởi 255 cột ẩn trước đây bị chặn vì đếm cả khoảng trống. Nay đếm hai cột hiện, vẫn chặn 257 cột hiện và 10.002 ô. Đã chạy 3/3 bài Excel trên Chromium. Không thay đổi menu hay giao diện.

### 3. Phân trang và đếm từ
Dấu vết CPU trước sửa ở 10.000 đoạn có 6.075/12.256 mẫu ngay trong forChild của ProseMirror. Tránh quét dấu cấp gốc khi tìm widget bên trong đoạn. Kiểm đối chứng DecorationSet gốc trên 100 đoạn trước/sau chèn chữ và sau bỏ dấu. Đo riêng 5 lần làm nóng, 20 lượt xen kẽ mỗi cấu hình, một widget mỗi 7 đoạn. Trung vị/p95 3.000 đoạn 4,88/7,11 → 0,15/0,22 ms, 10.000 đoạn 45,62/54,33 → 0,47/0,53 ms. Phần này dựa vào cấu trúc nội bộ của prosemirror-view, có đường lui khi kiểu trường thay đổi. Cần chạy lại kiểm thử khi nâng thư viện.

Sau đó 1.504/8.676 mẫu nằm ở đếm từ và biểu thức tìm từ. Dùng WeakMap theo khối bất biến, tính lại nhãn tiêu đề trống theo thứ tự. Không lưu dữ liệu editor đã đóng bằng tham chiếu mạnh. [Rà soát soạn thảo, AI và hồ sơ](FEATURE-EDITOR.md).

### Kết quả PERF-03/05/09 trên Tauri Windows

Đo trên cùng tệp release 0.11.0, dựng lại dist. Lệnh `node tests/benchmarks/tauri-electron-bench.mjs --tauri-only --scenario=large-text --size=10000 --rounds=1`. Thay 10000 bằng 3000 để đo tài liệu nhỏ hơn. Thêm `--profile` để lấy mẫu CPU riêng trong thư mục tạm. Tính thời gian đến DOM và ước lượng khung hình từ beforeinput, gõ chuỗi tiếng Việt bằng Playwright, trễ 40 ms mỗi phím. Một lượt cho mỗi hàng và cấu hình. Thời gian sẵn sàng chỉ đo tới khi có đủ đoạn trong DOM, không bao gồm toàn bộ thời gian ổn định bố cục.

| Đo trước → sau | Trung vị DOM ms | Trung vị khung hình ms | P95 khung hình ms | Riêng sau gõ MiB |
|---|---:|---:|---:|---:|
| 3.000, không ghi CPU | 34 → 22,2 | 52,5 → 41,5 | 117,4 → 89,4 | 909 → 923 |
| 10.000, không ghi CPU | 293,5 → 70,4 | 364,3 → 158,1 | 809,2 → 432,2 | 1.949 → 2.171 |
| 10.000, ghi CPU | 217,2 → 70,8 | 277,7 → 154,9 | 683,1 → 374,5 | 1.942 → 2.131 |

Ở 10.000 đoạn, tổng thời gian nhập chuỗi khi không ghi CPU giảm từ 21,59 xuống 12,62 giây. Đánh đổi là bộ nhớ ngay sau nhập tăng 222 MiB. Sau 5 giây, hai lượt mới lần lượt còn 1.128 và 2.047 MiB. Chưa có số trước sửa cùng thời điểm nghỉ. Giữ tối ưu do độ trễ giảm ở cả hai chế độ, không kết luận giảm RAM. Máy có tiến trình khác và áp lực bộ nhớ, các mốc là số đo chẩn đoán. PERF-05 và PERF-09 vẫn mở.

Đo riêng documentMetrics trên Node, 5 lượt làm nóng và 20 mẫu xen kẽ, so với mã a2f0d0c cùng dữ liệu, thay một đoạn và so đầu ra từng lượt. Trung vị/p95 ở 3.000 đoạn 37,36/50,38 → 0,46/1,10 ms. 10.000 đoạn 143,39/170,60 → 0,82/1,27 ms. Chỉ áp dụng cho snapshot tái sử dụng được khối cũ.

### Chi tiết D3
Tách thời gian giải mã và dựng phiên bản trong history-bench, kiểm 41 dấu phiên bản khác nhau. Hai lượt mở 91 và 56 ms, trong đó giải mã 26,5 và 13,3 ms, dựng phiên bản 48,7 và 30,4 ms. Thời gian sao chép riêng 286 và 119,3 ms. Cả hai lượt mở đạt mục tiêu 200 ms. Chưa thay đổi thuật toán lưu lịch sử.

### 6. Rà soát và kiểm thử cuối ngày 30/12/2026
Trong khi đo, main được cập nhật riêng lên 8329841 rồi 618e1c5 (0.11.1). Giữ nguyên các commit đó. Phép đo Tauri dùng cùng tệp release đã dựng ở 0.11.0 và frontend trước/sau, không đại diện cho bộ cài 0.11.1 đã phát hành. Trình chạy Rust mới vẫn chuyển tiếp --workspace. Chưa chạy lại cả bộ Rust hoặc CI trên bản sửa cục bộ.

- Kiểm tra kiến trúc, ESLint các JS đã thay đổi, build desktop frontend và git diff --check đạt. Unit 653 đạt, 0 lỗi, 3 bỏ qua theo hệ điều hành với VIETLATEX_REQUIRE_STORE=1 và VIETLATEX_KILL_ROUNDS=200. Hiệu năng 15/15, Excel 3/3, upgrade và latex-readback 33/33 trên backend đã dựng.
- Chromium page-skipping, page-title và source-view đạt. Source-view lần đầu có cảnh báo proxy nên đã chạy lại với backend cổng 4317 và đạt. Tauri smoke đạt cả khi từ chối lưu. Electron → Tauri → Electron → Tauri trên hồ sơ tạm giữ nội dung, lựa chọn và lịch sử. Chưa cài, gỡ hay nâng cấp hồ sơ cá nhân.
- Dọn tệp CPU và log tạm. Không thay đổi giao diện, schema hay dữ liệu hồ sơ gốc. REL-05/06 còn kiểm bộ cài thực tế và CI. Mục tiếp theo cần đo lại áp lực bộ nhớ, thời gian thao tác của trình duyệt và chi phí render React khi gõ, kèm kiểm thử nhập liệu thật.

## Vòng 2 ngày 30/12/2026 · RAM và độ trễ khi gõ

Mốc A là dist của vòng 1 cùng mã chưa commit trên 618e1c5. Dùng cùng chương trình Tauri release và máy Windows, mỗi lần một hồ sơ tạm. Ba agent khảo sát phân trang, tự lưu và tạo LaTeX. Điều phối đo desktop riêng. Chỉ giữ tối ưu có kiểm chứng, giữ nguyên bố cục, giao diện và đường lưu an toàn.

1. Đo 3 lượt mỗi cỡ 3.000 và 10.000 đoạn trước/sau. Thu thời gian đến DOM, khung hình, tổng gõ, private bytes, JS heap, thời gian layout và script. Dùng textContent thay innerText khi kiểm chữ trong cả hai nhóm để tránh ép dựng các đoạn ngoài màn hình lúc lấy mẫu RAM.
2. Đối chiếu dấu phân trang khi vị trí thay đổi, kiểm heap và chi phí tạo nguồn, kiểm luồng tự lưu. Thử riêng từng nguyên nhân và ghi cả kết quả loại bỏ.
3. So trung vị các lượt cùng kích thước, kiểm lại phân trang, gõ, lưu và mở lại. Không suy ra rò rỉ từ một mốc RAM.

### Điều tra vòng 2

- Mốc A hoàn thành. 3.000 đoạn, trung vị 3 lượt là 903 MiB bộ nhớ riêng sau gõ, heap JS 42,3 MiB, p95 khung hình 89,9 ms. 10.000 đoạn tương ứng 2.171 MiB, 412,6 MiB và 351,4 ms. Heap sau nghỉ 5 giây dao động 108–413 MiB nên phải tách cấp phát tạm khỏi dữ liệu giữ lâu. WebView và bộ nhớ ngoài heap chiếm phần lớn tổng dung lượng.
- Dấu ngắt cũ còn sót sau lượt đo toàn trang có cùng vị trí ngắt. Mô phỏng 10.000 đoạn với bảy lần dịch ngắt cho 8.571 dấu thừa trước sửa, 0 sau sửa, giữ 1.429 ngắt hiện hành. Đã sửa và thêm kiểm thử không dispatch lần nữa khi không còn dấu cũ. Chromium xác nhận lượt nhanh và toàn trang khớp khi gõ, tách đoạn, sửa ngoài màn hình, hoàn tác, cuộn và đổi kích thước.
- Thử riêng 100 lần sửa có undo và chụp snapshot trên Node. Heap sau thu gom 57,88 → 58,04 MiB. Bản ghi đầu 11,77 MB, các bản sau trung vị 1.335 byte và 0,304 ms. Không đổi thuật toán tự lưu vì chưa có bằng chứng đây là nguyên nhân chính.
- Ghép tiền tố, các khối và hậu tố LaTeX một lần để tránh sao chép toàn văn khi đọc 2.000 ký tự đầu. A/B riêng trên Node với large-text, ba vòng 5 lượt nóng + 20 lượt đo, đầu ra khớp. 10.000 đoạn trung vị 19,35 → 16,08 ms, p95 mức tăng heap 35,36 → 19,33 MiB. 3.000 đoạn 7,25 → 5,49 ms và 10,70 → 5,88 MiB. Chỉ là cấp phát JS trong phép thử riêng. 57/57 test LaTeX đạt.

- Thử đối chứng trên cùng dist A với 10.000 đoạn, chỉ đổi bộ hẹn giờ chụp tài liệu trong phiên đo. Gõ 61 ký tự và đợi 500 ms, 120 → 450 ms giảm số lần chạy từ 15 xuống 1. Script 2.166 → 686 ms, layout 1.047,8 → 1.030,5 ms, heap 564,6 → 140,6 MiB, p95 khung hình 373,4 → 230,2 ms. Không thấy đổi thuộc tính ngắt trang trong lúc gõ. Một lượt mỗi cấu hình, dùng để khoanh vùng nguyên nhân.
- Khi một phím tốn hơn 120 ms, bản chụp phục vụ thống kê và sinh nguồn có thể chạy giữa hai phím. Đã gom trong 450 ms từ 4 triệu đơn vị vị trí ProseMirror trở lên, lấy kích thước sẵn có. Ngưỡng thử nghiệm nằm giữa hai cỡ đo. Số liệu dẫn xuất có thể cập nhật chậm thêm 330 ms sau khi dừng. Đẩy ngay bản đang chờ khi rời chế độ soạn. Giữ 120 ms cho tài liệu nhỏ hơn, lưu và xuất vẫn đọc trực tiếp.

### Kiểm tra bản B

- Bản dựng desktop, kiểm tra kiến trúc, ESLint trên bảy tệp mã và test của vòng 2 đều đạt. Unit 653 đạt, 3 bỏ qua, bộ hiệu năng 15/15.
- Tauri release, Windows, chạy `node tests/benchmarks/tauri-electron-bench.mjs --tauri-only --scenario=large-text --size=3000 --rounds=3`, lặp lại với `--size=10000`. Mỗi lượt gõ chuỗi 61 ký tự, đặt khoảng chờ 40 ms. Độ trễ khung hình ước lượng bằng tác vụ sau requestAnimationFrame. Bộ nhớ riêng cộng PrivateMemorySize64 cả cây tiến trình. Lấy heap sau khi gõ 500 ms, bộ nhớ riêng sau khi kiểm chữ, đợi thêm 5 giây để lấy mẫu nghỉ. Không ép GC.
- 3.000 đoạn, p95 ba lượt 81 / 89,9 / 99,2 → 75,2 / 66,4 / 62,1 ms. Bộ nhớ riêng sau gõ 903 / 902 / 907 → 923 / 944 / 929 MiB. Không thấy giảm RAM ở cỡ này.
- 10.000 đoạn, lượt B thứ ba có kiểm thử khác chạy trùng, ghi riêng p95 229,4 ms, heap 142,4 MiB, bộ nhớ riêng 2.194 MiB. Đo bù một cặp A và B liên tiếp trên cùng máy để kiểm soát chênh lệch giữa các phiên.

- Đạt 33/33 kiểm thử tích hợp upgrade và latex-readback, cùng page-skipping-ui, page-title-ui và source-view-ui. Trên Tauri release với 5.500 đoạn (4.679.393 ký tự), chuyển ngay sang mã nguồn thấy chữ vừa chèn. Quay về, gõ thêm rồi đóng ngay, mở lại khớp 100 ký tự đầu gồm cả hai chuỗi. Phép thử đầu giả định sai thứ tự con trỏ, lần sau so trực tiếp văn bản trước và sau. Không kiểm toàn bộ tệp bằng phép so này.

### Kết quả vòng 2

Trung vị ba lượt độc lập mỗi bên, B dùng lượt đo bù thay lượt chạy trùng. Đơn vị thời gian là ms, bộ nhớ là MiB. Cột p95 lấy trung vị của ba p95 từng lượt.

| Đoạn | Bản | Đến DOM | Khung hình | p95 | Gõ cả chuỗi | Script | Layout | Heap sau gõ | Bộ nhớ riêng trước → sau → nghỉ |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| 3.000 | A | 21,8 | 41,1 | 89,9 | 4.940 | 477 | 476 | 42,3 | 914 → 903 → 873 |
| 3.000 | B | 13,9 | 30,6 | 66,4 | 4.470 | 361 | 333 | 54,8 | 915 → 929 → 912 |
| 10.000 | A | 66,4 | 151,6 | 351,4 | 12.094 | 2.831 | 1.345 | 412,6 | 1.797 → 2.171 → 2.002 |
| 10.000 | B | 42,6 | 95,3 | 207,6 | 7.238 | 740 | 1.111 | 118,4 | 2.013 → 2.079 → 1.087 |

- 10.000 đoạn, p95 A 425,8 / 351,4 / 336,2 → B 207,6 / 219,6 / 203,3. Heap sau gõ 311,2 / 412,7 / 412,6 → 114,9 / 118,4 / 119,1. Mức tăng bộ nhớ riêng từng lượt 271 / 387 / 381 → 70 / 52 / 66 MiB. Trung vị chênh lệch từng lượt khác hiệu hai trung vị.
- Các lượt A ban đầu và B cách nhau nhiều giờ. Đối chứng bổ sung chạy A cũ ngay trước B đo bù, cùng exe và hồ sơ riêng từng lượt. P95 334,5 → 203,3 ms, script 2.088 → 740 ms, layout 1.025 → 1.040 ms. Bộ nhớ riêng A 1.889 → 2.313 → 2.305, B 2.013 → 2.079 → 1.095 MiB. Xác nhận giảm chi phí script và cấp phát lúc gõ. Không quy toàn bộ chênh lệch thời gian cho thay đổi mã.
- PERF-03/05/09 vẫn một phần. Bộ nhớ trước gõ tăng ngay cả trong cặp đối chứng. Heap trước gõ chỉ chênh khoảng 4,5 MiB trong cặp này, cần tách chi phí WebView, bố cục và các tiến trình khi mở. Mẫu nghỉ bị ảnh hưởng bởi thời điểm thu gom. Chưa đo phiên dài hoặc mọi loại tài liệu. Ưu tiên tiếp theo là đo bộ nhớ từng tiến trình trong lúc mở và chi phí bố cục ở 10.000 đoạn.
