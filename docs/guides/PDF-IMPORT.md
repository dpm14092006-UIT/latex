# Nhập PDF thành bản thảo

**Tệp → Nhập → Nhập Word hoặc PDF (.docx, .pdf)…** mở PDF thành một tài liệu mới. Có hai cách đọc:

| | Đọc đầy đủ | Chỉ lấy chữ |
| --- | --- | --- |
| Công thức | Thành công thức LaTeX sửa được | Thành chữ thường |
| Bảng | Thành bảng sửa được, giữ ô gộp | Thành chữ thường |
| Hình, chú thích cuối trang, bố cục hai cột | Có | Không |
| Bản quét | Có, nhưng tiếng Việt hay mất dấu | Không đọc được |
| Cần cài thêm | Bộ đọc MinerU, khoảng 1,3 GB | Không |
| Thời gian | Khoảng 10 giây mỗi trang, cộng 10 giây khởi động | Vài giây |

## Cài bộ đọc

Lần đầu nhập PDF, ứng dụng hỏi có cài bộ đọc không. Nếu đồng ý, ứng dụng tải khoảng 1 GB vào thư mục dữ liệu của mình rồi đọc tiếp PDF vừa chọn. Bị ngắt giữa chừng thì lần sau tải tiếp phần còn thiếu. Cần ổ đĩa còn trống 2,5 GB. Hủy lúc đang cài hoặc đang đọc: **Tệp → Nhập → Hủy đọc PDF đang chạy**.

Bộ đọc là [MinerU](https://github.com/opendatalab/MinerU) 4.4.6, chạy bằng CPU ngay trên máy. PDF không được gửi đi đâu; khi đọc, MinerU ở chế độ ngoại tuyến và đã tắt thống kê sử dụng. MinerU có [giấy phép riêng](https://github.com/opendatalab/MinerU/blob/master/LICENSE.md) (dựa trên Apache 2.0, thêm điều khoản cho dịch vụ quy mô lớn) và không nằm trong bộ cài của ứng dụng.

Máy hỗ trợ: Windows x64 và Mac chip Apple. Mac Intel dùng cách chỉ lấy chữ vì MinerU không có bản cho máy này.

Gỡ bộ đọc: đóng ứng dụng rồi xóa thư mục `pdf-engine` trong thư mục dữ liệu (`%APPDATA%\latex-word-studio` trên Windows, `~/Library/Application Support/latex-word-studio` trên macOS).

## Đối chiếu sau khi nhập

Máy nhận dạng có thể đọc sai, nên ứng dụng tự kiểm tra một phần dựa trên lớp chữ của PDF:

- Bảng bị gộp nhiều hàng làm một được dựng lại theo vị trí chữ trên trang.
- Bảng thiếu số so với bản gốc được chèn thêm ảnh bảng gốc ngay bên dưới.
- Chữ tiếng Việt bị nhận nhầm thành công thức (ví dụ "số") được trả lại thành chữ.

Công thức không có cách kiểm tra tự động; hãy so lại với bản gốc.

## Cập nhật phiên bản bộ đọc

Mọi gói Python được khóa phiên bản và mã SHA-256 trong `electron/documents/pdf-engine/*.txt`. Tạo lại hai tệp này bằng uv (tệp loại trừ gồm `gradio`, `mineru-llama-cpp`, `torch`, `torchvision`, `transformers`, `accelerate`, `safetensors`, `fastapi-offline`, là các phần không dùng tới):

```bash
MACOSX_DEPLOYMENT_TARGET=14.0 uv pip compile requirements.in --python-version 3.12 \
  --python-platform x86_64-pc-windows-msvc --excludes excludes.txt --exclude-newer 2026-12-20 \
  --generate-hashes --only-binary :all: --no-binary jieba --no-annotate --no-header -o win32-x64.txt
```

Đổi `--python-platform` thành `aarch64-apple-darwin` cho `darwin-arm64.txt`. Sau đó sửa `ENGINE` trong `electron/documents/pdf-engine.cjs`.
