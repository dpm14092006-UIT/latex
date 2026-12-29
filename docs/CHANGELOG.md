# Nhật ký thay đổi — Viet LaTeX Studio

Mới nhất ở trên. Workspace v1 được giữ qua mọi phiên bản dưới đây; nâng cấp không cần chuyển đổi tệp.

## 0.11.1 — bộ cài cho macOS

- Có bộ cài macOS. Bản 0.11.0 chỉ phát hành được cho Windows vì một bài kiểm thử hỏng trên máy dựng bản macOS. App giống bản 0.11.0.

## 0.11.0 — app viết lại phần lõi và vỏ bằng Rust

- **App không còn dùng Electron.** Cửa sổ, lưu tài liệu, tạo PDF, Word, Gemini, Zotero và cập nhật chạy trong một chương trình Rust (Tauri), vẽ bằng WebView2 trên Windows và WebKit trên macOS. Giao diện và cách dùng giữ nguyên. Bộ cài Windows còn khoảng một phần tư, bộ cài macOS nhỏ hơn khoảng 30%.
- **Tài liệu, lịch sử và lựa chọn được giữ nguyên.** Bản cũ và bản này dùng chung một nơi lưu.
- **Cần nhập lại API key Gemini một lần.** Khóa cũ do Electron mã hóa nên bản này không đọc được.
- Tạo PDF và lưu tài liệu không còn cần thư viện Visual C++ có sẵn trên Windows.
- Lỗi bất ngờ khi xử lý một yêu cầu hiện thành thông báo, không làm trang chờ mãi.
- Cửa sổ PDF riêng quay về trang 1 sau mỗi lần cập nhật.

## 0.10.0 — lịch sử phiên bản mới, PDF không mất ký tự, logo mới

- **Logo mới.** Tờ mã LaTeX nằm sau trang in có chữ và biểu đồ; vẽ riêng cho cỡ nhỏ và cho macOS. Tạo lại bằng `node scripts/generate-app-icon.mjs`.
- **Lịch sử phiên bản làm lại.** Bỏ thanh kéo dưới trang. Nút Lịch sử mở một cửa sổ: bên trái là các lần sửa theo ngày, ghi mục đã sửa, số từ thêm và bỏ, vị trí sửa trong tài liệu; bên phải đối chiếu trước và sau theo từng từ, xem hai cột hoặc gộp. Mỗi mục có nút lấy lại như trước, có xem trước và hoàn tác. Bản lưu mà tài liệu không đổi được ẩn khỏi danh sách; bản lưu của toàn bộ không gian làm việc nằm ở “Sao lưu toàn bộ”.
- **Sửa được tiêu đề ngay trên trang.** Trước đây tiêu đề lớn ở đầu trang chỉ để xem, phải sửa ở cột trái. Nay bấm vào là gõ được, Enter xuống phần nội dung.
- **PDF không còn mất ký tự mà không báo.** Ký hiệu gõ như chữ thường (≤, ≥, ≠, chữ Hy Lạp, ⇒, ✓, ⅓, Ⅳ, ①…) trước đây rơi khỏi PDF: “p ≤ 0,05” in thành “p 0,05”. Nay chúng in đủ ở mọi mẫu, kể cả tiêu đề, mục lục và danh mục tham khảo. Ký tự phông không có, như emoji hay chữ Hán, được liệt kê ngay trên PDF kèm dòng mã.
- Chữ Việt dán từ macOS (dấu tách rời) in đúng. Trước đây nguyên âm có dấu bị mất.
- **Sửa mã LaTeX không còn làm vỡ bản thảo.** Trước đây sửa một chữ ở mặt Mã là bảng trong bản thảo thành chữ rời, mất màu, căn lề, ngắt trang, tham chiếu và nhãn công thức; mẫu IEEE có bảng thì không đọc lại được. Nay phần không sửa giữ nguyên, phần đã sửa được đọc lại đúng cấu trúc.
- Dấu nháy thẳng in thành cặp “…” trong PDF. Chữ trong khối mã giữ nguyên.
- `$…$` trong chú thích chân trang và tên bảng thành công thức trong cả PDF lẫn Word.
- Mục danh sách trống không còn đẩy dấu đầu dòng sang đoạn sau.
- Trợ lý AI: “từ $5 đến $10” không còn bị biến thành công thức khi thay vùng chọn; trích dẫn giữ nguyên cách ghi.
- Danh mục ký hiệu đếm công thức theo từng chương và không liệt kê trùng.
- Ctrl + H đưa con trỏ vào ô tìm khi ô này còn trống.
- Thanh cuộn mảnh ở mọi màn hình; nút đóng của thanh tìm không rơi xuống dòng ở cửa sổ hẹp; danh sách trích dẫn bỏ cột trống.
- Lệnh “Bình luận và việc cần làm” đổi tên thành “Ghi chú và việc cần làm”, giống tên của ngăn. Các thông báo không còn lẫn “source”, “snapshot”, “workspace”.
- macOS: bộ cài DMG kèm hướng dẫn “Đọc trước khi cài” bằng tiếng Việt, gồm cách mở app khi macOS chặn.
- Nâng Electron lên 45.8.2.

## 0.9.1

- Đổi số phiên bản, tính năng giống hệt 0.9.0.

## 0.9.0 — giao diện mới, tạo PDF nhanh hơn

- **Số mục nhận ngay khi gõ.** Gõ hoặc dán “3.1 Dữ liệu” thành tiêu đề cấp 2 mang số 3.1; bấm số ở lề hoặc nút Số mục để sửa, bỏ. Tài liệu mới chỉ in số tác giả đặt. Tài liệu tạo trước bản này vẫn tự đánh số như cũ, kể cả số La Mã của IEEE; bật tắt ở Thiết lập trang và tác giả. Trong IEEE, số tự gõ được in đúng như đã gõ. Tham chiếu tới mục không số hiện tên mục.
- Dán đoạn có từ hai tiêu đề đánh số trở lên không còn chỉ nhận tiêu đề cuối.
- Mở đầu bằng “1 Introduction” không còn làm mẫu báo cáo và bài báo in hai lần tiêu đề này.
- Thư mục đã xóa hết tài liệu hiện trống ở màn hình chính, thay vì còn một “Tài liệu mới”.
- Thanh tìm mới: tô mọi chỗ khớp, cho biết đang ở chỗ thứ mấy, đi tới và lui, chọn phân biệt hoa thường hoặc nguyên từ. Nội dung thay thế được chèn đúng như đã gõ.
- **Tham chiếu chéo** chọn từ danh sách mục, công thức, hình và bảng; app tự tạo nhãn khi cần. Bản thảo hiện số giống PDF. Bấm vào chú thích chân trang để sửa.
- Cửa sổ trích dẫn dựng lại thành danh sách tìm được; mọi hộp thoại dùng chung một khung.
- Bỏ ngăn **Khung tài liệu**. Khổ giấy, lề, tác giả và Abstract nằm ở Tệp → Thiết lập trang và tác giả.
- Soi hiện đúng trên máy chậm. Trước đây có lúc lớp này mở ra mà không thấy gì.
- Ngăn Chính tả, Ghi chú và Trợ lý AI không còn che cuối dòng ở cửa sổ hẹp; trang tự thu lại bên cạnh.
- Cài bộ đọc PDF báo lỗi mạng thay vì chờ mãi.
- Thông báo và nhãn dùng thống nhất chữ “mã LaTeX” và “trích dẫn”.
- Cài đặt, bảng lệnh (Ctrl + K), Ghi chú, CV, Chính tả và khung PDF được dựng lại cùng kiểu với khung chính. Bảng lệnh tìm được cả tài liệu; Ghi chú là ngăn bên phải nên vẫn soạn thảo được khi mở.
- Khi xem Mã, Hoàn tác, Làm lại và Tìm trong menu tác động lên mã. Các lệnh chèn và định dạng của bản thảo tạm tắt ở đó, vì trước đây chúng làm mất phần mã tự sửa.
- Lỗi biên dịch hiện ngay trên mã, kèm nút đến dòng lỗi. Lỗi lưu và lỗi ảnh hiện ở mọi chế độ xem.
- Nhấn Esc không còn làm mất nội dung đang gõ ở form CV và hộp Tài liệu mới.
- Xuất được Word và Markdown từ CV. Hộp Xuất PDF không còn cho chọn khổ giấy khi mã LaTeX tự quyết định.
- Mục lục nhảy đúng khi có tiêu đề nằm trong trích dẫn hoặc bảng. Ảnh dọc chụp bằng điện thoại không còn bị méo khi thu nhỏ.
- Cập nhật mã LaTeX sau khi ngừng gõ nhanh hơn khoảng 2,5 lần ở tài liệu dài nhiều ảnh, và mở app với dữ liệu lớn nhanh hơn. Xem [số đo](development/SYSTEM-UPGRADE-PLAN.md#8-kết-quả).
- Cập nhật PDF nhanh hơn khi sửa tài liệu có mục lục, tham chiếu hoặc trích dẫn: thường chỉ cần một lượt XeLaTeX thay vì ba. Xem [số đo](development/BACKEND-UPGRADE-PLAN.md#5-kết-quả).
- PDF của tài liệu dùng `hyperref` luôn có bookmark; hình TikZ đặt theo vị trí trang nằm đúng chỗ ngay lần đầu.
- Lịch sử phiên bản tự động giữ thêm mốc theo giờ và theo ngày, không chỉ 15 bản gần nhất.
- Tìm DOI/ISBN trong Zotero không còn bỏ sót khi thư viện có mục thiếu tiêu đề. Tra DOI sửa đúng năm cả với bài có danh mục tham khảo dài và không chờ Crossref quá 4 giây.
- Lưu và sao lưu tài liệu nhiều ảnh nhẹ hơn. Thoát ứng dụng không còn để lại tệp tạm to bằng cả workspace.
- PDF của tài liệu đã xóa và thư mục tạm của bộ đọc PDF được dọn khi mở ứng dụng.
- Kiểm tra và tải bản cập nhật tự dừng khi mạng im lặng 60 giây; bộ cài được kiểm tra lại ngay trước khi cài.
- Lỗi của ứng dụng được ghi vào `logs/main.log` trong thư mục dữ liệu (tối đa 3 tệp, 1 MB mỗi tệp), không kèm nội dung tài liệu.
- Bỏ giao diện cũ (Cài đặt → Giao diện) và toàn bộ đồng bộ LAN/Internet (đang ẩn). Tài liệu trên máy không đổi; dữ liệu ghép máy cũ nằm yên trong hồ sơ, không còn được đọc.
- App nhẹ hơn: giao diện đóng gói giảm từ 7,6 MB xuống 6,8 MB (bỏ phông không dùng và bản phông MathLive trùng với KaTeX).
- Bộ cài đã tải của phiên bản đang dùng hoặc cũ hơn được xóa khi mở app, thay vì nằm lại trong hồ sơ.
- Mở app đỡ việc hơn: không xử lý lại hai bản lưu cũ khi tệp khôi phục đã mới nhất; việc dọn thư mục PDF tạm chạy sau khi cửa sổ hiện.
- Giao diện mới, nền trắng khi sáng và nền đen khi tối: mục lục ở cột trái, công cụ một hàng, thuộc tính và gợi ý nằm cạnh đoạn đang chọn, thanh đáy cho biết dòng LaTeX và trang PDF của đoạn đó. **Soi** xem mã LaTeX hoặc bản in ngay trên trang.
- Màn hình chính có **Chọn nhiều**: xóa, chuyển thư mục hoặc tạo bản sao nhiều tài liệu cùng lúc. Giữ Ctrl hoặc Shift khi bấm bìa cũng chọn được. Xóa nhiều vẫn hỏi lại và sao lưu trước.
- Sửa bảng lệnh: nhấn Enter mở hộp thoại rồi đóng ngay (công thức, mẫu tài liệu, phím tắt).
- Khu CV riêng: một CV gốc bằng LaTeX, nhiều bản theo vị trí, ẩn hiện từng mục và so với bản gốc. Xem [hướng dẫn](guides/CV.md).
- Bảng lệnh không còn hiện một thao tác hai lần.
- Bỏ hai mục “Bản thảo: cuộn liên tục” và “Bản thảo: từng trang” trong menu Xem vì chọn mục nào cũng như nhau. Cuộn và Từng trang ở khung PDF vẫn dùng như cũ.
- Xem bạn hay dùng tính năng nào và chưa dùng tính năng nào: Trợ giúp → Mức sử dụng tính năng. Số liệu chỉ nằm trên máy. Xem [hướng dẫn](guides/USAGE-METER.md).
- Sửa lỗi “A JavaScript error occurred in the main process … EPIPE” khi chương trình đã mở ứng dụng (cửa sổ lệnh, công cụ kiểm thử) đóng trước ứng dụng.
- Cửa sổ không còn bị “Not Responding” với tài liệu dài khi phần mềm khác đọc nội dung ứng dụng qua cơ chế trợ năng. Người dùng trình đọc màn hình bật lại trong menu Trợ giúp.
- Công cụ dự án (Ctrl + K): kiểm tra trước khi xuất, tìm và thay thế toàn dự án, dàn ý nhiều chương, ghi chú cục bộ. Xem [hướng dẫn](guides/PROJECT-TOOLS.md).
- Nhập và xuất Markdown (kèm tiêu đề, tác giả, ngày), nhập CSL JSON từ Zotero, dán bảng từ Excel, so sánh hai phiên bản bất kỳ.
- Nhận diện giới hạn, tổng và tích phân có cận.
- Xuất Word chờ chuyển đổi LaTeX hoàn tất; khôi phục mã LaTeX mở thành bản sao riêng.
- Biber trên Windows có 120 giây cho lần khởi động đầu của MiKTeX.
- `app.asar` giảm từ 127 MB xuống 7 MB.
- Gõ trong tài liệu dài nhanh hơn: 3.000 đoạn có công thức lặp, độ trễ gõ trung vị 88 → 34 ms. Xem [số đo](development/PERFORMANCE-0.8.0.md).
- Nhật ký khôi phục, khôi phục theo chương hoặc đoạn, ghim bản lưu, danh mục từ viết tắt và ký hiệu. Xem [0.8.0](releases/UPGRADE-0.8.0.md).
- Nhập PDF thành bản thảo, giữ công thức, bảng và hình khi cài thêm bộ đọc MinerU (khoảng 1,3 GB, chạy trên máy). Xem [hướng dẫn](guides/PDF-IMPORT.md).
- Chính tả tiếng Việt ngoại tuyến, nhập Excel và Zotero, bấm cảnh báo tràn lề PDF để mở dòng LaTeX.
- Sửa mất chữ khi nhảy về đầu tài liệu bắt đầu bằng bảng.
- Bôi đen và gõ trong tài liệu dài bớt giật: đoạn văn ngoài màn hình không còn bị tính lại ở mỗi thao tác, và gõ trong cùng một dòng không còn chia trang lại cả bài. Xem [số đo](development/PERFORMANCE-0.8.0.md#độ-mượt-khi-bôi-đen-gõ-và-cuộn).
- Mã nguồn: sắp xếp lại thư mục theo chức năng, không thay đổi gì với người dùng. Xem [kiến trúc](development/ARCHITECTURE.md#cấu-trúc-thư-mục).

## 0.7.3 — soạn tài liệu dài mượt hơn

- Chèn đoạn (Enter, dán) không còn tính lại style cả tài liệu: bỏ `:is()` trong quy tắc khoảng cách đoạn của ô bảng. Tài liệu 400 đoạn: ~150 ms xuống ~20 ms xử lý mỗi lần Enter.
- Mỗi phím gõ không còn vẽ lại toàn ứng dụng; chia trang chờ ngừng gõ 0,3–0,8 giây, tối đa 1,2 giây.
- Ô soạn thảo và khung PDF được giữ nguyên khi đổi bố cục hoặc đổi Bản thảo/Mã LaTeX (`PortalSlot`).
- Công cụ đo: `scripts/interaction-profile.mjs`.

## 0.7.2 — mở tài liệu nhanh hơn

- Mở tài liệu dựng nội dung một lần thay vì ba (TipTap cài lại node view thừa; bảng có thể kéo cột được cài qua plugin sau khi trình soạn thảo đã dựng). Tài liệu 400 đoạn: khoảng đứng hình khi mở từ ~1,5 giây còn ~0,5 giây.
- Kiểm tra chính tả không còn xóa trắng danh sách khi quét lại với cùng nội dung.
- Ghi log các lỗi trước đây bị nuốt: mở lại máy chủ LAN (kèm thông báo trong ngăn đồng bộ), `openExternal`, dọn dẹp cập nhật macOS, trạng thái cập nhật, tải lại từ điển cá nhân.
- Mã nguồn: tách `main.jsx` (phần mở rộng trình soạn thảo, `usePdfPipeline`, `useTheme`); các điều khiển chính có `data-testid`; CI macOS có XeLaTeX cho kiểm thử đồng bộ LAN.

## 0.7.1 — bảo mật và bản macOS

- Electron 44.12.2 (vá lỗi bảo mật mức cao của 44.9). Công cụ đóng gói dùng `tar` 8.
- Bộ cài macOS: bài kiểm tra ứng dụng đã đóng gói được cập nhật theo giao diện 0.7.0. Lỗi vòng lặp cập nhật của kiểm tra chính tả (React #185), nguyên nhân khiến bản macOS 0.6.15–0.6.16 không qua kiểm tra, đã được sửa trong 0.7.0.

## 0.7.0 — giao diện làm lại toàn bộ

- PDF không còn biên dịch khi đang gõ hay khi vừa mở tài liệu. Chế độ mặc định mới “Khi ngừng gõ”: tự cập nhật sau 20 giây ngừng gõ; bấm ⟳ hoặc Xuất PDF để cập nhật ngay. Ai đã chọn “Chỉ khi bấm cập nhật” vẫn giữ nguyên; các chế độ tự động cũ vẫn có trong menu.
- Mở app hay mở lại tài liệu là thấy ngay PDF lần trước (lưu trên máy, mỗi tài liệu một bản, tối đa 40 tài liệu). Nếu bản thảo đã đổi, PDF vẫn hiện kèm trạng thái “Có thay đổi chưa cập nhật”.
- Nút sáng/tối luôn ở ngoài: thanh tiêu đề, màn hình chính và chế độ tập trung. Bấm một lần là đổi nền. Các tùy chọn chỉ có hai giá trị (nền, Anh Mỹ/Anh Anh, tiêu đề Abstract/Tóm tắt, cách cite, vị trí chú thích bảng, kiểu chèn công thức) thành nút bấm chuyển thay cho danh sách thả xuống.
- Windows: các tiến trình XeLaTeX không còn kèm cửa sổ console ẩn. Trước đây đôi khi một lần biên dịch kéo dài 25–30 giây và làm cả máy giật; nay ổn định khoảng 2 giây với tài liệu 400 đoạn.
- Mở tài liệu nhiều công thức nhanh hơn: mỗi công thức chỉ được KaTeX vẽ một lần rồi dùng lại.
- Thanh tiêu đề kiểu Google Docs với 7 menu (Tệp, Chỉnh sửa, Xem, Chèn, Định dạng, Công cụ, Trợ giúp), ô tìm lệnh Ctrl K và nút bố cục Chỉ soạn · Chia đôi · Chỉ PDF; thanh công cụ một hàng thay ribbon 5 thẻ.
- Chia đôi Soạn | PDF mặc định; công tắc Bản thảo | Mã LaTeX; nút → / ← nhảy theo nội dung; nhấp đúp vào PDF để về đúng đoạn trong bản thảo; PDF ở cửa sổ riêng (macOS, Windows).
- Gõ “/” để chèn nhanh; màn hình chính với mẫu, tìm kiếm và danh sách tài liệu; dải công cụ bên phải (tham khảo, AI, chính tả, khung tài liệu).
- Lịch sử phiên bản theo từng tài liệu, có so sánh khác biệt và khôi phục thành bản sao.
- Gộp chỗ trùng: một thanh trạng thái, một nhãn “Đã lưu”, Cài đặt tách thành Cài đặt / Thiết lập tài liệu / Lịch sử phiên bản, nhập/xuất gom về menu Tệp; bỏ logo, dòng “Writing Studio”, thanh quy trình và thẻ “Thư mục & tài liệu”.
- Sửa lỗi: gõ rất nhanh có thể làm trình soạn thảo báo lỗi “vòng cập nhật” (có từ 0.6.x, do bộ kiểm tra chính tả cập nhật trạng thái sau mỗi phím); đang chờ Gemini trả lời thì các nút ở dải công cụ bị khóa để không đóng mất ngăn AI; khung PDF báo “Có thay đổi chưa cập nhật” giống thanh trạng thái; biên dịch lỗi xong không còn chọn đè lên đoạn mã LaTeX bạn đang bôi đen.
- Chi tiết: [UPGRADE-0.7.0](releases/UPGRADE-0.7.0.md).

## 0.6.16 — thư mục và tài liệu kiểu Google Drive

- Thanh bên là cây thư mục: thư mục mở/thu gọn được, tài liệu nằm bên trong; tìm kiếm khớp cả tên thư mục. Thay cho ô chọn “Dự án” và danh sách tài liệu phẳng.
- Menu “⋯” cho thư mục và tài liệu: đổi tên, tạo bản sao, chuyển sang thư mục khác, xóa (xác nhận ngay trong menu, vẫn tự sao lưu trước khi xóa). Nhấp đúp để đổi tên tại chỗ.
- Nút “+ Mới” và menu “Tệp” trên thanh tiêu đề gom tạo mới, mở thư mục, nhập, tải xuống (PDF/Word/.vls), lưu ngay và lịch sử phiên bản.
- Nhập Word/LaTeX vào thư mục đang mở thay vì tạo dự án mới mỗi lần; tên thư mục tự thêm “(2)” khi trùng; thư mục rỗng sau khi chuyển tài liệu tự được xóa. Tài liệu được chuyển nhận mã mới để đồng bộ coi như xóa ở thư mục cũ và tạo ở thư mục mới.
- Chi tiết: [UPGRADE-0.6.16](releases/UPGRADE-0.6.16.md).

## 0.6.15 — xem PDF mượt, tài liệu dài nhanh hơn

- Xem PDF: khi PDF tự cập nhật, bản cũ vẫn hiện (giữ vị trí cuộn) cho tới khi bản mới vẽ xong, thay vì khung trống nhấp nháy mỗi lần biên dịch.
- Soạn thảo: tài liệu dài không còn giật khi gõ — nhịp đo phân trang tự giãn theo thời gian đo thực tế (tài liệu ngắn giữ 100 ms); không chuyển bản thảo sang LaTeX lặp lại khi nội dung chưa đổi.
- Liên kết: gõ `example.com`, `www.…` hoặc địa chỉ email là đủ, ứng dụng tự thêm `https://` hoặc `mailto:`.
- Tìm tài liệu ở thanh điều hướng không cần gõ dấu (“tai lieu” tìm thấy “Tài liệu”), giống Bảng lệnh.
- Quản lý tài liệu: thời điểm “sửa lần cuối” chỉ đổi khi nội dung hoặc tên tài liệu thay đổi; mở tài liệu, chuyển tab hay đổi giao diện không còn ghi đè.
- Xuất PDF: báo “Đã lưu …” khi xong; lỗi hiện thành thông báo trong ứng dụng thay cho hộp `alert`; ghi qua tệp tạm nên tệp cũ không bị hỏng khi ghi lỗi, và báo rõ khi tệp đang mở trong trình đọc PDF (Windows).
- Chi tiết: [UPGRADE-0.6.15](releases/UPGRADE-0.6.15.md).

## 0.6.14 — rà soát toàn hệ thống

- Soạn thảo: lịch sử hoàn tác riêng cho từng tài liệu; tìm kiếm giữ tiêu điểm, khớp qua định dạng và chữ NFD; dán văn bản thường không thành công thức; con trỏ không nhảy khi gõ `$…$`; chặn chèn công thức sai cú pháp; không tự nâng mức tin cậy mã nguồn.
- Giao diện: hiện lại khung Abstract, bỏ viền xám quanh vùng soạn thảo, trả tiêu điểm sau khi đóng hộp thoại, tab chưa đặt tên, tên tệp sao lưu theo ngày địa phương.
- PDF: danh sách lồng, chú thích trong tiêu đề, ô bảng có nội dung khối, liên kết có `$`, ghi chú bảng chứa giờ.
- Backend: nhớ đường dẫn XeLaTeX, dọn tiến trình XeLaTeX ấm an toàn, giới hạn ảnh 30 ảnh/12 MiB, `openout_any=p`, cấu hình Biber riêng và chặn nguồn từ xa; tìm TeX Live/TinyTeX trên Windows.
- Electron: lưu khi Windows đăng xuất/tắt máy, workspace chịu được tệp bị khóa tạm thời, ghi thiết lập cập nhật nguyên tử, sửa nhận diện bản cài NSIS.
- Tài liệu cũ chuyển vào `docs/archive` (đã gỡ sau đó; còn trong lịch sử git).
- Chi tiết: [UPGRADE-0.6.14](releases/UPGRADE-0.6.14.md).

## 0.6.6–0.6.13 — bảng Word, Abstract và đóng gói macOS

- Sửa hàng tiêu đề bảng bị lặp khi nhập Word; căn giữa tiêu đề Abstract trong PDF.
- 0.6.7–0.6.13 chỉ sửa quy trình chuẩn bị TeX Live và chữ ký khi tạo bộ cài macOS.

## 0.6.5 — công thức trong ghi chú bảng

- Soạn công thức ngay trong ghi chú bằng cùng hộp thoại công thức của bản thảo; chèn đúng vị trí, bấm sửa và hoàn tác/làm lại.
- Giữ công thức trong PDF và công thức Office chỉnh sửa được khi xuất Word.
- Chi tiết: [UPGRADE-0.6.5](releases/UPGRADE-0.6.5.md).

## 0.6.4 — khôi phục form bảng học thuật

- Trả mặc định về booktabs ba đường kẻ như trước lần đổi lưới; giữ đường kẻ PDF đủ rộng.
- Nhận diện hàng đầu in đậm từ Word để bản thảo/PDF/Word có đúng hàng tiêu đề.
- Chi tiết: [UPGRADE-0.6.4](releases/UPGRADE-0.6.4.md).

## 0.6.3 — sửa đường kẻ bảng và công thức có số

- Biên dịch lại longtable để đường kẻ đủ độ rộng; bảng chưa chọn kiểu mặc định kẻ lưới.
- Render riêng công thức display/inline, giữ `\tag{1}` ở bản thảo thay vì hiện mã nguồn.
- Chi tiết: [UPGRADE-0.6.3](releases/UPGRADE-0.6.3.md).

## 0.6.2 — tối ưu backend và sửa lỗi vòng tiếp theo

- Tra PDF cache trước giải mã tệp đính kèm; không lưu kết quả của tác vụ đã hủy. Đưa xử lý AST xuất Word vào worker và bỏ bản sao thừa đầu ra Pandoc.
- Giữ văn bản khi phục hồi định dạng lỗi; sửa text rỗng, danh sách Word và mark code lồng liên kết/in đậm.
- Chặn AI áp kết quả source cũ; tháo DMG khi mount thất bại hoặc bị hủy.
- Chi tiết và phạm vi đo hiệu năng: [UPGRADE-0.6.2](releases/UPGRADE-0.6.2.md).

## 0.6.1 — rà soát hệ thống và bảo toàn dữ liệu

- Nâng khung cấu trúc thành tìm kiếm toàn bản thảo và tải thêm; sửa ngăn điều hướng mobile giữ khóa vùng soạn thảo sau khi chạy lệnh.
- Chặn nhập sao lưu bị mất dữ liệu do chuẩn hóa; giữ nội dung Word trong chú thích, ảnh trùng tên khác thư mục và các ô gộp bảng lớn.
- Sửa trạng thái cập nhật khi kiểm tra lại/tải/cài đồng thời; sao lưu nguyên tử và khôi phục app cũ khi xác minh bản thay thế thất bại.
- Đưa kiểm tra DOCX vào worker có hỗ trợ hủy; tăng kiểm tra dữ liệu gốc trước nâng cấp.
- Chi tiết: [UPGRADE-0.6.1](releases/UPGRADE-0.6.1.md).

- **Khung tài liệu trực quan**: mở từ biểu tượng cấu trúc trên thanh trên hoặc bảng lệnh; sơ đồ các tiêu đề, đoạn văn, bảng, ảnh và công thức cập nhật theo bản thảo, đánh dấu khối đang chọn và cho phép bấm để đến đúng vị trí. Màn hình rộng dùng khung bên cạnh, màn hình nhỏ dùng ngăn có hỗ trợ bàn phím.
- **Trang & lề**: sơ đồ khổ giấy và vùng in với tiêu đề, tác giả, Abstract, mục lục; chỉnh A4/A5/Letter, lề, cỡ chữ, giãn dòng ngay trong khung. Lưu cùng thiết lập tài liệu; khóa chỉnh khi xem Tổng hợp hoặc PDF đang lấy source LaTeX riêng. Sơ đồ chỉ minh họa bố cục, phân trang thật vẫn xem ở Bản in.
- Tích hợp công cụ tinh gọn và hướng dẫn phím tắt F1 từ commit `dcf2879`, giữ các cải tiến cục bộ về caption bảng/ảnh và đồng bộ project.

## 0.6.0 — đồng bộ project và giao diện gọn hơn

- Đồng bộ từng project bằng mã qua Internet; có phê duyệt thiết bị, mã hóa, xử lý xung đột, PDF, ưu tiên LAN và nối lại khi offline. Cần cấu hình máy chủ HTTPS để dùng khác mạng.
- Nút **Đồng bộ** trên thanh công cụ và trong bảng lệnh. Bỏ khối thống kê/thời gian đọc lặp ở thanh bên.
- Sửa PATH Windows khi kiểm tra/chạy khác nền tảng; chống đường dẫn MiKTeX trùng do khác cách viết.
- Kiểm tra gói ứng dụng có đầy đủ dịch vụ mới và chạy ghép hai app đóng gói, tránh trường hợp mã nguồn đã cập nhật nhưng ứng dụng đã cài vẫn thiếu tính năng.
- Chi tiết: [UPGRADE-0.6.0](releases/UPGRADE-0.6.0.md).

### Các cải tiến đã tích lũy trước 0.6.0

- **Backend và giao diện gọn hơn**: web và desktop dùng chung logic khởi động/dừng backend; hủy khởi động và request không để lại tiến trình, shutdown có giới hạn chờ và được gộp khi gọi đồng thời. Giữ đúng HTTP status khi backend trả lỗi JSON rỗng; không gửi token qua redirect và kiểm tra cổng trong tín hiệu ready. Backend từ chối yêu cầu khi đang dừng và kiểm tra Origin chặt hơn.
- **PDF**: **Cập nhật PDF** và **Thử lại** biên dịch mới tài liệu hiện tại; bỏ nút xóa toàn bộ cache trong Hệ thống cùng API/IPC riêng. Biên dịch tự động vẫn dùng cache. Bảng Hệ thống đọc đúng môi trường web và chỉ hiện hướng dẫn cài công cụ đang thiếu.
- **Điều hướng**: giữ một nhóm chọn chế độ Soạn thảo / Soạn + PDF / LaTeX / Bản in; thanh quy trình chỉ báo trạng thái source và PDF. Bỏ tùy chọn thử nghiệm đổi vị trí thanh chế độ trên/dưới.

- **Chính tả tiếng Anh**: hai từ điển Anh Mỹ/Anh Anh cục bộ, quét bản thảo và source LaTeX trong worker, gạch chân và tối đa 5 gợi ý, sửa/undo, bỏ qua, từ điển cá nhân có nhập/xuất. Có kiểm tra title, Abstract, caption ảnh/bảng và footnote; bảo vệ công thức/citation/code và cấu trúc source. Thiết lập lưu theo tài liệu; từ cá nhân ghi nguyên tử riêng trong userData. Xem [ENGLISH-SPELLCHECK.md](guides/ENGLISH-SPELLCHECK.md).

- **Trợ lý AI Gemini**: nhập API key Google AI Studio trong **Quản lý → Trợ lý AI**; key mã hóa bằng Keychain/DPAPI, chỉ tiến trình chính giữ. Viết lại học thuật, sửa ngữ pháp, dịch Anh/Việt, tạo Abstract, giải thích lỗi XeLaTeX. Xem trước nội dung gửi đi; khi thay giữ nguyên công thức, trích dẫn, tham chiếu và hoàn tác được một bước. Xem [AI-GEMINI.md](guides/AI-GEMINI.md).
- **Backend**: thêm fuzz test cho đường dẫn tài nguyên, base64, gói Word, năm in Crossref và cắt chuỗi UTF-8. Chặn thêm tên tệp Windows dành riêng `CONIN$`, `CONOUT$`, `COM¹–³`, `LPT¹–³` và dạng có dấu cách như `CON .png`.

- **Chính tả — sửa lỗi**: từ cá nhân được chấp nhận ở dạng VIẾT HOA TOÀN BỘ (tiêu đề), giống từ điển chuẩn. Kết quả quét đến trễ so với nội dung đang gõ không còn tạo gạch chân sai vị trí hoặc gây lỗi trình soạn thảo; chỉ đánh dấu những vị trí còn đúng từ đã quét.

- **LAN tự tìm lại máy chủ đổi IP**: máy nhận gửi UDP broadcast (cổng 47862) khi mất kết nối; chỉ máy chủ giữ khóa ghép trả lời được (HMAC-SHA256). Không cần tạo mã ghép mới sau khi router cấp lại địa chỉ. Địa chỉ mới được giữ cả khi phần còn lại của lượt đồng bộ/xử lý xung đột thất bại.
- **Ngủ/thức**: request đang chạy được hủy khi máy ngủ, đồng bộ lại ngay khi thức. Tùy chọn **Giữ máy này không ngủ khi làm máy chủ** (mặc định tắt).
- **Windows**: bảng LAN đọc loại mạng và quy tắc tường lửa của app, báo khi Windows Firewall chặn hoặc chưa cho phép, có nút mở trang cài đặt. Danh sách địa chỉ máy chủ xếp Wi-Fi/Ethernet trước, đánh dấu địa chỉ ảo của WSL/Hyper-V/VirtualBox/VPN.
- **Backend (macOS và Windows)**: mỗi lệnh XeLaTeX/BibTeX/Pandoc chạy trong một vùng chứa cả cây tiến trình (process group trên macOS, Job Object trên Windows). Hủy dừng cả helper mồ côi; lệnh xong thì helper còn sót cũng bị dừng; trên Windows backend chết thì tiến trình con cũng dừng. Xóa thư mục làm việc thử lại khi file còn bị antivirus/indexer giữ.

## 0.5.8–0.5.12 — bảng, công thức trong ô, đồng bộ từng dự án

- 0.5.12: gộp thẻ Cơ bản và Trang chủ; bảng phím tắt F1; sửa con trỏ khi mở liên kết, tìm và thay thế bằng bàn phím.
- 0.5.11: đồng bộ từng dự án qua Internet (đã gỡ ở 0.9.0); giữ cách viết trích dẫn gốc khi xuất.
- 0.5.10: gõ hoặc dán `$...$` trong ô bảng thành công thức.
- 0.5.9: nút Cập nhật cạnh Thiết lập, tự lưu và tạo điểm khôi phục trước khi cài.
- 0.5.8: gõ tên và ghi chú ngay tại bảng; bảng ngắn không bị cắt trang, bảng rộng trải hai cột trong mẫu hai cột.

## 0.5.7 — tự động cập nhật, quay lại Windows

- Tự động cập nhật trên macOS và Windows: app kiểm tra GitHub Releases khi mở và mỗi 6 giờ, tải bộ cài của đúng hệ điều hành, kiểm tra SHA-256, lưu tài liệu và tạo điểm khôi phục rồi cài và mở lại. Quản lý trong **Quản lý → Hệ thống → Cập nhật ứng dụng**. Chi tiết: [AUTO-UPDATE.md](guides/AUTO-UPDATE.md).
- Windows: bộ cài NSIS x64 cài cho người dùng hiện tại (không cần admin), kèm Pandoc; dùng MiKTeX/TeX Live trên máy. Dữ liệu dùng chung với bản Portable cũ ở `%APPDATA%\latex-word-studio`.
- macOS: build hoạt động với Xcode 26 (`lipo -verify_arch` từng kiến trúc). Bộ cài DMG không đổi.
- Mã nguồn chia theo nền tảng: `mac/`, `win/`, `electron/mac`, `electron/win`.

## 0.5.6 — PDF qua LAN

- Máy biên dịch chuyển PDF hiện tại qua kết nối LAN mã hóa. Máy nhận hiển thị và xuất đúng tệp đó mà không chạy source nhận được; không chuyển quyết định tin cậy LaTeX.
- So khớp phiên bản bản thảo, mẫu, source, ảnh và tài nguyên; sửa tài liệu làm PDF cũ hết hợp lệ. Kiểm tra định dạng, base64 và SHA-256 trước khi lưu/hiển thị.
- Chỉ gửi PDF khi thay đổi; cache giữ qua khởi động lại, tối đa 24 MiB/PDF và 32 MiB toàn cache. Lỗi PDF không chặn đồng bộ bản thảo.
- Máy cũ vẫn nhận bản thảo; bảng LAN báo máy cần cập nhật để nhận PDF.

## 0.5.5 — đồng bộ LAN chạy nền

- Bỏ đồng bộ cuộn giữa bản thảo và PDF; hai khung cuộn độc lập.
- Lịch đồng bộ 5 giây chạy ở tiến trình chính, không phụ thuộc bộ hẹn giờ Chromium bị làm chậm khi cửa sổ ẩn; thử lại khi máy thức dậy.
- Trạng thái LAN hiện ở thanh trạng thái; cảnh báo xung đột mở thẳng bảng LAN. Trạng thái từng máy dựa trên request mã hóa hợp lệ trong 20 giây gần nhất; không ghi hồ sơ ở lượt không có thay đổi.

## 0.5.4 — hiển thị PDF

- Đồng bộ cuộn lấy đúng dòng PDF chứa đoạn văn; số tiêu đề như `3.1.2.` khớp với `3.1.2` trong PDF.
- PDF nạp lại không kéo bản thảo về đầu; trang chưa vẽ dùng đúng kích thước thật, giảm nhảy bố cục.
- Mở tài liệu có ảnh không tự nhảy đến ảnh; chèn ảnh mới vẫn đưa PDF đến trang có ảnh.

## 0.5.3 — khoảng trắng dán và PDF tự động

- Tự sửa đoạn dán dùng dấu không ngắt dòng khiến XeLaTeX tràn lề, khi mở workspace, nhập, dán và xuất; giữ khoảng trắng đơn giữa số và đơn vị.
- Chế độ **Tự động · theo bản thảo** cập nhật PDF sau khoảng 0,9 giây ngừng gõ, các lượt cách nhau ít nhất 2 giây, chỉ một lượt chạy và giữ bản mới nhất đang chờ.
- Kiểm tra: `npm run test:preview-layout` (có thể đặt `PREVIEW_WORKSPACE` để thử trên bản sao workspace).

## 0.5.2 — màu chữ nền tối trong PDF

- Màu trung tính rất sáng của giao diện nền tối (`#ffffff`, `#f2f2f2`, xám từ `#e0e0e0`) được coi là **Màu tự động**, không xuất thành chữ trắng trong PDF. Màu có sắc, cỡ chữ, in đậm và tô sáng được giữ.
- Sửa ở ba lớp: đọc HTML/dán, sửa mark cũ khi mở/nhập, chặn màu gần trắng khi tạo LaTeX. Văn bản tô sáng giữ chữ đen trên nền nhạt.
- Kiểm tra: `npm run test:dark-text`.

## 0.5.1 — số tiêu đề

- Tiêu đề ghi sẵn số như `3.1.1 Night time light` giữ đúng số khi xuất PDF; bộ đếm LaTeX và nhãn tham chiếu dùng cùng số.
- Dòng tiêu đề đứng trước nội dung qua Shift+Enter hoặc ngắt dòng khi dán từ Word được tách thành tiêu đề và đoạn nội dung.
- Kiểm tra: `npm run test:headings` (đặt `DESKTOP_EXE` để chạy trên app đã đóng gói).

## 0.5.0 — đồng bộ LAN Windows/macOS

- Bảng Đồng bộ LAN: làm máy chủ, ghép bằng mã dùng một lần, tự đồng bộ mỗi 5 giây, đồng bộ ngay và ngắt quyền từng máy.
- Giữ ID, sửa offline, tài nguyên/mẫu, dấu xóa, xem trước xung đột và giữ cả hai bản. Dữ liệu mã hóa AES-256-GCM bằng khóa riêng từng máy; không truyền quyền tin cậy LaTeX.
- Thoát ứng dụng chỉ dừng backend sau khi lưu thành công; lỗi ghi hủy thoát.
- Menu native macOS, dò Pandoc Homebrew, kiểm tra universal backend/Pandoc, checksum DMG.
