# Giai đoạn 1: việc tồn đọng chuyển sang các giai đoạn sau

Nguồn: các lượt review từng task và review toàn branch của giai đoạn 1 (commit `467829f..1ca5385`). Các mục dưới đây đều không chặn việc chốt giai đoạn 1. Phân loại theo thời điểm cần xử lý.

## Phải làm trước hoặc ngay đầu giai đoạn 3 (ván đấu realtime)
Cả 4 mục đã xử lý trong giai đoạn 2.
- [x] **Presence:** đổi sang khoá riêng cho từng instance, không còn báo offline sai. Commit `9f0e318` (sửa tiếp `eb7c6d3`, `7c65ea6`).
- [x] **Khoá `rt:seq:{topic}`:** có TTL 24 giờ, làm mới mỗi lần publish. Commit `9f0e318`.
- [x] **Vé WebSocket cấp trước khi thu hồi phiên:** kiểm tra phiên còn hiệu lực ngay lúc đổi vé. Commit `9f0e318` (test phiên với Postgres thật ở `eb7c6d3`).
- [x] **Ghép nối production và test:** gom về một hàm dựng chung `internal/app`. Commit `085ec04`.

## Trước khi mở public (giai đoạn 5–6)
- **Tên hiển thị:** chặn ký tự fullwidth và chữ số không phải ASCII dễ gây nhầm lẫn (chống mạo danh admin).
- **Email:** chặn ký tự vô hình, chưa chuẩn hoá NFC, và dạng domain literal.
- **Lỗi body quá lớn** đang trả thông điệp tiếng Anh của connect (HTTP 429). Cần đổi sang thông điệp tiếng Việt trong `apperr`.
- **Thông điệp lỗi nằm ngoài `apperr`:** `msgNoSession`, `msgAlreadyVerified`, `msgName`, `msgAvatar`.
- **Rate limit `login:email`** đếm cả lần đăng nhập thành công, nên có thể bị lợi dụng để khoá đăng nhập của người khác. Cần xem lại bảng luật.
- **Rate limit khi Redis treo:** cần timeout ngắn (khoảng 200 ms) để fail-open diễn ra nhanh, và giới hạn tần suất ghi log cảnh báo.
- **Gửi email:** chuyển sang bất đồng bộ với `context.WithoutCancel` để tránh mất thư và chống dò tài khoản qua thời gian phản hồi.
- **Log:** bỏ địa chỉ email (dữ liệu cá nhân) khỏi log khi gửi thư lỗi và khi bootstrap admin.
- **WebSocket:** chưa giới hạn số kết nối cho mỗi người dùng (đề xuất khoảng 10, quá thì đóng kết nối cũ nhất).
- **Phiên:** đăng ký hoặc đăng nhập khi đang có phiên thì phiên cũ bị bỏ mồ côi. Chưa có job dọn `sessions` và `email_tokens` đã hết hạn.
- **Cấu hình:** `PUBLIC_ORIGINS` cần chuẩn hoá (chữ thường, bỏ `/` cuối); `PUBLIC_URL` cần kiểm tra là URL http(s) tuyệt đối.
- **Origin:** request GET cùng origin có cookie đang bị trả 403. Phải xử lý trước khi làm callback OAuth (giai đoạn 5).

## Có thể làm bất cứ lúc nào (độ bền, chất lượng test)
- **argon2:**
  - chưa giới hạn trên cho các tham số m/t/p/keylen;
  - parse PHC còn lỏng;
  - sentinel error chưa export;
  - slot của semaphore chưa nhả bằng `defer`.
- **`UpdateProfile`:** đang đọc rồi ghi lại cả dòng nên có thể ghi đè chỉnh sửa đồng thời. Nên đổi thành một câu `UPDATE … COALESCE`. User đã bị xoá đang trả lỗi `Internal`.
- **CLI admin:**
  - bước tạo và bước xác minh email chưa nằm trong một transaction;
  - flag báo lỗi hai lần, `-h` thoát mã 1;
  - thông báo trộn tiếng Anh và tiếng Việt;
  - nhập mật khẩu qua stdin bị hiện ra màn hình.
- **Hub realtime:**
  - client treo hẳn không nhận được mã 1013;
  - ack subscribe chỉ khớp theo tên kênh;
  - nâng cấp WebSocket thất bại vẫn làm mất vé;
  - `Unsubscribe` chưa có deadline;
  - Lua chưa dùng hash tag (sẽ lỗi nếu chuyển sang Redis Cluster).
- **testenv:**
  - pub/sub không được cô lập theo DB Redis;
  - thiếu timeout khi khởi động container;
  - các nhánh `Fatalf` sớm làm rò DB test.
- **Test còn thiếu:**
  - hết hạn token email;
  - dùng chéo token khác mục đích;
  - khoá có thời hạn;
  - IPv6 nhiều header trong `ClientIP`;
  - `NewSessions(q, nil)`;
  - các service còn lại vẫn trả `Unimplemented`;
  - `cmd/api/admin.go`.
- **SMTP:**
  - đang gửi `EHLO localhost`;
  - chưa hỗ trợ TLS trực tiếp qua cổng 465;
  - image Mailpit chưa ghim phiên bản;
  - có `SMTP_USERNAME` mà thiếu mật khẩu vẫn được chấp nhận.
- **Đóng server:** comment về thứ tự tắt đang sai sự thật; nhánh lỗi bỏ qua bước dọn dẹp có thứ tự.
- **Catalog test:** thư mục asset đặt sai cấu trúc (không có `vN`, hoặc `V1`) đang bị bỏ qua mà không báo.
