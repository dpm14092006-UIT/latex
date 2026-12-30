# Viet LaTeX Studio 0.11.4

Bản này sửa lỗi bố cục PDF hai cột có từ 0.11.2. Nếu đang dùng 0.11.2 hoặc 0.11.3 với mẫu IEEE, nên cập nhật.

## Bảng trong PDF hai cột

- Bảng rộng không còn ép sang trang mới và bỏ trống cột bên cạnh. Bảng nằm ở đầu trang kế tiếp, chữ vẫn chạy đầy hai cột. Vì vậy bảng rộng có thể đứng sau vài đoạn so với chỗ bạn đặt.
- Dòng tên gõ riêng dạng “Table 2.” hoặc “Bảng 2.” nằm giữa, ngay trên bảng, kể cả với bảng dài. Tham chiếu chéo tới bảng đó in đúng số thay vì `??`.
- Đoạn “Note.”, “Source:”, “Ghi chú:” hoặc “Nguồn:” ngay sau bảng đi cùng bảng.
- Bảng vừa một cột ở lại trong cột. Cột chữ không còn bị kéo giãn tạo khoảng trống lớn ở giữa.
- Bảng cao hơn một trang vẫn chiếm trang riêng, nên trang trước và sau nó có thể còn chỗ trống.

## Công thức

- Công thức dài không còn bị xuống dòng ở giữa cặp ngoặc.

Mở bản thảo và cập nhật PDF để nhận bố cục mới. Mã LaTeX riêng vẫn được giữ nguyên.

Nếu nâng cấp từ 0.11.1 trở về trước, xem thêm thay đổi của [0.11.2](https://github.com/dpm14092006-UIT/latex/blob/v0.11.4/docs/releases/UPGRADE-0.11.2.md) và [0.11.3](https://github.com/dpm14092006-UIT/latex/blob/v0.11.4/docs/releases/UPGRADE-0.11.3.md).
