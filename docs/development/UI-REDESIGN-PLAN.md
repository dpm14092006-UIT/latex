# Kế hoạch redesign giao diện

Cập nhật ngày 22/12/2026. Giao diện mới là giao diện duy nhất từ ngày 23/12/2026; bản cũ đã gỡ.

Ảnh chụp app thật: <https://claude.ai/artifact/BciJwRVg89GBAm98tque1K> (riêng tư), trang **Mới: Trắng và đen**. Các trang có chữ "Cũ:" chỉ để đối chiếu.

## Hướng thiết kế

- Bản thảo, mã LaTeX và bản in là ba lớp của cùng một tài liệu. Viết / Mã / In lật lớp; **Soi** kéo thanh dọc để xem hai lớp cùng lúc; **Đối chiếu** đặt hai trang cạnh nhau.
- Trắng chủ đạo khi sáng, đen chủ đạo khi tối. Bề mặt liền, ngăn bằng khoảng trống và đường kẻ mảnh; không có thẻ nổi hay bóng đổ. Mỗi màn hình chỉ có một nút đặc màu.
- Cột trái như một trang bìa: tên tài liệu, mục lục có số mục, bản in thu nhỏ. Công cụ là một hàng phía trên.
- Thuộc tính, gợi ý và cách sửa lỗi hiện ở lề, cạnh khối đang chọn.
- Số mục treo ngoài lề trang viết và trong mục lục, tính theo cùng quy tắc với trình xuất LaTeX (IEEE dùng số La Mã và chữ cái). Từ 24/12/2026 tài liệu mới chỉ mang số tác giả đặt; tài liệu cũ vẫn được đếm như trước.
- Thanh đáy ghi vị trí của khối đang chọn: thứ tự khối, dòng LaTeX, trang PDF. Bấm dòng hoặc trang thì Soi mở tại đó.
- Màn hình chính bắt đầu bằng ô gõ tên tài liệu; bên dưới là bìa in chữ thật của từng tài liệu. **Chọn nhiều** (hoặc Ctrl, Shift + bấm bìa) để xóa, chuyển thư mục, tạo bản sao cùng lúc.
- Phông: Be Vietnam Pro cho giao diện, STIX Two Text cho bản thảo và tên tài liệu, IBM Plex Mono cho mã và số đo. Đóng gói kèm app.

| Màu | Sáng | Tối |
| --- | --- | --- |
| Nền | `#ffffff` | `#000000` |
| Nền phụ / khi rê | `#f5f5f6` / `#f0f0f1` | `#141416` / `#1c1c1f` |
| Chữ / chữ phụ | `#0c0c0e` / `#66666d` | `#f2f2f3` / `#9d9da5` |
| Đường kẻ / đường đậm | `#e7e7ea` / `#c9c9ce` | `#242427` / `#48484e` |
| Nút chính | `#0c0c0e` | `#f2f2f3` |
| Mã lệnh, viền ô đang nhập | `#24477f` | `#a9c1ea` |
| Lỗi | `#b3261e` | `#ff9d96` |

## Giữ nguyên

Editor, phân trang bản thảo, nội dung LaTeX sinh ra, dữ liệu tài liệu, lựa chọn sáng/tối đã lưu và mọi phím tắt. Mọi lệnh hiện có phải tới được trong bản mới.

## Kết quả thử trước khi lập kế hoạch

Thử trong thư mục nháp ngày 22/12/2026 trên Windows, MiKTeX; không sửa mã app.

| Câu hỏi | Kết quả |
| --- | --- |
| Biết đoạn nào sinh ra dòng LaTeX nào | Được. Đặt một ký tự đánh dấu trước mỗi khối trong `toLatex` rồi bỏ đi: LaTeX giống hệt bản gốc ở 10/10 trường hợp (mẫu mặc định và 4 mẫu có sẵn, mỗi mẫu với 34 và 404 khối). Khối rỗng không được đánh dấu |
| Tốn thêm bao nhiêu | Không thấy khác biệt: khoảng 30 ms cho 3.000 khối, có hay không có đánh dấu |
| Biết đoạn nằm đâu trong PDF | Được trên tài liệu mẫu: SyncTeX có vị trí cho 402/402 khối có nội dung (tiêu đề, đoạn, công thức, bảng, danh sách) |
| SyncTeX làm biên dịch chậm không | Ba lần đo mỗi bên: 1,7–2,6 s khi tắt, 1,8 s khi bật. Chưa đủ để kết luận dưới 100 ms |

Chưa thử: hình ảnh, chú thích chân trang, trích dẫn, tài liệu tham khảo, mẫu người dùng tự nhập, Docker sandbox, macOS. Chưa so vị trí SyncTeX với hình PDF thật bằng mắt.

## Chỗ app thật phải khác demo

- **Soi không giãn trang viết.** Bản thảo có ngắt trang theo chiều cao cố định (`PageLayout.js`). Demo giãn từng khối cho bằng mã; làm vậy trong app sẽ đổi ngắt trang. App sẽ giữ nguyên bản thảo và cuộn lớp bên kia để **khối đang chọn thẳng hàng**; các khối khác có thể lệch.
- **Soi bản in dùng trang PDF thật,** nên chữ xuống dòng khác bản thảo. Demo vẽ bản in từ nội dung mẫu.
- **PDF đến chậm hơn lúc gõ.** Khi PDF đã cũ, trang thu nhỏ và Soi bản in ghi rõ "chưa cập nhật" và không tô khối.
- **Source LaTeX sửa riêng** không còn khớp với bản thảo, nên Soi mã tắt và nói lý do.
- **Đậm và nghiêng** áp dụng cho phần chữ được chọn, không phải cả đoạn.

## Chỗ mới của các chức năng

| Hiện tại | Chỗ mới |
| --- | --- |
| Bảy menu Tệp, Chỉnh sửa, Xem, Chèn, Định dạng, Công cụ, Trợ giúp | Một menu cạnh tên tài liệu, giữ đủ bảy nhóm; mọi mục cũng tìm được bằng Ctrl K |
| Đậm, nghiêng, danh sách, công thức, bảng, trích dẫn | Hàng công cụ |
| Gạch chân, màu chữ, tô sáng, cỡ chữ, chỉ số, liên kết | Thẻ cạnh khối, khi đang chọn chữ |
| Kiểu đoạn, căn lề, thanh công cụ bảng, thư viện bảng, nhãn | Thẻ cạnh khối |
| Trình soạn và thư viện công thức, ký hiệu, nhận dạng công thức | Mở từ thẻ công thức; giữ hộp thoại hiện có |
| Tài liệu tham khảo, quét trích dẫn, Zotero | Mở từ thẻ đoạn văn; giữ hộp thoại hiện có |
| Chính tả, rà soát dự án | Gợi ý ở lề; danh sách chính tả mở từ số lỗi cuối cột trái; rà soát dự án ở menu Công cụ |
| Trợ lý AI | Thẻ cạnh khối và Ctrl K; chỉ hiện khi app có AI |
| Ghi chú bản thảo | Cạnh đoạn, cùng kiểu với gợi ý; danh sách đầy đủ là ngăn bên phải |
| Cây thư mục, tab chương, mục lục | Bản đồ tài liệu; chuyển tài liệu cùng thư mục ở đầu bản đồ |
| Thiết lập trang, mẫu, tài nguyên | Cài đặt, phần "Tài liệu này". Khung tài liệu đã bỏ 23/12/2026 vì trùng chức năng |
| Lịch sử phiên bản, khôi phục một phần, sao lưu | Một cửa sổ: các lần sửa bên trái, đối chiếu trước và sau bên phải. Thanh thời gian dưới trang đã bỏ 24/12/2026 |
| PDF cửa sổ riêng, bảng điều hướng | Menu, nhóm Xem. Cuộn/Từng trang chỉ còn trong menu của khung PDF; mục cùng tên cho bản thảo không có tác dụng nên đã bỏ 22/12/2026 |
| Số từ | Thanh đáy |
| Trạng thái PDF, lỗi biên dịch | Cuối cột trái |
| Số trang, thu phóng | Thanh đáy, bên phải |
| Xác nhận tài liệu ngoài, thông báo lưu, bản cập nhật | Dải thông báo ngay dưới hàng công cụ |

## Các bước

Giao diện mới là mặc định từ ngày 22/12/2026 theo yêu cầu của người dùng; ngày 23/12/2026 người dùng quyết định xóa bản cũ. Các mục bên dưới ghi lại quá trình.

| ID | Trạng thái | Việc | Tệp chính | Đạt khi |
| --- | --- | --- | --- | --- |
| UI-L0 | Đã làm | Duyệt hướng, thử hai rủi ro, chỉ rõ chỗ của các chức năng | tài liệu này | Người dùng duyệt hướng; có số đo ở trên |
| UI-L1 | Đã chạy trong app, chưa nghiệm thu | Tùy chọn bật/tắt, màu, phông đóng gói | `src/styles/`, `main.jsx`, `package.json` | Tắt thì ảnh chụp giao diện cũ không đổi; chữ Việt cùng một phông khi không có mạng; tương phản chữ ≥ 4,5:1 ở hai chế độ |
| UI-L2 | Đã chạy trong app, chưa nghiệm thu | Khung mới: hàng nổi, menu từ tên tài liệu, Viết / Mã / In, Đối chiếu, cụm trạng thái, tập trung, dải thông báo | thành phần mới trong `src/components/app/`, `WorkspacePanes.jsx`, `CommandPalette.jsx` | Tới được mọi lệnh trong bảng trên bằng chuột và bàn phím; đổi lớp giữ vị trí đang xem; dùng được ở 760 px |
| UI-L3 | Đã chạy trong app, chưa nghiệm thu | Thẻ cạnh khối: đoạn, tiêu đề, bảng, công thức, chọn chữ | `src/components/editor/`, `EditorPane.jsx` | Đủ lệnh của thanh bảng cũ; trang giấy không dịch khi thẻ hiện; không che chữ đang gõ |
| UI-L4 | Đã chạy trong app, chưa nghiệm thu | Ánh xạ khối với dòng LaTeX, rồi Soi mã | `DocumentLatex.js`, `LatexSourcePane.jsx`, `SourceEditor.jsx` | LaTeX sinh ra không đổi trên toàn bộ kiểm thử hiện có; khối đang chọn thẳng hàng với mã; tắt đúng khi source sửa riêng |
| UI-L5 | Đã chạy trong app, chưa nghiệm thu | Vị trí khối trong PDF bằng SyncTeX, rồi Soi bản in | `compile.go`, tiến trình chờ sẵn, bộ nhớ đệm PDF, `backend-client.cjs`, `PdfViewer.jsx`, `PdfNavigation.js` | Đúng khối trên bộ tài liệu mẫu, gồm các loại chưa thử; biên dịch chậm thêm dưới 5%; không có SyncTeX thì dùng cách tìm chữ hiện nay |
| UI-L6 | Đã chạy trong app, chưa nghiệm thu | Bản đồ có trang thu nhỏ; gợi ý và ghi chú cạnh đoạn | `StudioNavigation.jsx`, `PdfPageCanvas.jsx`, `SpellcheckTools.jsx`, `DraftNotes.jsx` | Tài liệu 3.000 đoạn cuộn và gõ không chậm hơn `PERFORMANCE-0.8.0.md`; gợi ý bám đúng đoạn khi sửa |
| UI-L7 | Đã chạy trong app, chưa nghiệm thu | Màn hình chính, thư viện bìa, thanh thời gian phiên bản, xuất PDF, cài đặt | `HomeScreen.jsx`, `VersionHistory.jsx`, `StudioManager.jsx` | 200 tài liệu mở mượt; khôi phục phiên bản vẫn hoàn tác được |
| UI-L8 | Đã làm (23/12/2026) | Đặt làm mặc định, bỏ giao diện và các lớp CSS cũ | `src/styles/`, `UI-MONOCHROME.md`, `tests/ui/` | Toàn bộ `tests/ui` đạt trên giao diện mới; người dùng đã dùng thử và đồng ý |

### Trạng thái ngày 22/12/2026

Giao diện mới chạy đủ các màn hình trên Windows và là mặc định. Người dùng chưa nghiệm thu.

- Đã chạy: `test:unit` 631 đạt, 3 bỏ qua, 0 lỗi; `go vet` và `go test` đạt; ESLint 0 lỗi; `check:architecture` đạt; `npm run build` đạt.
- `tests/ui`: mọi bài đạt. Khi chạy ba bài cùng lúc, 14 bài hỏng vì dùng chung bộ đệm Vite; chạy lần lượt thì đạt. `tests/ui/sheet-ui.mjs` kiểm tra giao diện mới; các bài viết cho bản cũ gọi `useClassicUi`.
- `tests/desktop` trên app Electron thật: AI, PDF nền tối, đánh số mục, phím tắt, khôi phục PDF, bố cục xem trước, chính tả, thoát khi lưu lỗi và bài tổng hợp đều đạt.
- Kiểm tra trên bản gộp với phần CV và bộ đếm sử dụng: `test:upgrade` 23/23, đồng bộ LAN và đồng bộ dự án trên app Electron, các bài biên dịch PDF, Word, bảng và Excel đều đạt. Cả 34 bài `tests/ui` đạt; bài nào trượt lúc máy quá tải thì đạt khi chạy riêng. `audit:ci` đạt sau khi nâng `semver` lên 7.8.6 và tạm bỏ qua cảnh báo `plist` (chỉ dùng khi đóng gói, chờ `electron-builder` nâng cấp).
- Đã chụp và xem lại ở hai chế độ: viết, bảng, Soi mã, Soi bản in, đối chiếu, xuất PDF, bảng lệnh, cài đặt, khung tài liệu, lịch sử, chính tả, menu, các hộp thoại, màn hình chính, chọn nhiều; cửa sổ 760, 1000, 1240, 1440 và 1920 px không tràn ngang.
- Chưa làm: đo lại độ trễ gõ và thời gian biên dịch với giao diện mới; kiểm tra trên macOS, Docker và trình đọc màn hình; thử màn hình chính với 200 tài liệu.

Thứ tự: L1, L2, L3 làm lần lượt vì dùng chung khung và `EditorPane.jsx`. Sau L2, phần ánh xạ của L4 và phần backend của L5 làm song song được; phần giao diện của L5 làm sau L4. L6 và L7 làm sau L3.

Mỗi bước chạy `npm run lint`, `npm run test:unit`, `npm run check:architecture`, kịch bản `tests/ui` liên quan ở cả hai giao diện và chụp cả hai chế độ. L5 chạy thêm `npm run test:go`. L3 và L6 đo lại độ trễ gõ. Mỗi bước phải kiểm tra trên Windows và macOS; thiếu máy macOS thì ghi rõ là chưa kiểm tra.

## Rủi ro

- Bảy menu không còn hiện sẵn, nên người quen bản cũ phải tìm lại lệnh. Tùy chọn bật/tắt và Ctrl K giảm việc này.
- SyncTeX đi qua nhiều chỗ: tham số XeLaTeX, tiến trình chờ sẵn, Docker sandbox, bộ nhớ đệm PDF. PDF đã lưu từ trước không có vị trí khối và phải rơi về cách tìm chữ.
- Đổi phông bản thảo làm đổi ngắt trang trên màn hình; PDF không đổi.
- Trang thu nhỏ lấy từ PDF nên chỉ mới sau mỗi lần biên dịch. Demo cập nhật ngay khi gõ.

## Kiểm tra bản demo đầu tiên

27 tình huống tự động ở cửa sổ 760 đến 2200 px: không tràn ngang, không lỗi script, mọi nút có tên, tương phản chữ thấp nhất 4,7:1. Demo dùng nội dung mẫu, không nối với editor hay LaTeX thật. Chưa thử tài liệu dài, trình đọc màn hình và macOS.

## Các hướng đã bỏ

Bản nhiều màu, bản gộp bốn kiểu, bản kỹ thuật ba cột và bản xám xanh với các cụm nổi. Người dùng thấy các bản này xấu hoặc chưa phá cách.
