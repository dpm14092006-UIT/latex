# Kiểm soát dung lượng bản desktop

Các phép đo dưới đây so sánh bản Windows có sẵn trong workspace với bản đóng gói thử trong lúc phát triển. Các thay đổi tính năng đồng thời cũng ảnh hưởng đến số đo. Đây là dung lượng chưa nén, không phải dung lượng bộ cài hoặc bộ nhớ RAM.

| Thành phần | Trước (byte) | Sau (byte) |
| --- | ---: | ---: |
| `resources/app.asar` | 126.907.199 | 7.198.896 |
| Tệp JavaScript chính `assets/index-*.js` | 870.975 | 585.062 |

Electron và Pandoc nằm ngoài `app.asar`. Kích thước của hai thành phần này không đổi.

Đo ngày 21/12/2026 trên Windows, `npm run desktop:build:win:dir`:

| Thành phần | Trước | Sau |
| --- | ---: | ---: |
| Thư mục `win-unpacked` | 607 MB | 560 MB |
| `locales/` | 55 tệp, 49 MB | 2 tệp, 1,4 MB |
| JS tải khi mở ứng dụng (entry và import tĩnh) | 1.636.733 byte | 1.451.303 byte |

Pandoc (223 MB) và tệp chạy Electron (237 MB) chiếm phần lớn dung lượng còn lại.

## Khi bổ sung tính năng

- Vite đóng gói các thư viện trình duyệt và ghi thông tin giấy phép vào `dist/third-party-licenses.md`. Không đưa lại toàn bộ cây `node_modules` vào gói Electron.
- Các mô-đun dùng chung cho kiểm tra chính tả phía Electron chỉ được sử dụng thư viện tích hợp của Node hoặc mã được đóng gói cùng ứng dụng. Nếu thêm thư viện chạy trực tiếp trong tiến trình chính, phải cập nhật danh sách đóng gói và kiểm thử tương ứng.
- Chỉ nhập CodeMirror trong cây phụ thuộc của `SourceEditor`. Các công cụ có mặt ngay khi mở ứng dụng gọi hành động thông qua đối tượng trình sửa mã khi đã sẵn sàng.
- `build.electronLanguages` chỉ giữ locale Chromium `vi` và `en-US`. `verify-win-package.mjs` báo lỗi nếu thư mục `locales` khác danh sách này.
- Hộp thoại chỉ mở theo thao tác người dùng được nạp bằng `lazy()` trong `ApplicationDialogs.jsx`. `useApplicationDialogFocus` chờ hộp thoại xuất hiện trong DOM rồi mới gắn focus và phím Escape.
- `ArchiveService.js` nạp `fflate` lần đầu khi đọc hoặc ghi ZIP.
- KaTeX dùng WOFF2 trong Chromium. Sau khi nâng cấp KaTeX, kiểm tra các công thức thực tế và bộ kiểm tra gói Windows để phát hiện thay đổi cấu trúc CSS.

## Kiểm tra

1. Chạy `npm run test:unit`; `package-closure.test.mjs` kiểm tra các mô-đun Electron nạp không cần thư viện ngoài.
2. Chạy `npm run test:ui -- spellcheck` để kiểm tra thao tác sửa chính tả, hoàn tác và chuyển sang mã nguồn.
3. Chạy `npm run desktop:build:win:dir` và `node packaging/win/verify-win-package.mjs` trên máy Windows có sẵn công cụ đóng gói. Kiểm tra kích thước `artifacts/win-package/win-unpacked/resources/app.asar` và `dist/assets/index-*.js` sau khi dựng.
