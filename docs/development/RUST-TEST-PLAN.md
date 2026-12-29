# Kế hoạch kiểm thử bản Rust

Ngày lập: 25/12/2026. Cập nhật 28/12/2026. Trạng thái: **P1 và phần hàng đợi của P3 đạt trên Windows và macOS Intel. P2, phần còn lại của P3 và P4–P9 đạt trên Windows. P11 và P12 xong một phần, P13 chưa bắt đầu.** P10 theo dõi trong [DATA-ARCHITECTURE-PLAN](DATA-ARCHITECTURE-PLAN.md). Bản gộp ngày 28/12/2026 chưa chạy trên macOS. Đi cùng [RUST-MIGRATION-PLAN](RUST-MIGRATION-PLAN.md).

## Cách đưa từng phần lên `main`

1. Mã Rust nằm riêng trong `rust/` ở gốc repo. App và bộ cài dùng backend và kho dữ liệu trong đó từ ngày 28/12/2026.
2. Làm trên nhánh `xây-dựng-database`, đã gộp `nghiên-cứu-rust` ngày 28/12/2026. Mỗi phần dưới đây (P1 đến P13) là một thay đổi nhỏ gồm mã, test và kết quả đối chiếu.
3. Một phần chỉ được đề nghị lên `main` khi đủ năm điều kiện:
   - mọi dòng test của phần đó có test tự động và đều qua;
   - kết quả khớp bản Go trên cùng đầu vào, hoặc chỗ khác được ghi rõ kèm lý do;
   - `cargo fmt --check`, `clippy -D warnings`, `cargo test`, `cargo audit` qua trên Windows và macOS;
   - không function nào của phần đó có độ phủ 0%; nhánh lỗi chưa phủ phải được liệt kê;
   - toàn bộ kiểm thử Go, Electron và giao diện hiện có vẫn qua.
4. Chủ dự án duyệt trước mỗi lần đưa lên `main`. Đổi app sang dùng bản Rust là một quyết định khác, không đi kèm các lần này.

## Kết quả đã có

Chạy ngày 26/12/2026 trên Windows 11, Rust 1.101.0, Go 1.26.12.

| Kiểm tra | Kết quả |
|---|---|
| `cargo test` | 45 test đạt. Bộ 32 test của `compile` chạy lặp 12 lần đều đạt |
| So từng function với mã Go thật | 0 khác biệt trong khoảng 315.000 trường hợp, 3 bộ dữ liệu ngẫu nhiên. Riêng yêu cầu biên dịch: 100.018 trường hợp, trong đó 46.878 hợp lệ |
| So 121 yêu cầu HTTP với tệp Go thật | 0 khác biệt về mã, header và thân |
| `cargo fmt`, `clippy -D warnings` | Đạt trên Windows; `clippy` cũng đạt khi dịch cho macOS Intel và Apple Silicon |
| `cargo audit` | 66 thư viện, không có lỗ hổng đã biết |
| Độ phủ | 96,3% dòng, đo trước khi thêm 2 test kết nối cuối. Nhánh chưa phủ: không tạo được runtime, không ghi được stdout, hết handle khi nhận kết nối, dừng quá 10 giây, không có quyền mở tiến trình cha |
| Chạy trên GitHub, Windows và macOS Intel | `fmt`, `clippy`, `cargo test`, bản phát hành và phần so với Go đều đạt trên cả hai máy ([lượt chạy](https://github.com/dpm14092006-UIT/latex/actions/runs/51821000489)). Cả lượt mang nhãn "cancelled" vì một lần đẩy nhánh sau đó đã thay nó khi đang ở bước quét lỗ hổng |

P1 đã đủ điều kiện kỹ thuật để đề nghị đưa lên `main`; còn chờ chủ dự án đồng ý.

**Tệp Rust hiện có gì:** đủ mọi địa chỉ mà app gọi: biên dịch, vị trí dòng, Word, Markdown, LaTeX, DOI, thông tin TeX và Pandoc, sức khỏe, dừng. Chưa ghép vào app Electron và chưa chạy test trên macOS, nên app vẫn dùng bản Go.

### P2: tiến trình, bộ nhớ, tìm và dọn tệp

Gồm cả `runCommand`, `runCommandWithLimit`, `Write`, `joinOutput` chuyển từ P1 sang.

| Kiểm tra trên Windows | Kết quả |
|---|---|
| `cargo test` | 30 test đạt, gồm 3 test theo dõi app cha đã tính ở P1. Có hủy ở 96 thời điểm khác nhau trong lúc tiến trình đang sinh con: không sót tiến trình nào, thư mục xóa được ngay |
| So lệnh thật với Go | 122 lệnh: mã thoát, đầu ra quá giới hạn, tham số có dấu ngoặc và tiếng Việt, thư mục có `~` và `%`, hết giờ, hủy, tiến trình con bỏ lại. 0 khác biệt |
| So nơi tìm XeLaTeX, Pandoc và cách tìm trong PATH với Go | 1.200 trường hợp, 0 khác biệt |
| XeLaTeX thật | Tài liệu đúng cho tệp XDV giống từng byte; tài liệu lỗi, lặp vô hạn, hết giờ và hủy cho cùng kết quả như Go; không sót tiến trình. Biber thật mới thử hủy giữa chừng, chưa chạy trọn tài liệu |
| 1.000 lệnh liên tiếp, gồm cả bị dừng và bị bỏ giữa chừng | Không rò handle |
| Độ phủ | 95,9% dòng. Chưa phủ: Windows từ chối tạo Job Object ngay lúc chạy lệnh (đường dự phòng có test riêng), không có quyền mở tiến trình cha |
| Dịch cho macOS | `clippy` đạt cho Apple Silicon. **Chưa chạy test trên macOS** |

**Khác bản Go:** tiến trình được tạo ở trạng thái dừng, gắn vào Job Object rồi mới chạy, nên không con nào lọt ra ngoài nhóm. Tìm trong PATH thì bỏ qua thư mục tương đối; Go báo lỗi khi gặp tệp trùng tên ở thư mục hiện tại. Không đọc được bộ nhớ thì trả "không biết", không trả 0. Trên macOS, một nhóm không chứa được nhóm khác; backend không dùng nhóm lồng nhau.

### P3 (phần còn lại) và P4: số worker, bộ nhớ đệm, vị trí dòng

| Kiểm tra trên Windows | Kết quả |
|---|---|
| `cargo test` | 27 test mới đạt, gồm: tệp hỏng ở từng byte, tệp nở quá 128 MiB, 8 yêu cầu cùng lúc cho một PDF, liên kết ra ngoài thư mục, vòng chỉnh worker với đồng hồ giả |
| So với mã Go thật | 0 khác biệt trên 3 bộ ngẫu nhiên: 6.600 tệp SyncTeX, 6.600 log, 3.300 chuỗi đo bộ nhớ, 3.300 khóa tệp phụ trợ, 360 chuỗi thao tác trên các kho lưu |
| Tệp SyncTeX và log do XeLaTeX thật tạo | Tài liệu ngắn và dài (nén 856 KB) cho kết quả giống hệt Go |
| Độ phủ | 98,6–100% dòng ở từng tệp mới. Chưa phủ: tên tệp không phải Unicode |
| Dịch cho macOS | `clippy` đạt cho Apple Silicon. **Chưa chạy test trên macOS** |

**Chỗ cố ý khác bản Go:**

- Mục lớn hơn cả kho thì chỉ bỏ mục đó. Go giữ bản cũ của cùng khóa trong cache PDF, và làm trống cả kho vị trí dòng.
- SyncTeX có số vô lý (số dòng quá 32 bit, tọa độ quá 64 bit, đơn vị vô cực): bỏ riêng bản ghi đó. Go có thể mất toàn bộ vị trí. XeLaTeX không tạo ra số như vậy.
- Tệp SyncTeX bị cắt giữa dòng `Unit` hoặc `Y Offset`: bỏ dòng đó. Go đọc phần số còn lại nên có thể đặt sai vị trí mọi dòng.
- Tệp SyncTeX bị cắt cụt: Rust đọc được tới byte cuối giải nén được, Go có thể thiếu byte đó. Nếu byte ấy là dấu đóng trang thì Rust giữ được thêm vị trí của trang đó.
- Sau khi máy ngủ dậy chỉ đo bộ nhớ một lần.

**Lỗi tìm thấy ngày 29/12/2026** nhờ CI đổi bộ ngẫu nhiên theo số lần chạy: gói Word hỏng mà mục cuối khai ghi chú dài trùm lên bản ghi kết thúc thì Rust vẫn kiểm tra tiếp, có thể nhận gói đó; Go từ chối. Đã sửa ở `archive.rs`, có test riêng. Sau khi sửa: 0 khác biệt trên 22 bộ ngẫu nhiên (15–36). Một lượt chạy của bộ 26 dừng giữa chừng không rõ lý do khi bốn bộ chạy cùng lúc; chạy lại hai lần đều đạt.

### P5, P6 và P7: tìm TeX, biên dịch, XeLaTeX chờ sẵn

| Kiểm tra trên Windows | Kết quả |
|---|---|
| Test riêng của phần này | 18 test với chương trình TeX giả: thứ tự chạy, số lượt, tệp phụ trợ cũ, bỏ giữa chừng, nhiều người chờ một PDF, thiếu chương trình, Docker, dọn thư mục, XeLaTeX chờ sẵn chết hoặc bị thay. Chạy lặp 15 lần đều đạt |
| 25 tài liệu với MiKTeX thật, mỗi tài liệu biên dịch mới, lại, sửa | Giống Go về mã, thông báo, nhật ký, cảnh báo, vị trí dòng và từng byte PDF; cùng 86 lượt TeX. Đạt cả khi bật và tắt chờ sẵn. Chỉ khác ở mục cố ý bên dưới |
| So function với Go | `safePath`, kiểm tra tệp, khóa cache, đọc lỗi TeX: 0 khác biệt |

**Chỗ cố ý khác bản Go:**

- **Tài liệu tham khảo lấy từ mạng bị chặn thật.** Go định chặn nhưng không chặn được: biblatex không ghi `location="remote"` vào tệp điều khiển, nên Biber vẫn tải địa chỉ đó (đã thử với máy chủ trên máy này). Rust nhận ra địa chỉ mạng và trả 422; ngoài ra còn đặt proxy không tồn tại cho Biber. **Lỗi này đang có trong app đã phát hành.**
- Cấu hình của Biber nằm trong thư mục tạm của tài liệu và TeX chạy ngay tại đó, nên nhật ký không có đường dẫn đầy đủ.
- Biến môi trường chỉ đặt cho từng chương trình con, không đổi của cả backend. Mục trống trong PATH bị bỏ.

### P8 và P9: Word, Markdown, LaTeX, DOI

| Kiểm tra trên Windows | Kết quả |
|---|---|
| Test riêng của phần này | 24 test: gói ZIP (cả ZIP64) hỏng ở từng bit, cắt ở từng byte, bom nén, tên tệp nguy hiểm, 300 và 301 tệp, đúng và quá từng giới hạn ảnh, mã thô lồng 200 lớp, dừng giữa chừng, DOI với máy chủ giả (chuyển hướng, trả lời chậm, quá dài, cụt) |
| 47 lượt chuyển đổi với Pandoc 3.11 thật | 0 khác biệt; tệp Word xuất ra giống từng byte, rồi nhập lại cũng giống |
| So function với Go | 600 gói ZIP, 300 tài liệu Word, 300 bản xuất, 300 DOI, 300 mục BibTeX: 0 khác biệt |

Độ phủ của P5–P9: 91–99% dòng ở từng tệp; bộ đọc ZIP 78% trước khi thêm test ZIP64. Chưa phủ: không tạo được thư mục tạm, không đọc được PDF vừa tạo.

Bộ đọc ZIP tự viết theo cách Go đọc: thư viện `zip` chỉ giữ một tệp cho mỗi tên nên không phát hiện được gói có tên trùng. Đã tra thử bốn DOI thật ở cả hai bản: kết quả giống nhau.

**Chỗ cố ý khác bản Go:** DOI của arXiv, Zenodo và Figshare tra được. doi.org nay chuyển chúng sang `data.crosscite.org`, máy này không có trong danh sách cho phép của Go, nên **app đã phát hành luôn báo "Không kết nối được doi.org"** với các DOI đó. cấu trúc lồng quá 1.000 lớp bị từ chối (Go: 10.000). Khi nhập Word lỗi, câu báo "không tạo được thư mục tạm" dùng chung một câu. Hai mục trùng lỗi thì Go báo ngẫu nhiên một, Rust luôn báo mục đầu.

### P11: tài liệu và PDF (một phần)

Nằm trong `rust/crates/pdf`: bộ nhớ đệm PDF, ghi tệp PDF, bản sao tạm cho cửa sổ PDF, tựa và vị trí cửa sổ. Phần công thức từ ảnh nằm trong `crates/net`.

| Kiểm tra trên Windows | Kết quả |
|---|---|
| Test riêng của phần này | 17 test: tệp bị chương trình khác giữ rồi nhả, giữ mãi, tắt giữa lúc ghi, mục hỏng, tên thoát khỏi thư mục, đúng và quá từng giới hạn, nhiều luồng cùng lúc, đồng hồ lùi |
| So với mã JavaScript của app | 5 bộ số ngẫu nhiên, mỗi bộ 3.000 bước trên hai thư mục song song và 3.000 lượt cho cửa sổ: 0 khác biệt. Mỗi bản đọc được bộ nhớ đệm do bản kia ghi |
| Lint cho macOS (Apple Silicon) | Đạt; test chưa chạy trên macOS |

| Việc (trung vị 12 lần, đo hai lượt) | JavaScript | Rust |
|---|---:|---:|
| Lưu PDF 0,2 MB | 12–13 ms | 13–14 ms |
| Lưu PDF 50 MB | 85–87 ms | 75–84 ms |
| Đọc PDF 0,2 MB | 2,9–3,3 ms | 0,4–0,6 ms |
| Đọc PDF 50 MB | 43–45 ms | 22–23 ms |

Lần đo đầu, Rust lưu 50 MB mất 247 ms: Windows ghi một khối lớn chậm gấp 5 lần ghi từng khúc 1 MB. Đã sửa thành ghi từng khúc.

**Chỗ cố ý khác bản JavaScript:** chỉ xóa bản sao tạm nằm ngay trong thư mục của lần chạy đó; lỗi ghi tệp nào cũng có câu tiếng Việt kèm tên tệp.

**Bộ đọc PDF giữ công thức (MinerU)** nằm ở `engine.rs`, chạy với chương trình giả thay cho `uv` và MinerU:

- 6 test: đọc và dọn sạch, chương trình lỗi hoặc im lặng, kết quả hỏng, hủy rồi đọc lại, tệp không phải PDF, cài một lần và cài tiếp sau khi hỏng giữa chừng, hết chỗ trên ổ, sai mã kiểm tra, mất mạng. Thêm 2 test cho thanh tiến độ và mã kiểm tra của từng gói.
- So với mã JavaScript của app trên kết quả và thanh tiến độ ngẫu nhiên (3 bộ số, 500 lượt đọc): 0 khác biệt.
- Phần chạy tiến trình có thêm kiểu chờ lâu miễn là còn in ra chữ (`Running::follow`), kèm 3 test.
- Test bắt được hai lỗi khi viết, đã sửa: chờ mãi sau khi chương trình kết thúc, và sập khi kết quả là một mảng JSON.

**Chưa làm:** điều khiển cửa sổ PDF (P13). Chưa cài và chạy MinerU thật bằng bản Rust vì phải tải khoảng 1 GB.

### P12: Zotero, Gemini, bản cập nhật (một phần)

Nằm trong `rust/crates/net`. Đã có: tìm trong Zotero, gọi Gemini, đọc công thức từ ảnh, chọn bản phát hành, tải và kiểm tra bộ cài.

| Kiểm tra trên Windows | Kết quả |
|---|---|
| Test riêng của phần này | 30 test, phủ 98,7% dòng: máy chủ im lặng, đứt giữa chừng, chuyển hướng, trả lời quá lớn, hủy, sai mã SHA-256, bộ cài bị sửa trên đĩa, thư viện 10.000 và 10.001 mục |
| So với mã JavaScript của app | 9 nhóm câu hỏi, 2.500 câu mỗi nhóm, 6 bộ số ngẫu nhiên, cùng một máy chủ giả: 0 khác biệt, cả ở nội dung yêu cầu gửi đi |
| Lint cho macOS (Apple Silicon) | Đạt; test chưa chạy trên macOS |

Tải và kiểm tra bộ cài 300 MB từ máy chủ trên cùng máy (trung vị 5 lần): JavaScript 1.953 ms, Rust 1.937 ms. Hai bản ngang nhau.

**Chỗ cố ý khác bản JavaScript:**

- Nhãn Zotero trả về theo thứ tự của Zotero; trang phải tự sắp theo tiếng Việt. Làm trong Rust thì phải kèm thêm bảng thứ tự chữ.
- Bộ cài không được tải qua địa chỉ `http` khi địa chỉ đầu là `https`, và được ghi hẳn xuống đĩa trước khi báo xong.
- Câu trả lời của Gemini bị đứt giữa chừng được báo là lỗi mạng, không phải "không trả về kết quả". Câu trả lời dài quá 16 MB bị từ chối.
- Dữ liệu JSON có nửa ký tự (nửa biểu tượng cảm xúc) hoặc lồng quá 128 lớp bị coi là không hợp lệ.

**Chưa làm:** kho khóa của hệ điều hành (cần chọn cách chuyển khóa cũ), lịch tự kiểm tra và tệp cài đặt của bộ cập nhật, bước cài và thay app. Các phần này gắn với khung cửa sổ (P13). App hiện dùng proxy của Windows và macOS khi gọi Gemini và GitHub; `reqwest` ở đây mới đọc proxy từ biến môi trường, nên phải bật `system-proxy` khi ghép. Chưa thử với Zotero, Gemini và GitHub thật.

P10 (lưu dữ liệu) nằm trong `crates/store`; kết quả ở [DATA-ARCHITECTURE-PLAN](DATA-ARCHITECTURE-PLAN.md).

### Sau khi gộp với kho dữ liệu

Chạy ngày 28/12/2026 trên Windows, commit `8683b14`:

| Kiểm tra | Kết quả |
|---|---|
| `cargo test` toàn workspace | 275 test đạt; thêm 1 test vị trí dòng sau đó, chạy lại riêng `compile` đều đạt |
| `fmt`, `clippy -D warnings`, `cargo audit` | Đạt; 189 thư viện, không có lỗ hổng đã biết |
| So từng function với Go và JavaScript | 6 bộ ngẫu nhiên, 20.000 trường hợp mỗi bộ: 0 khác biệt ngoài các chỗ cố ý; 140 yêu cầu HTTP giống nhau, gồm giao thức mã băm |
| So biên dịch với XeLaTeX thật, gồm gửi tệp theo mã băm; Word, DOI, PDF | 0 khác biệt ngoài các chỗ cố ý; mỗi bản 94 lượt TeX, 39 tài liệu lỗi, 12 lần trúng bộ nhớ đệm |
| App dùng backend Rust | 6 bài desktop (ảnh, chương, khôi phục PDF, smoke, heading, chữ nền tối) và 7 bài tích hợp (LaTeX, serializer, nâng cấp, Word, PDF dự án, công thức trong bảng, gộp yêu cầu PDF) đạt |
| App dùng backend Go như hiện nay | Kiểm thử Go, 639 bài đơn vị, 36 bài giao diện, ESLint, architecture đạt |

So tốc độ biên dịch bằng `bench-compile.mjs`, 4 worker, hai lượt xen kẽ mỗi bản, mỗi lượt 5 vòng:

| Việc | Go | Rust |
|---|---:|---:|
| PDF một lượt | 1.123 và 1.116 ms | 1.135 và 1.116 ms |
| Có tham chiếu | 1.781 và 1.598 ms | 1.735 và 1.625 ms |
| Có tài liệu tham khảo | 2.983 và 2.620 ms | 2.571 và 2.631 ms |
| 4 yêu cầu giống nhau cùng lúc | 2.096 và 1.953 ms | 1.877 và 1.990 ms |
| 4 tài liệu khác nhau cùng lúc | 1.853 và 1.582 ms | 1.651 và 1.643 ms |

Coi như ngang nhau: chênh giữa hai bản nằm trong mức dao động giữa các lượt.

**Sau khi đổi app sang Rust** (cùng ngày, Windows): gói Windows dựng được, qua bước xác minh và bài chính tả đạt trên bản đóng gói; 639 bài đơn vị, 36 bài giao diện, 6 bài desktop (smoke, ảnh, lỗi lúc đóng, AI, phím tắt, bố cục xem trước), 8 bài tích hợp, tải đột biến và stress (64 client) đạt, không còn thư mục tạm.

**Chưa kiểm:** macOS và CI; cài đặt và cập nhật thật bằng bộ cài mới.

### Rust so với Go: tốc độ và bộ nhớ

Đo ngày 26/12/2026 trên máy Windows đang chạy nhiều chương trình khác, hai lượt, trung vị.

| Việc | Go | Rust |
|---|---:|---:|
| Mở backend tới lúc sẵn sàng | 27–37 ms | 19–26 ms |
| Yêu cầu nhỏ | 0,26 ms | 0,19–0,22 ms |
| Đọc yêu cầu 8 MB (nguồn kèm ảnh) | 86–104 ms | 23–25 ms |
| 600 yêu cầu dồn dập | khoảng 8.900/giây | 8.200–9.000/giây |
| Bộ nhớ riêng lúc rảnh | 47–48 MB | 2 MB |
| Bộ nhớ riêng sau khi nhận nhiều yêu cầu 8 MB | 84 MB | 7–8 MB |
| Chạy xong một lệnh ngắn | 35–40 ms | 36–41 ms |
| Đọc 4 MB đầu ra của lệnh | 76–78 ms | 85–100 ms |
| Hủy một lệnh đang treo | 6–9 ms | 12–16 ms |
| Đọc vị trí dòng, tài liệu ngắn | 3,3 ms | 0,7 ms |
| Đọc vị trí dòng, tài liệu dài (856 KB nén) | 379 ms | 78 ms |
| Đọc cảnh báo trong log, tài liệu ngắn | 0,2 ms | dưới 0,1 ms |
| Đọc cảnh báo trong log, tài liệu dài | 4,1 ms | 5,4 ms (chênh nằm trong sai số) |

Số ở các dòng đầu đo lại khi bản Rust đã đủ chức năng. Tệp chương trình: Go 8,0 MB, Rust 5,4 MB.

Trọn một việc, đo xen kẽ hai bản, trung vị:

| Việc | Go | Rust |
|---|---:|---:|
| PDF một lượt, XeLaTeX chờ sẵn (14 lần) | 1.695 ms | 1.488 ms |
| PDF một lượt đã sửa, chờ sẵn (14 lần) | 1.501 ms | 1.473 ms |
| PDF một lượt, không chờ sẵn (14 lần) | 1.743 ms | 1.700 ms |
| PDF có mục lục và tham chiếu, chờ sẵn (3 lần) | 2.837 ms | 2.366 ms |
| PDF có TikZ, chờ sẵn (3 lần) | 3.942 ms | 3.835 ms |
| PDF có BibTeX, chờ sẵn (3 lần) | 3.873 ms | 3.595 ms |
| PDF có Biber, chờ sẵn (3 lần) | 12,1 giây | 11,2 giây |
| Xuất Word, tài liệu ngắn (5 lần) | 163 ms | 149 ms |
| Xuất Word, 1.500 đoạn (5 lần) | 8,2 giây | 8,7 giây |
| Nhập Word, 1.500 đoạn (5 lần) | 1,64 giây | 1,69 giây |

**Kết luận:** thời gian tạo PDF và chuyển Word coi như bằng nhau, vì gần hết là của XeLaTeX, Biber và Pandoc; chênh vài phần trăm nằm trong sai số. Lợi thật của Rust là bộ nhớ của backend (khoảng 2 MB so với 48 MB lúc rảnh), đọc yêu cầu lớn nhanh gấp 4 và đọc vị trí dòng nhanh gấp 5.

**Chỗ P1 cố ý khác bản Go:**

- Gửi trùng khóa `images` hoặc `assets`: Go để dữ liệu của danh sách trước lọt vào danh sách sau; Rust thì không. App không gửi như vậy.
- Từ chối sớm khi client còn đang gửi và yêu cầu đóng kết nối: Go có thể làm rơi câu trả lời trên Windows; Rust chờ tối đa 0,5 giây để client nhận được.
- Khi dừng, yêu cầu còn đang gửi thân nhận 503 ngay, không chờ gửi xong.
- Kết nối rảnh đóng sau 10 giây thay vì 30 giây.
- Đường dẫn viết bằng mã phần trăm hoặc có `//` không được chuẩn hóa như Go. App không dùng.

Chạy lại:

```powershell
cd rust
cargo test
cargo build --release --bins --examples
node compare/compare.mjs --cases=40000 --seed=1
node compare/compile.mjs
node compare/word.mjs
node compare/net.mjs
node compare/pdf.mjs
```

## Mức test hiện có của bản gốc

Đo ngày 25/12/2026 trên Windows, tại commit `429c921`. Đây là chỗ test cũ còn mỏng, nên không thể chỉ dịch test Go sang Rust là đủ.

| Phần | Độ phủ | Ghi chú |
|---|---|---|
| `backend/internal/service` | 74,2% câu lệnh | Chỉ tính `go test`; kiểm thử trong `tests/integration` có chạy thêm các đường khác |
| `backend/cmd/vietlatex-backend` | 25,0% câu lệnh | `main` chưa có test đơn vị |
| Module trong `electron/` có test nạp tới | 93,4% dòng, 83,1% nhánh | Không gồm `main.cjs` và `preload.cjs`: hai tệp này chỉ được chạy trong kiểm thử desktop |
| `backend-client.cjs` | 73,3% dòng | Phần khởi động lại và dừng backend còn hở |

Trong 198 function Go chạy trên Windows, 20 function chưa được `go test` chạm tới: `main`, `start`, `maintain`, `maintainOnce`, `randomID`, `runSandboxProgram`, `environment` (hai bản), `Error` (hai bản), `ShutdownRequested`, `Start`, `parseLatex` (hai bản), `shutdown`, `pdfDigest`, `positions`, `biberConfigPath`, `rejectRemoteBibliography`, `pandocUnavailableMessage`.

16 function khác dưới 60%: `runBibtex`, `searchXeLatex`, `doiLookup`, `environment`, `importWord`, `exportWord`, `markdown`, `convertMarkdown`, `recordPositions`, `killCommandGroup`, `preferTexOnPath`, `run`, `importDocument`, `exportDocument`, `validateWordAST`, `pandocError`. Các function này phải có kết quả chuẩn chụp từ bản Go **trước** khi viết bản Rust.

## Loại test và quy tắc chung

| Ký hiệu | Loại | Cách chạy |
|---|---|---|
| Đ | Đơn vị | Một function, không tiến trình ngoài, không mạng |
| S | So với Go | Cùng đầu vào cho hai bản, so mã HTTP, header, thân, tệp để lại |
| T | Tiến trình thật | XeLaTeX, Biber, Pandoc hoặc tiến trình giả có con cháu |
| F | Đầu vào ngẫu nhiên | `proptest` trong mỗi lần chạy; `cargo-fuzz` chạy riêng, dài hơn |
| H | Hai hệ | Bắt buộc có kết quả trên cả Windows và macOS |

Mỗi function nhận dữ liệu từ ngoài phải có: đầu vào bình thường; rỗng; thiếu trường; sai kiểu; tiếng Việt có dấu dạng dựng sẵn và tổ hợp; ngay dưới, đúng và ngay trên mỗi giới hạn. Mỗi function chờ hoặc chạy lâu phải có thêm: hủy trước khi chạy, hủy giữa chừng, hủy đúng lúc xong, hết thời gian, app tắt giữa chừng, và nhiều yêu cầu cùng lúc.

Đồng hồ, bộ nhớ trống và lệnh ngoài phải thay được trong test. Không test nào dựa vào `sleep` để đúng.

**So hai bản:** JSON so theo giá trị, không theo thứ tự khóa. PDF không so từng byte vì có ngày giờ và mã riêng; so số trang, chữ, vị trí dòng và cảnh báo. DOCX so nội dung XML bên trong. Kết quả chuẩn nằm trong một thư mục mẫu nhỏ, sinh lại được bằng một lệnh.

## Backend Go

### P1. Giao thức HTTP

Tệp `main.go`, `http.go`, `errors.go`, `request_body_budget.go`.

| Function | Tình huống phải kiểm | Loại |
|---|---|---|
| `main` | Token 31 và 32 ký tự; thiếu token; token đã bị xóa khỏi biến môi trường của tiến trình con; địa chỉ không phải loopback bị từ chối; cổng 0; cổng đang bị chiếm; đúng một dòng sẵn sàng trên stdout; dừng bằng tín hiệu, bằng API và khi app cha mất; vẫn dọn dẹp khi máy chủ lỗi | Đ T H |
| `New`, `Start`, `Handler` | Đủ mọi đường dẫn trong BACKEND-HTTP; sai phương thức; đường dẫn lạ | Đ S |
| `ShutdownRequested`, `CancelActiveCompiles`, `shutdown` | Gọi hai lần; gọi khi đang biên dịch và khi có hàng chờ; phản hồi về tới client trước khi dừng | Đ T |
| `authorize` | Thứ tự kiểm: Origin sai trả 403 trước, token sai trả 401 sau, đang dừng trả 503; token gần đúng, dài hơn, ngắn hơn, rỗng; header gửi hai lần | Đ S |
| `allowedOrigin` | Không có Origin; `null`; localhost, 127.0.0.1, `[::1]`; tên giả `localhost.evil.test`; có đường dẫn, tài khoản, query hoặc fragment | Đ S F |
| `health` | Ngay khi khởi động; lúc bận; sau khi bắt đầu dừng không được báo sẵn sàng; đủ trường mà app đang đọc | Đ S |
| `environment` | Có và không có XeLaTeX; có và không có Pandoc; công cụ treo khi hỏi phiên bản; client ngắt | T S H |
| `compile` | Dòng P6; thêm header `X-Vietlatex-Layout` có và không có cảnh báo; `Retry-After: 3` ở 503 | T S |
| `importWord`, `exportWord`, `parseLatex` | Sai MIME; thân rỗng; ngắt giữa lúc gửi; lỗi Pandoc; kết quả không lưu cache | T S |
| `reserveRequestBody` | Thân 56 MiB trừ 1, đúng, cộng 1; khai Content-Length sai; không khai thì giữ mức tối đa; hai yêu cầu lớn cùng lúc vừa đủ 112 MiB, yêu cầu thứ ba bị từ chối trước khi đọc; trả lại chỗ sau lỗi và sau khi client ngắt | Đ S |
| `newRequestBodyBudget`, `reserve`, `stats` | Tràn số; trả lại hai lần; nhiều luồng cùng giữ và trả, cuối cùng về 0 | Đ F |
| `admitHeavyRequest` | Hàng đợi đầy bị từ chối trước khi đọc thân | Đ S |
| `decodeSingleJSON`, `writeDecodeError` | Hai giá trị JSON liên tiếp; khoảng trắng cuối rất dài; ký tự lạ ở cuối; JSON cụt; lồng rất sâu; khóa trùng; khóa khác hoa thường; UTF-8 hỏng; `null` ở từng trường; trường lạ; số quá lớn. Go nhận khóa không phân biệt hoa thường và lấy giá trị cuối khi trùng, serde mặc định thì không | Đ S F |
| `writeJSON`, `writeFailure`, `writeServiceError`, `asServiceError`, `appError`, `Error`, `latexError` | Đúng 400, 413, 422, 503, 504; lỗi lạ không lộ đường dẫn máy; client đã ngắt thì không ghi thêm; ký tự `<`, `>`, `&` trong thông báo | Đ S |
| `Write`, `joinOutput` | Đầu ra 4 MiB trừ 1, đúng, cộng 1; vẫn đọc tiếp để tiến trình con không nghẽn; stdout và stderr xen kẽ; UTF-8 bị cắt giữa ký tự | Đ F |
| `runCommand`, `runCommandWithLimit` | Mã thoát khác 0; lệnh không tồn tại; hết giờ; hủy; con cháu giữ ống dẫn sau khi cha thoát phải được bỏ sau 2 giây | T H |

### P2. Tiến trình, bộ nhớ, tiến trình cha

Tệp `process*.go`, `parent*.go`, `memory_*.go`.

| Function | Tình huống phải kiểm | Loại |
|---|---|---|
| `watchParent`, `parentExited` | Không có mã tiến trình; mã sai; cha đã mất trước khi bắt đầu theo dõi; cha mất sau đó; mã tiến trình được hệ dùng lại; trên macOS cha đổi thành tiến trình 1 | Đ T H |
| `configureCommand`, `trackCommand`, `releaseCommand` | Không hiện cửa sổ console; cháu sinh ngay lúc khởi động vẫn thuộc nhóm; chạy khi chính app đã nằm trong một Job Object khác; gắn nhóm thất bại; không rò handle sau 1.000 lần | T H |
| `killCommandGroup` | Cây ba đời; con bỏ qua tín hiệu dừng; cha đã thoát còn con; gọi hai lần; không đụng tiến trình khác | T H |
| `removeWorkDirectory` | Thư mục còn bị giữ rồi được nhả; bị giữ mãi thì bỏ cuộc sau khoảng 0,8 giây; tệp chỉ đọc; đã bị xóa từ trước; liên kết trỏ ra ngoài không bị xóa theo | T H |
| `executableName`, `isExecutableFile` | Thư mục trùng tên; tệp không có quyền chạy; đường dẫn có dấu tiếng Việt và khoảng trắng | Đ H |
| `platformXeLatexCandidates`, `texLiveXeLatexCandidates`, `platformPandocCandidates` | Nhiều năm TeX Live, năm mới xếp trước; thiếu biến môi trường; thư mục không đọc được | Đ H |
| `availableMemoryBytes`, `linuxAvailableMemoryBytes`, `darwinAvailableMemoryBytes`, `parseDarwinAvailableMemory` | Trang 4 KiB và 16 KiB; đầu ra thiếu dòng; số lỗi; lệnh `vm_stat` thất bại thì trả về không biết, không trả 0 sai nghĩa | Đ H |

### P3. Hàng đợi và số worker

Tệp `queue.go`, `adaptive.go`.

| Function | Tình huống phải kiểm | Loại |
|---|---|---|
| `newCompileQueue`, `acquire`, `release`, `dispatchLocked` | Vào trước ra trước; giới hạn 1; không bao giờ vượt giới hạn; mỗi chỗ trả đúng một lần kể cả khi function bên trong lỗi hẳn | Đ F |
| `giveBack` | Hủy đúng lúc vừa được cấp chỗ, lặp 10.000 lần với thứ tự ngẫu nhiên, không mất chỗ nào | Đ F |
| `setLimit`, `currentLimit` | Tăng thì đánh thức người chờ; giảm không ngắt việc đang chạy; tăng giảm liên tục khi có tải | Đ F |
| `admit`, `leave` | Đúng bằng giới hạn cộng hàng chờ; vượt một thì 503; giới hạn đổi thì mức nhận đổi theo | Đ |
| `close`, `backendStoppingError` | Đánh thức mọi người chờ; từ chối yêu cầu mới; gọi hai lần | Đ |
| `stats`, `newDurationStats`, `add`, `since`, `snapshot`, `milliseconds` | 0, 1, 255, 256 và 257 mẫu; p50, p95 giống bản Go; đọc trong lúc ghi | Đ S |
| `newWorkerController`, `observe`, `stepLocked` | Dưới 256 MiB xuống ngay 1; giảm sau 2 mẫu; tăng từng worker sau 3 mẫu; dao động quanh ngưỡng không đổi liên tục; không đọc được bộ nhớ; người dùng đặt cố định thì không tự đổi | Đ F |

### P4. Bộ nhớ đệm và vị trí dòng

Tệp `pdf_cache.go`, `aux_seed.go`, `positions.go`, `layout.go`.

| Function | Tình huống phải kiểm | Loại |
|---|---|---|
| `newPDFCache`, `getLayout`, `hit`, `putLayout`, `stats` | 32 và 33 mục; 32 MiB trừ 1, đúng, cộng 1; một PDF lớn hơn cả cache; ghi đè cùng khóa không cộng dồn dung lượng; mục vừa đọc bị loại sau cùng | Đ F |
| `newAuxSeedStore`, `get`, `put`, `size`, `equal`, `auxSeedKey` | 8 và 9 mục; 4 MiB; đổi phần mở đầu hoặc gói thì khóa đổi; đổi nội dung thân thì không | Đ S |
| `readAuxiliaryFiles`, `walkWorkFiles`, `write` | Thư mục con; tệp bị xóa trong lúc đọc; liên kết ra ngoài; ghi thất bại thì biên dịch sạch | Đ H |
| `parseSynctex` | Nhiều tệp nguồn; dòng xuất hiện hai lần giữ chỗ đầu; bản ghi cụt; số âm; 60.000 vị trí; 200.000 bản ghi một trang; tệp gzip nở quá 128 MiB phải dừng | Đ S F |
| `markPageFurniture` | Trang có ít hơn 3 dòng; chỉ có tiêu đề đầu trang; chỉ có số trang; khoảng cách đúng bằng ngưỡng | Đ S |
| `baseName`, `pdfDigest` | Dấu `/`, `\` và lẫn cả hai; so mã SHA-256 với bản Go | Đ S |
| `recordPositions`, `positionsJSON` | Không có tệp SyncTeX; lớn hơn 32 MiB; gzip hỏng; PDF vẫn trả về bình thường trong mọi trường hợp | Đ S |
| `newPositionStore`, `put`, `get`, `removeLocked`, `positions` | 32 và 33 mục; mã không tồn tại trả 404; mã sai định dạng; hai yêu cầu cùng lúc cho một PDF; bị loại giữa lúc đang đọc | Đ S |
| `layoutValue`, `layoutWarnings`, `missingGlyphs` | Log bị TeX ngắt giữa số hoặc giữa tên; tràn lề ngang và dọc; thiếu ký tự tiếng Việt; hàng nghìn cảnh báo; header giữ đúng dạng mã hóa | Đ S F |

### P5. Tìm TeX và an toàn khi chạy TeX

Tệp `tex_safety.go`, phần tìm chương trình trong `compile.go`.

| Function | Tình huống phải kiểm | Loại |
|---|---|---|
| `findXeLatex`, `searchXeLatex`, `texCompanion` | `XELATEX_PATH` đúng, sai, trỏ tới thư mục; TeX vừa được cài hoặc vừa bị gỡ khi app đang mở; có cả MiKTeX và TeX Live; chương trình đi kèm lấy từ cùng bản TeX | Đ H |
| `restrictTexFileAccess` | Tài liệu thử ghi ra ngoài thư mục tạm bị từ chối; biến môi trường đặt trên từng tiến trình con, không đổi của cả app | T H |
| `biberConfigPath` | Tệp bị xóa giữa hai lần gọi thì tạo lại; hai luồng gọi cùng lúc; thư mục tạm không ghi được | Đ H |
| `rejectRemoteBibliography` | `location="remote"` bị chặn trước khi chạy Biber; tệp `.bcf` thiếu; chuỗi này nằm trong nội dung bình thường | Đ T |
| `preferTexOnPath`, `sameDirectory` | Hoa thường và dấu gạch cuối trên Windows; PATH rỗng; đã đứng đầu thì không thêm lại | Đ H |

### P6. Biên dịch

Tệp `compile.go`, `passes.go`.

| Function | Tình huống phải kiểm | Loại |
|---|---|---|
| `newLatexService`, `compileWorkerOverride`, `cpuWorkerLimit`, `defaultCompileWorkerCount`, `stats` | Giá trị đặt tay là 0, âm, chữ, quá lớn; 1 và nhiều nhân; ít và nhiều bộ nhớ | Đ S |
| `start`, `maintain`, `maintainOnce`, `busy` | Nhịp 5 giây lúc bận và một phút lúc rảnh bằng đồng hồ giả; dừng giữa hai nhịp | Đ |
| `sweepStaleWorkDirectories` | Xóa đúng 5 tiền tố và chỉ khi cũ hơn 24 giờ; thư mục tương tự tên khác, tệp thường và liên kết phải còn nguyên | Đ H |
| `compile`, `startFlight`, `runFlight`, `cancelAll` | 20 yêu cầu giống nhau chỉ chạy một lần; một người hủy thì những người khác vẫn nhận PDF; người cuối hủy thì TeX dừng; yêu cầu giống tới đúng lúc lượt trước xong hoặc bị hủy; lỗi được trả cho mọi người chờ nhưng không vào cache; `fresh` bỏ cache nhưng vẫn gộp; người chờ không chiếm chỗ; app tắt trả 503 | Đ T F |
| `compileHash`, `writeHashField` | Hai cách chia trường khác nhau không cho cùng mã; đổi ngày địa phương thì đổi mã; đổi tên ảnh, thứ tự tài nguyên, một byte dữ liệu | Đ S F |
| `validateImages`, `imageLimitMessage` | 30 và 31 ảnh; 450 KiB; tổng 12 MiB; tên trùng, bỏ số, sai đuôi; dữ liệu không phải PNG hoặc JPEG | Đ S |
| `validateAssets`, `safeAssetPath`, `windowsReservedName` | 100 và 101 tệp; 10 MiB; tổng 24 MiB; `..`, đường dẫn tuyệt đối, ổ đĩa, UNC, `CON`, `COM¹`, tên 8.3, dấu chấm hoặc khoảng trắng cuối, ký tự điều khiển; hai tên chỉ khác hoa thường | Đ S F H |
| `decodeBase64` | Có xuống dòng; thiếu hoặc thừa dấu `=`; bit đệm khác 0; bảng ký tự URL; quá lớn bị chặn trước khi giải mã | Đ S F |
| `randomID`, `writeCompileInputs`, `document` | Hai lượt không trùng thư mục; đầy ổ; tệp ghi dở không được đem đi biên dịch | Đ H |
| `compileDocument`, `typeset`, `pass`, `reset`, `cleanup`, `needsAnotherPass` | Tài liệu 1 lượt; mục lục và tham chiếu cần 2–3 lượt; tài liệu không bao giờ ổn định dừng ở 4; `longtable`; hủy giữa hai lượt; thư mục tạm luôn hết | T S H |
| `staleSeedFailure` | Tệp phụ trợ cũ làm hỏng lượt đầu thì làm lại sạch đúng một lần; lỗi của tài liệu không bị làm lại vô ích | T |
| `runBibliography`, `bibliographyFingerprint`, `runBibtex`, `bibliographyTimeout` | BibTeX; Biber; khóa không tồn tại; `.bib` hỏng; `.bib` có tiếng Việt; không đổi thì không chạy lại; 30 giây thường và 120 giây cho Biber trên Windows; không để sót tiến trình phụ của MiKTeX | T S H |
| `runXeLatex`, `runXdvipdfmx`, `runSandboxProgram` | Lỗi TeX trả 422 kèm dòng; vòng lặp vô hạn dừng ở 30 giây; thiếu gói; thiếu font; `xdvipdfmx` lỗi; chế độ docker tắt sẵn tiến trình khởi động trước | T S H |
| `readCompiledPDF` | Không có tệp; rỗng; không phải PDF; 75 MiB và hơn | Đ |
| `formatLatexError`, `logTail` | Log 32.000 byte cắt đúng ranh giới ký tự; lỗi nằm trong tệp con; dòng dài bị TeX ngắt; log không phải UTF-8 | Đ S F |

**Tệp theo mã băm, đã có ở cả hai bản từ 28/12/2026:**

- `images[].data` và `assets[].data` trong `POST /api/compile` có thể là `file:<sha256>`; base64 vẫn dùng được. Tra bộ đệm PDF trước; cần chạy XeLaTeX mà thiếu tệp thì trả 409 kèm `missing`.
- `PUT /api/files/<sha256>` nhận byte thô, sai mã băm thì trả 400. Kho tạm giữ tối đa 96 MiB, bỏ tệp lâu không dùng trước.
- Ca kiểm lấy từ `file_store_test.go`; `compare/compare.mjs` và `compare/compile.mjs` chạy cùng giao thức này trên hai bản.

### P7. XeLaTeX khởi động sẵn

Tệp `warm.go`. Đây là phần dễ sai nhất, nên chạy thêm bộ test này lặp lại 200 lần.

| Function | Tình huống phải kiểm | Loại |
|---|---|---|
| `currentWarmConfig`, `warmEnabled` | `auto`, `1`, `2`, `eager`, `off`, giá trị lạ; docker luôn tắt | Đ S |
| `newWarmPool`, `spawnWarmXeLatex`, `targetLocked`, `startup`, `refill`, `setWorkerLimit` | Không vượt 2; ít hơn khi worker ít; dưới 1 GiB trống thì không tạo; khởi động lỗi thì quay về chạy thường | Đ T |
| `take`, `usable` | Lấy bản mới nhất; bản đã chết hoặc quá 10 phút bị bỏ; hai lượt không lấy trùng một bản; TeX vừa đổi phiên bản | Đ T |
| `run` | Kết quả giống chạy thường; tiến trình chết trước, trong và sau khi nhận tên tệp; hủy trong lúc chạy; đường dẫn có ký tự đặc biệt của TeX | T S H |
| `reap`, `discard` | Tiến trình vừa tự thoát thì không gửi lệnh dừng tới mã đã được hệ dùng lại; gọi cùng lúc từ hai luồng | T F H |
| `maintain`, `trimLocked`, `discardAll` | Trả bộ nhớ sau 10 phút không biên dịch; bỏ ngay khi máy thiếu bộ nhớ | Đ |
| `spawnInNewDirectory`, `close`, `stats` | Đóng đúng lúc đang khởi động; không còn tiến trình và thư mục tạm sau khi đóng | T H |

### P8. Word, Markdown, LaTeX

Tệp `word.go`, `markdown.go`, `citation_style.go`.

| Function | Tình huống phải kiểm | Loại |
|---|---|---|
| `newWordService`, `track`, `cancelAll`, `stats` | Tắt app khi đang nhập và khi đang chờ; chờ dọn xong mới thoát | Đ T |
| `validateWordZipContext`, `unsafeArchivePath`, `Read` | 25 MiB; 300 và 301 tệp; nở 64 MiB và hơn; khai kích thước giả; ZIP lồng; mã hóa; liên kết; tên trùng, `..`, tuyệt đối; ZIP cụt; hủy giữa lúc giải nén; thư viện ZIP của Rust phải từ chối đúng những tệp Go từ chối | Đ S F |
| `importDocument`, `applyWordDocumentMetadata`, `readWordDocumentMetadata`, `restoreWordBookmarkLabels`, `wordASTPageBreakCount` | Tiêu đề, bảng gộp ô, công thức, chú thích, ảnh, tham chiếu chéo, ngắt trang; nhãn trùng; nhãn 100 và 101 ký tự; XML hỏng hoặc khai báo thực thể; kết quả lặp lại giống nhau (Go duyệt map theo thứ tự ngẫu nhiên) | T S F |
| `astTruncated` | AST 32 MiB và hơn trả 413, không trả JSON cụt | Đ S |
| `exportDocument`, `validateWordAST`, `attachWordImages` | Chỉ nhận đúng khối ngắt trang; khối thô khác bị từ chối ở mọi độ sâu; ảnh thiếu, sai loại, vượt 24 MiB; lồng rất sâu; đọc lại DOCX vừa xuất | T S F |
| `wordCitationCSL` | Mọi kiểu app đang gửi; kiểu lạ; tệp CSL giống từng byte | Đ S |
| `parseLatex` | Nguồn có `\input` hoặc đọc tệp ngoài bị giới hạn; macro lồng; LaTeX hỏng; nguồn đúng 800 KiB và hơn | T S |
| `markdown`, `convertMarkdown` | Rỗng; không phải UTF-8; 32 MiB; HTML và TeX thô giữ thành chữ; ảnh ngoài không bị tải; xuất rồi nhập lại | T S |
| `findPandoc`, `pandocUnavailableMessage`, `pandocError`, `firstCharacters` | Không có Pandoc; `PANDOC_PATH` sai; hủy; hết giờ; thông báo cắt đúng ranh giới ký tự tiếng Việt | Đ S H |

### P9. DOI

Tệp `doi.go`. Test dùng máy chủ giả trên loopback, không gọi mạng thật.

| Function | Tình huống phải kiểm | Loại |
|---|---|---|
| `normalizeDOI` | Có và không có `https://doi.org/`, `doi:`; khoảng trắng; ký tự đặc biệt; chuỗi rỗng, quá dài | Đ S F |
| `lookupDOI`, `doiLookup` | 200, 404, 429, 500; không có mạng; chậm quá 15 giây; phản hồi 256 KiB và hơn; chuyển hướng tới máy ngoài danh sách bị chặn; chuyển hướng vòng; client ngắt | Đ S |
| `crossrefPrintYear`, `usePrintYear` | Có cả năm in và năm mạng; thiếu năm; Crossref lỗi hoặc chậm quá 4 giây vẫn trả được BibTeX; chữ "year" nằm trong tựa bài không bị sửa | Đ S F |

## Phần Electron

### P10. Lưu dữ liệu

Tệp `electron/storage/`. Bộ test chạy trên bản sao hồ sơ mẫu, không bao giờ trên hồ sơ thật.

| Function | Tình huống phải kiểm | Loại |
|---|---|---|
| `validate`, `serialized` | Dữ liệu sai dạng bị từ chối trước khi chạm tệp cũ; 128 MiB; chữ Việt, emoji, ký tự thay thế lẻ đôi | Đ S F |
| `save`, `write`, `renameWithRetry`, `syncDirectory` | Bị cắt điện ở từng bước (ghi, đồng bộ, đổi tên): lần mở sau có bản cũ hoặc bản mới, không có bản lẫn; đầy ổ; hết quyền; phần mềm diệt virus giữ tệp rồi nhả; giữ mãi thì báo lỗi; hai lần lưu gần nhau, bản sau thắng | Đ T H |
| `load`, `readWorkspace`, `isTransientReadError`, `hasTransientWorkspaceReadFailure` | Tệp hỏng được giữ riêng rồi mới dùng bản sao; tệp chỉ đang bị khóa thì **không** quay về bản sao; chưa có tệp; chưa có thư mục | Đ T H |
| `backup`, `backupNow`, `expiredBackups`, `listBackups`, `listBackupsNow`, `readBackup`, `readSnapshot`, `setPinned` | Cách nhau 2 phút; giữ 15 bản gần, 12 theo giờ, 14 theo ngày; bản ghim không bao giờ bị xóa; đổi giờ mùa hè, đồng hồ lùi; bản sao hỏng không làm hỏng danh sách | Đ F |
| `cleanupStaleBackupTemps`, `cleanupStaleWriteFiles`, `whenIdle` | Chỉ xóa tệp tạm của app; tắt khi còn việc đang chờ | Đ |
| `createWorkspaceStore`, `createRecoveryJournal`, `record`, `recover`, `latest`, `entries`, `prune`, `validWorkspace`, `workspaceTime` | Nhật ký mới hơn tệp chính; bằng; cũ hơn; mục cuối bị cắt; gzip hỏng; 24 và 25 mục; 64 MiB; lưu chính lỗi thì phải chờ ghi xong nhật ký | Đ T |
| `createSpellcheckStore`, `read` | Thêm, xóa, trùng, khác hoa thường; tệp cũ; hai thao tác cùng lúc | Đ S |
| Trao đổi hai chiều | Hồ sơ Electron ghi, Rust đọc rồi ghi, Electron đọc lại: nội dung không đổi | S H |

### P11. Tài liệu và PDF

Tệp `electron/documents/`.

| Function | Tình huống phải kiểm | Loại |
|---|---|---|
| `createPdfCache`, `remove`, `prune` | 40 và 41 mục; 300 MB; tệp 60 MB; bị tắt giữa lúc ghi thì không có mục dở; tên lạ không thoát khỏi thư mục cache | Đ S |
| `writePdfFile` | Ghi đè tệp đang mở ở chương trình khác; đầy ổ; đường dẫn tiếng Việt dài; tệp cũ còn nguyên khi lỗi | Đ H |
| `createPdfWindowController`, `create`, `display`, `currentViewerPage`, `defaultBounds`, `restorableBounds`, `sanitizePdfWindowTitle` | Màn hình phụ đã rút; kích thước lưu bị hỏng; cập nhật PDF giữ nguyên trang đang đọc; tựa rất dài | Đ H |
| `createPdfTempStore`, `isPdfTempFile`, `sweepStalePdfTempDirs`, `toPdfBytes` | 100 MB; không phải PDF; chỉ dọn thư mục của app; tệp đang được xem không bị dọn | Đ H |
| `createPdfEngine`, `installUv`, `install`, `convert`, `run`, `chooseReader`, `childEnvironment`, `folderBytes` | Mất mạng giữa lúc tải; sai mã kiểm tra; hủy; bộ đọc đứng im; không còn tiến trình con; không gửi khóa của app sang tiến trình này | T H |
| `formulaImageRequest`, `formulaImageResult` | Ảnh sai loại, quá lớn; câu trả lời có khung mã, rỗng, không phải LaTeX | Đ S |

### P12. Kết nối ngoài và cập nhật

Tệp `electron/integrations/`, `electron/app/updater.cjs`.

| Function | Tình huống phải kiểm | Loại |
|---|---|---|
| `createGemini`, `secret`, `listModels`, `preferredModel`, `call`, `describeFailure`, `stripFence` | Khóa không bao giờ vào log hoặc thông báo lỗi; kho khóa của hệ bị khóa; khóa cũ của Electron không đọc được thì hỏi lại; 401, 429, 500; hủy; trả lời cụt | Đ S H |
| `zoteroUrl`, `requestJson`, `readJson`, `searchZotero`, `loadFacets`, `searchIdentifier`, `matchesIdentifier`, `normalizeDoi`, `normalizeIsbn`, `cslItems`, `rowsFrom`, `itemUrl`, `cleanCollection`, `cleanTag` | Zotero đóng; chậm quá 8 giây; phản hồi 2 MiB; chuyển hướng bị từ chối; dữ liệu lạ | Đ S F |
| `check`, `selectRelease`, `parseVersion`, `compareVersions`, `parseChecksum`, `isReleaseDownloadUrl`, `fetchOk` | Bản bằng, cũ, mới hơn; bản thử; thiếu tệp `.sha256`; địa chỉ tải ngoài GitHub bị chặn; dữ liệu JSON lạ | Đ S F |
| `download`, `withStallLimit`, `fileHash`, `verifyDownload` | Ngắt giữa chừng; đứng im; sai mã; tệp bị thay sau khi kiểm tra | Đ |
| `install`, `installTarget`, `cancelInstall`, `launchOnAcceptedQuit`, `stageBundle`, `plist`, `teamIdentifier`, `appBundlePath` | Chỉ cài sau khi dữ liệu đã lưu; người dùng hủy đóng app; bundle id hoặc chữ ký khác; thiếu quyền ghi; chép dở thì app cũ còn chạy được | T H |
| `createUpdater`, `start`, `stop`, `schedule`, `skip`, `setAutoCheck`, `loadSettings`, `saveSettings`, `pruneAutomaticBackups`, `removeInstalledDownloads`, `removeStaging` | Tệp cài đặt hỏng; bỏ qua một bản nhưng vẫn báo bản sau; chỉ dọn tệp của chính nó | Đ |

### P13. Khung cửa sổ

**Đã làm** trong `rust/app` và phát hành từ 0.11.0; xem giai đoạn 4 trong RUST-MIGRATION-PLAN.md. Thay cho `main.cjs`, `preload.cjs`, `electron/app/`, `electron/platform/`.

Ngày 29/12/2026: `rust/app` có 18 test đơn vị, hai test desktop trên Windows (`npm run test:tauri`), một trên macOS (`npm run test:tauri:mac`) và hai bài thử cài đặt trên CI (`packaging/tauri/upgrade-*.mjs`). Phạm vi đã kiểm và chưa kiểm ở [kế hoạch chuyển](RUST-MIGRATION-PLAN.md#kết-quả-trên-windows-28122026).

| Function | Tình huống phải kiểm | Loại |
|---|---|---|
| `requestWindowFlush`, `finishWindowClose`, `closeMainWindow`, `shutdownApplication`, `waitForRenderer` | Đóng ngay sau khi gõ; lưu lỗi thì không mất cửa sổ; trang treo quá 15 giây; trang đã sập; đóng hai lần; đăng xuất, tắt máy và khởi động lại Windows thật; thoát bằng Cmd+Q và tắt máy trên macOS | T H |
| `startBackend`, `getBackend`, `startGoBackend`, `goBackendExecutable`, `waitForExit`, `terminateChild`, `onOutput`, `onExit`, `onError`, `onAbort`, `finish` | Dòng sẵn sàng bị chia đôi; sai JSON; sập 3 và 4 lần trong 60 giây; hủy yêu cầu dừng đúng lượt | T H |
| `configureUserDataPath` | Thiếu tệp vị trí; tệp hỏng; thư mục đã chọn không còn; không bao giờ tự tạo hồ sơ trống đè lên hồ sơ cũ | Đ H |
| `isTrustedSender`, `assertTrustedSender`, `trustedRendererUrl`, `isTrustedDevRendererUrl`, `safeExternalUrl`, `registerPermissionPolicy` | Khung lạ; `file:`, `javascript:`; quyền khác clipboard bị từ chối | Đ H |
| `createRendererProtocolHandler`, `resolveRendererAssetPath`, `registerRendererProtocol` | `..`, mã hóa hai lần, tệp thiếu, đúng kiểu MIME và CSP | Đ F H |
| `readAccessibilityEnabled`, `writeAccessibilityEnabled`, `detectScreenReader`, `offerAccessibility` | Bật, tắt, tệp hỏng; NVDA và VoiceOver thật; Grammarly với tài liệu dài | Đ T H |
| `keepErrorLog`, `ignoreClosedLogOutput`, `describe` | Không ghi chữ của tài liệu vào log; stdout đã đóng; log quá lớn | Đ |
| `createMainWindow`, `followTheme`, `registerNativeActions`, `backendEnvironment` | Mở lần hai thì hiện cửa sổ đang có; sáng, tối; đường dẫn TeX trong gói của từng hệ | T H |
| `window.desktopAPI` | Mọi hàm và giá trị trong `preload.cjs` có cùng tên, kiểu dữ liệu, thông báo lỗi; hàm hủy đăng ký hoạt động | S H |

## Kiểm theo tính năng, trước khi nghĩ tới việc thay bản Go

Chạy các bộ có sẵn với tệp Rust thay cho tệp Go rồi so từng kết quả: `tests/integration` (đọc lại LaTeX, Word hai chiều, bảng và công thức, nhiều PDF cùng lúc, tải nặng), `tests/benchmarks/bench-compile.mjs`, và kiểm thử desktop.

| Tính năng | Phải đạt |
|---|---|
| Tạo và xem PDF | Cùng số trang, chữ, vị trí dòng, cảnh báo; không chậm hơn 5% |
| Bấm trên PDF về đúng dòng | Đúng dòng trên tài liệu 1, 100 và 1.000 đoạn |
| Nhập và xuất Word, Markdown, LaTeX | AST giống bản Go; tài liệu mẫu cũ không mất phần nào |
| Trích dẫn, DOI | Cùng BibTeX và cùng danh mục trong PDF |
| Hủy, đổi tài liệu nhanh, đóng app | Không còn tiến trình hay thư mục tạm |
| Chạy lâu | 500 lượt biên dịch liên tiếp: bộ nhớ, handle và số luồng không tăng dần |

## Chưa kiểm được ở máy này

- Mọi mục có chữ H trên macOS: cần máy CI macOS và, với gõ tiếng Việt, VoiceOver, đăng xuất, cần một máy Mac thật.
- Ngắt điện thật. Test sẽ mô phỏng bằng cách dừng ở từng bước ghi, không thay được việc rút nguồn.
- Nâng cấp từ bản đang cài: cần máy Windows sạch.
